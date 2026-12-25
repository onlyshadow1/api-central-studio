'use strict';
const {isTimeoutStatus,taskResult}=require('./task-timeout.cjs');
const {bindReferences}=require('./reference-bindings.cjs');
const models = require('./public/models.js');

// Paths are relative to the GenGen v1 API root. Never forward a user-supplied path.
function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), {status:400, statusCode:400});
}
function lookup(id) {
  const model = models.find(item => item.id === id);
  check(model, 'Choose a supported Wan model.');
  return model;
}
function pathFor(model) {
  return model.output === 'image' ? '/wan-face-swaps/generations' : '/contents/generations/tasks';
}
function status(model, id) {
  check(typeof id === 'string' && /^[a-z0-9._-]+:[a-z0-9._:-]+$/i.test(id) && id.length <= 512,
    'Use the complete task ID returned by GenGen.');
  return pathFor(lookup(model)) + '/' + encodeURIComponent(id);
}
function mediaURL(value, spicy, standard) {
  let parsed;
  try { parsed = new URL(value); } catch {}
  check(parsed && !parsed.username && !parsed.password &&
    (parsed.protocol === 'https:' || spicy && parsed.protocol === 'http:'),
    spicy ? 'Use a public HTTP or HTTPS reference URL.' : 'Use a public HTTPS reference URL.');
  check(!standard || value.length <= 4096, 'Reference links cannot exceed 4,096 characters.');
  return value.trim();
}
function build(input) {
  const spec = lookup(input.model);
  const mode = spec.modes.find(item => item.id === input.mode);
  check(mode, 'Choose a valid creation mode for this model.');
  input = bindReferences('gengen', spec, input);
  const is3 = spec.id.startsWith('wan-3.0');
  const spicy = is3 && spec.id.endsWith('-spicy');
  const standard = is3 && !spicy;
  const {refs = [], options = {}} = input;
  check(Array.isArray(refs) && options && typeof options === 'object', 'Invalid references or controls.');
  const body = {model:spec.id};
  const controls = {}, wan = {}, assets = {};
  const file = input.documentUrl?.trim(), page = input.pageUrl?.trim();
  check(!(file && page), 'Use a document or a web page, one at a time.');
  if (file || page) {
    check(mode.urls, 'Document and page URLs require multimodal reference mode.');
    const key = file ? (spicy ? 'file' : 'referenceDocument') : (spicy ? 'link' : 'referencePage');
    wan[key] = mediaURL(file || page, spicy, standard);
  }
  check(!standard || refs.length + Number(!!(file || page)) <= 20, 'Use at most 20 references.');
  for (const ref of refs) {
    check(mode.roles.some(role => role.id === ref.role && role.kind === ref.kind),
      'A reference does not match the selected mode.');
  }
  const totals = {video:0, audio:0};
  for (const role of mode.roles) {
    const group = refs.filter(ref => ref.role === role.id);
    check(group.length >= role.min, 'Add the required reference (' + role.name + ').');
    check(group.length <= role.max, role.name + ' allows up to ' + role.max + ' files.');
    if (!group.length) continue;
    const urls = group.map(ref => {
      if (is3 && ref.kind !== 'image' && ref.seconds != null && ref.seconds !== '') {
        const seconds = Number(ref.seconds);
        check(seconds >= 1 && seconds <= 15, 'Each audio or video reference must be 1–15 seconds.');
        totals[ref.kind] += seconds;
      }
      return mediaURL(ref.url, spicy, standard);
    });
    assets[role.id] = role.max > 1 ? urls : urls[0];
  }
  check(totals.video <= 15 && totals.audio <= 15, 'Videos and audio each have a 15-second combined limit.');
  if (Object.keys(assets).length) body.assets = assets;
  if (spec.output === 'video') {
    body.mode = mode.id;
    if (mode.urls && !refs.length && !file && !page) body.mode = 'text_to_video';
    if (body.mode === 'image_to_video') check(refs.length, 'Add at least one keyframe.');
    const prompt = input.prompt ?? '';
    check(prompt || !(spec.promptRequired || body.mode === 'text_to_video'), 'Enter a prompt for this generation.');
    if (prompt) body.prompt = prompt;
    controls.resolution = String(input.resolution || (spec.id === 'wan-animate' ? '720p' : '1080p')).toLowerCase();
    check(spec.resolutions.includes(controls.resolution),'Unsupported resolution.');
    if (spec.ratios.length) {
      controls.ratio = input.ratio || 'adaptive';
      check(spec.ratios.includes(controls.ratio),'Unsupported aspect ratio.');
    }
    if (spec.durations.length) {
      controls.duration = Number(input.duration ?? 5);
      check(spec.durations.includes(controls.duration),'Unsupported output duration.');
      check(controls.duration + totals.video <= 30,'Reference videos and output must total at most 30 seconds.');
    }
  }
  for (const option of spec.options) {
    const value = options[option.id] ?? option.default;
    if (option.type === 'boolean') {
      check(typeof value === 'boolean', 'Invalid setting for ' + option.name + '.');
      if (standard && option.id === 'promptExtend') wan.prompt_extend = !!(file || page || value);
      else controls[option.id] = value;
    } else if (option.id === 'seed' && String(value).trim()) {
      const seed = Number(value);
      check(Number.isInteger(seed) && seed >= 0 && seed <= 2147483647, 'Seed must be a whole number from 0 to 2147483647.');
      controls.seed = seed;
    } else if (option.id === 'negativePrompt' && String(value).trim()) {
      controls.negativePrompt = String(value).trim();
    }
  }
  if (Object.keys(controls).length) body.controls = controls;
  if (Object.keys(wan).length) body.providerOptions = {wan};
  return {path:pathFor(spec), body};
}
function normalize(model, response) {
  const spec = lookup(model);
  const {id, outputs, usage, failureReason, error} = response;
  const raw = String(response.status || '').toLowerCase();
  if (isTimeoutStatus(raw)) return taskResult({id,state:raw,error:error?.message||error||failureReason});
  const result = outputs?.[spec.output === 'image' ? 'images' : 'videos']?.[0];
  const url = /^https?:\/\//i.test(result) ? result : '';
  let state = 'running', message = '';
  if (raw === 'succeeded' && url) state = 'succeeded';
  else if (raw === 'succeeded' || ['failed','cancelled','canceled','expired','error','deleted'].includes(raw) || !id) {
    state = 'failed';
    message = error?.message || (typeof error === 'string' && error) || failureReason ||
      (raw === 'succeeded' ? 'The output link has expired or is unavailable.' :
        !id ? 'GenGen did not return a task ID.' : 'Generation ' + raw + '.');
  }
  return {id, state, url, error:message, usage, expiresAt:outputs?.expiresAt};
}
module.exports = {build, status, normalize};
