'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const models = require('./public/models.js');
const { remember, resolve } = require('./public/model-preferences.js');

const original = {
  mode: 'reference_to_video', ratio: '9:16', resolution: '4k', duration: 22, outputs: 3,
  options: { seed: '1234', generateAudio: false, promptExtend: false }
};
const [prime, pro, spicy] = models;
const legacy = models.find(m => m.id === 'wan2.7-i2v-spicy');
const face = models.find(m => m.id === 'wan-face-swap');

test('compatible switches preserve every setting, including false toggles', () => {
  const prefs = remember({}, {...original, model: prime.id, prompt: 'Separate draft data'});
  assert.deepEqual(prefs, original);
  assert.deepEqual(resolve(prefs, pro), original);
  assert.deepEqual(resolve(prefs, spicy), {...original, resolution: '1080p'});
  assert.deepEqual(resolve(prefs, prime), original);
});

test('a temporary fallback is not made permanent by edits to other fields', () => {
  const prefs = remember(null, original);
  const view = resolve(prefs, legacy);
  assert.equal(view.resolution, '1080p');
  assert.equal(view.duration, 15);
  assert.equal(view.ratio, undefined);
  assert.equal(view.mode, 'image_to_video');
  view.options.negativePrompt = 'glare';
  const changed = remember(prefs, view, 'negativePrompt');
  assert.deepEqual(resolve(JSON.parse(JSON.stringify(changed)), prime), original);
  assert.equal(resolve(changed, legacy).options.negativePrompt, 'glare');
  assert.deepEqual(prefs, original);
});

test('explicit setting edits win and unsupported controls are omitted', () => {
  const prefs = remember(original, {resolution:'720p', ratio:'16:9'}, 'resolution');
  assert.equal(resolve(prefs, prime).resolution, '1080p');
  assert.equal(resolve(prefs, spicy).resolution, '720p');
  assert.equal(resolve(prefs, spicy).ratio, '9:16');
  assert.deepEqual(resolve(prefs, face), {
    mode:'face_swap', ratio:undefined, resolution:undefined, duration:undefined,
    outputs:3, options:{seed:'1234'}
  });
  assert.equal(remember(prefs, {options:{seed:''}}, 'seed').options.seed, '');
});

test('smart duration comes back on supported models and defaults remain valid', () => {
  const smart = remember(original, {duration:-1}, 'duration');
  assert.equal(resolve(smart, legacy).duration, 5);
  assert.equal(resolve(smart, prime).duration, -1);
  for (const m of models) {
    const view = resolve({}, m);
    assert.equal(view.outputs, 1);
    assert.equal(view.mode, m.modes[0].id);
    assert.equal(view.resolution, m.resolutions.includes('2k') ? '2k' : m.resolutions.at(-1));
    assert.equal(view.duration, m.durations.length ? 5 : undefined);
    for (const opt of m.options) assert.equal(view.options[opt.id], opt.default);
  }
});

test('all existing model pairs retain supported values and only emit valid choices', () => {
  for (const from of models) for (const to of models) {
    for (const field of ['duration', 'ratio', 'resolution']) {
      const choices = field === 'ratio' ? 'ratios' : field + 's';
      for (const value of from[choices]) {
        const preferred = remember(original, {[field]:value}, field);
        const shown = resolve(preferred, to)[field];
        if (to[choices].length) assert.ok(to[choices].includes(shown));
        else assert.equal(shown, undefined);
        if (to[choices].includes(value)) assert.equal(shown, value);
        assert.equal(resolve(preferred, from)[field], value);
      }
    }
  }
});
