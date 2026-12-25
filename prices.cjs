'use strict';
const { createHash } = require('node:crypto');
const snapshot = require('./wan-pricing.json');
const source = 'https://gengen.farm/api/public/pricing';
// The API quotes USD only. The GenGen playground displays about 40 credits per USD.
const creditsPerDollar = 40;
const cache = new Map();

// Share a pending lookup between form changes without storing credentials in the cache.
async function catalog(key) {
  const hash = createHash('sha256').update(key).digest('hex');
  const current = cache.get(hash);
  if (current && Date.now() < current.expires) return current.pending;
  if (cache.size >= 8) cache.delete(cache.keys().next().value);
  const entry = { expires: Date.now() + 5 * 60 * 1000 };
  entry.pending = (async () => {
    try {
      const response = await fetch(source, {
        headers: key ? { Authorization: 'Bearer ' + key } : {},
        redirect: 'error', signal: AbortSignal.timeout(5500)
      });
      if (!response.ok) throw new Error('Pricing unavailable');
      const data = await response.json();
      if (data.currency !== 'USD' || !Array.isArray(data.models)) throw new Error('Invalid catalog');
      return { data, offline: false };
    } catch {
      entry.expires = Date.now() + 20000;
      return { data: snapshot, offline: true };
    }
  })();
  cache.set(hash, entry);
  return entry.pending;
}

const rounded = n => Number(n.toFixed(10));
const label = n => Number(n.toFixed(3)) + 's';
async function quote(input, apiKey = '') {
  const { model, refs = [] } = input;
  const outputs = Number(input.outputs ?? 1);
  if (!Number.isSafeInteger(outputs) || outputs < 1) throw new Error('Select a valid output count.');
  if (!snapshot.models.some(m => m.id === model)) {
    const {data,offline}=await catalog(apiKey || '');
    const item=(offline?require('./gengen-rates.json'):data.models).find(m=>m.id===model);
    return require('./gengen-prices.cjs').estimate(input,item,outputs,offline);
  }
  const image = model === 'wan-face-swap';
  const animate = model === 'wan-animate';
  const legacy = model === 'wan2.7-i2v-spicy';
  const resolution = String(input.resolution || (animate ? '720p' : '1080p')).toLowerCase();
  const duration = Number(input.duration ?? 5);
  const smart = duration === -1 && model.endsWith('-spicy') && !legacy;
  const videos = refs.filter(r => r.kind === 'video');
  if (animate && videos.length !== 1) throw new Error('Add a motion video to estimate the price.');
  let videoSeconds = 0;
  for (const video of videos) {
    const seconds = Number(video.seconds);
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Enter the video length in seconds for a price estimate.');
    videoSeconds += seconds;
  }
  if (!image && !animate && !smart && (!Number.isInteger(duration) || duration < 2 || duration > (legacy ? 15 : 30))) {
    throw new Error('Choose a supported video duration.');
  }
  if (!animate && !legacy && !image && (videoSeconds > 15.000001 || (!smart && videoSeconds + duration > 30.000001))) {
    throw new Error('Use up to 15s of references and 30s of combined video.');
  }
  const rowId = image ? model : animate || legacy
    ? (animate ? 'wan-animate-' : 'wan-27-') + resolution.replace(/p$/, '') + '-video'
    : model + '-' + resolution + '-video';
  const { data, offline } = await catalog(apiKey || '');
  const item = data.models.find(m => m.id === model);
  const row = item?.prices?.find(p => p.priceRowId === rowId);
  if (item?.available === false) throw new Error('This model is currently unavailable.');
  if (!row || !Number.isFinite(row.priceUsd) || row.priceUsd < 0 || row.unit !== (image ? 'image' : 'second')) {
    throw new Error('No GenGen price for this configuration. Try another resolution.');
  }
  // https://docs.gengen.farm/api-reference/wan/video-generation/create-task
  const units = image ? 1 : animate ? Math.ceil(videoSeconds) : smart ? 30 : legacy ? duration : duration + videoSeconds;
  const usd = rounded(units * row.priceUsd * outputs);
  const basis = image ? '1 image' : animate ? label(units) + ' motion (rounded up)'
    : smart ? 'Up to 30s total' : label(duration) + ' output' + (videoSeconds ? ' + ' + label(videoSeconds) + ' input' : '');
  const detail = (offline ? 'Offline public rates · ' : '') + basis + ' × $' + row.priceUsd + '/' + (image ? 'image' : 's')
    + (outputs > 1 ? ' × ' + outputs + ' outputs' : '');
  return { usd, credits: rounded(usd * creditsPerDollar), detail, smart, offline, rate: row.priceUsd,
    unit: row.unit, units: rounded(units), outputs, priceRowId: rowId, asOf: data.generatedAt };
}
module.exports = { quote };

