'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {estimate, usageUsd} = require('./openai-prices.cjs')

test('Sunburst output estimates match OpenAI calculator at square, 9:16 and 4K sizes', () => {
  assert.equal(estimate({size:'1024x1024', quality:'low'}).usd, 0.02472)
  for (const size of ['864x1536', '1536x864']) {
    const prices = ['low','medium','high','xhigh','max'].map(quality => estimate({size, quality}).usd)
    assert.deepEqual(prices, [0.01512, 0.02772, 0.03234, 0.05751, 0.12936])
  }
  const quote = estimate({size:'2160x3840', quality:'high', outputs:3})
  assert.equal(quote.usd, 0.30024)
  assert.match(quote.detail, /Output only.*inputs separately/)
  assert.equal(estimate({size:'864x1024', quality:'high'}).usd, 0.04155)
})

test('Sunburst rejects uncertain or unsupported output settings', () => {
  const base = {size:'864x1536', quality:'high'}
  for (const size of ['auto','864x1535','3968x2048','1024x3200','3072x3072','512x512']) {
    assert.throws(() => estimate({...base, size}))
  }
  assert.throws(() => estimate({...base, quality:'auto'}))
  assert.throws(() => estimate({...base, outputs:5}))
})

test('Sunburst usage cost includes text and image inputs only when usage is complete', () => {
  const usage = {input_tokens:1100, input_tokens_details:{text_tokens:100, image_tokens:1000}, output_tokens:1078}
  assert.equal(usageUsd(usage), 0.04084)
  assert.equal(usageUsd({...usage, input_tokens:101}), null)
  assert.equal(usageUsd({...usage, output_tokens:-1}), null)
  assert.equal(usageUsd({output_tokens:10}), null)
  assert.equal(usageUsd(null), null)
})
