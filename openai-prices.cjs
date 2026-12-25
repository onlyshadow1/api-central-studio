'use strict'
const SunburstSize = require('./public/sunburst.js')

// https://developers.openai.com/api/docs/guides/image-generation#calculating-costs
// Sunburst 2.6 uses a quality-specific grid and billable token multiplier.
const levels = new Map([
  ['low', [16, 4.2]], ['medium', [24, 3.3]], ['high', [48, 1]],
  ['xhigh', [64, 1]], ['max', [96, 1]]
])

function estimate({size, quality, outputs = 1}) {
  if (!levels.has(quality)) throw Error('Select a Sunburst quality level to estimate cost.')
  if (!Number.isInteger(outputs) || outputs < 1 || outputs > 4) throw Error('Choose 1 to 4 images.')
  const match = typeof size === 'string' && /^(\d{1,4})x(\d{1,4})$/.exec(size)
  if (!match) throw Error('Select an explicit image size to estimate cost.')
  SunburstSize.read(match[1],match[2])
  const [short, long] = match.slice(1).map(Number).sort((a,b) => a - b)
  const pixels = short * long

  const [grid, multiplier] = levels.get(quality)
  const scaled = grid / (long / short)
  // At half steps the official calculator rounds to the nearest even integer.
  const rounded = Math.round(scaled)
  const rows = rounded - scaled === 0.5 && rounded % 2 ? rounded - 1 : rounded
  const raw = Math.ceil(grid * rows * (2000000 + pixels) / 4000000)
  const tokens = Math.ceil(raw * multiplier)
  return {
    usd: outputs * tokens * 30 / 1e6,
    detail: `Output only for ${outputs} × ${size} at ${quality} quality, about ${tokens} tokens per image. ` +
      'OpenAI bills prompt and reference image inputs separately for each request. The final cost may vary.'
  }
}

// https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst
// Standard rates before discounts or promotional credits. Missing usage is unknown.
function usageUsd(usage) {
  const {text_tokens: text, image_tokens: image} = usage?.input_tokens_details ?? {}
  const output = usage?.output_tokens
  if (![text, image, output].every(n => Number.isSafeInteger(n) && n >= 0)) return null
  if (usage.input_tokens != null && usage.input_tokens !== text + image) return null
  return (text * 5 + image * 8 + output * 30) / 1e6
}

module.exports = {estimate, usageUsd}
