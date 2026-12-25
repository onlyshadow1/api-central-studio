'use strict';
// Offline checks. Use the same test-only fake-indexeddb dependency as drafts.test.cjs.
const {test, beforeEach} = require('node:test');
const assert = require('node:assert/strict');
let fake;
try {
  fake = require('fake-indexeddb');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  test.skip('Install fake-indexeddb@6 to run history storage checks', () => {});
  return;
}
const DraftLibrary = require('./public/draft-store.js');
const HistoryStore = require('./public/history-store.js');

beforeEach(() => {
  globalThis.indexedDB = new fake.IDBFactory();
  globalThis.IDBKeyRange = fake.IDBKeyRange;
});

async function open(jobs = [], presets = []) {
  const library = await new DraftLibrary().open();
  const history = new HistoryStore(library);
  await history.init(jobs, presets);
  return {library, history, jobs, presets};
}

function example(scene) {
  const prompt = scene + ' @image_1 @video_1 @audio_1';
  const settings = {
    prompt, model:'wan-3.0-prime-pro-spicy', mode:'reference_to_video',
    duration:7, ratio:'9:16', resolution:'2k', outputs:2, options:{seed:0, generateAudio:false}
  };
  const refs = [
    ['image', 'frame.jpg', 'image/jpeg', 'referenceImages'],
    ['video', 'motion.mp4', 'video/mp4', 'referenceVideos'],
    ['audio', 'song.wav', 'audio/wav', 'referenceAudios']
  ].map(([kind, name, mime, role]) => ({
    kind, name, mime, role, file:new File([scene + '-' + kind], name, {type:mime}),
    preview:'blob:browser-temporary', fileId:'draft-owned-' + kind
  }));
  refs[1].seconds = 4.25;
  refs[2].seconds = 3;
  refs.push({kind:'image', role:'referenceImages', empty:true, name:'Replace image'});
  refs.push({kind:'page', role:'page', url:'https://example.invalid/' + scene, name:'example.invalid'});
  return {settings, prompt, advanced:true, refs};
}

async function verify(snapshot, scene) {
  const expected = example(scene);
  assert.equal(snapshot.prompt, expected.prompt);
  assert.deepEqual(snapshot.settings, expected.settings);
  assert.equal(snapshot.advanced, true);
  assert.equal(snapshot.refs.length, expected.refs.length);
  for (const [index, expectedRef] of expected.refs.entries()) {
    const {file:source, preview, fileId, ...persisted} = expectedRef;
    const {file, ...metadata} = snapshot.refs[index];
    assert.deepEqual(metadata, persisted);
    if (source) {
      assert.ok(file instanceof Blob);
      assert.equal(file.type, source.type);
      assert.equal(await file.text(), await source.text());
    }
  }
}

async function saveRow(history, data, group = 'history') {
  const snapshot = await history.snapshot(data);
  const item = {
    ...snapshot, group, uid:crypto.randomUUID(), time:Date.now(), name:data.prompt,
    settings:data.settings
  };
  await history.save(item, true);
  return item;
}

test('distinct submissions with identical filenames restore their own media and reference order', async () => {
  const {history} = await open();
  const a = await saveRow(history, example('lake'));
  const b = await saveRow(history, example('forest'));
  assert.notEqual(a.snapshotKey, b.snapshotKey);
  assert.equal(a.refCount, 4);
  const reopened = await open();
  assert.deepEqual(reopened.jobs.map(job => job.uid), [b.uid, a.uid]);
  await verify(await reopened.history.load(reopened.jobs[0]), 'forest');
  await verify(await reopened.history.load(reopened.jobs[1]), 'lake');
});

test('the pre-submit snapshot is frozen before uploads and later editor changes', async () => {
  const {history} = await open();
  const editor = example('before');
  const pending = history.snapshot(editor);
  editor.prompt = 'rewritten';
  editor.settings.options.seed = 732;
  editor.refs[0].url = 'https://temporary.invalid/upload';
  editor.refs[1].file = new Blob(['new file']);
  editor.refs.reverse();
  const handle = await pending;
  const loaded = await history.load(handle);
  await verify(loaded, 'before');
  loaded.refs.splice(0, 1);
  loaded.settings.ratio = '1:1';
  await verify(await history.load(handle), 'before');
});

test('changing and deleting a source draft leaves history media readable', async () => {
  const {library, history} = await open();
  const draft = await library.create('Shooting setup', example('original'));
  const saved = await saveRow(history, (await library.load(draft.id)).values);
  const editedVersion = await library.save(draft.id, draft.version, example('new'));
  await verify(await history.load(saved), 'original');
  await library.remove(draft.id, editedVersion);
  const reopened = await open();
  assert.equal((await reopened.library.list()).length, 0);
  await verify(await reopened.history.load(reopened.jobs[0]), 'original');
});

test('batch outputs share one snapshot until the last output is removed', async () => {
  const {history} = await open();
  const first = await saveRow(history, example('batch'));
  const second = {...first, uid:crypto.randomUUID(), id:'wan:second', state:'running'};
  await history.save(second, true);
  await history.remove(first);
  const {jobs, history:reopened} = await open();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].uid, second.uid);
  await verify(await reopened.load(jobs[0]), 'batch');
  await reopened.remove(second);
  await assert.rejects(reopened.load(second));
  await history.save({...second, state:'succeeded'});
  assert.deepEqual((await open()).jobs, []);
});

test('saving a history preset uses persisted inputs and archived layers even if the displayed row is stale', async () => {
  const {history} = await open();
  const job = await saveRow(history, example('layers'));
  const localUrls = ['/results/base.png', '/results/layer.png'];
  await history.save({...job, id:'sogni:project', state:'succeeded', localUrl:localUrls[0], localUrls,
    urls:['https://example.invalid/base', 'https://example.invalid/layer']});
  const stale = {...job, settings:example('edited').settings, snapshotKey:'wrong', refCount:0};
  const preset = await history.presetFrom(stale, 'Saved layers');
  assert.ok(preset.uid && preset.uid !== job.uid);
  assert.ok(preset.time >= job.time);
  assert.deepEqual(preset, {
    uid:preset.uid, group:'presets', name:'Saved layers', time:preset.time,
    settings:job.settings, snapshotKey:job.snapshotKey, refCount:4,
    result:{id:'sogni:project', localUrl:localUrls[0], localUrls, count:2}
  });
  await history.remove(job);
  const reopened = await open();
  assert.deepEqual(reopened.jobs, []);
  assert.deepEqual(reopened.presets, [preset]);
  await verify(await reopened.history.load(preset), 'layers');
  await reopened.history.remove(preset);
  await assert.rejects(history.load(job), /unavailable/);
});

test('a preset created concurrently with history removal keeps the shared snapshot until its last owner is removed', async () => {
  const {history} = await open();
  const job = await saveRow(history, example('shared'));
  const first = await history.presetFrom(job, 'First');
  const other = await open();
  const [second] = await Promise.all([history.presetFrom(job, 'Second'), other.history.remove(job)]);
  assert.notEqual(first.uid, second.uid);
  assert.equal(second.snapshotKey, job.snapshotKey);
  assert.equal(second.result, undefined);
  await history.remove(first);
  await verify(await other.history.load(second), 'shared');
  await other.history.remove(second);
  await assert.rejects(history.load(second), /unavailable/);
});

test('missing history rows and broken snapshots cannot create partial presets', async () => {
  const {history} = await open();
  const job = await saveRow(history, example('removed'));
  await history.remove(job);
  await assert.rejects(history.presetFrom(job, 'Stale'), /no longer available/);
  await history.save(job, true);
  await assert.rejects(history.presetFrom(job, 'Broken'), /saved inputs are unavailable/);
  const reopened = await open();
  assert.deepEqual(reopened.jobs, [job]);
  assert.deepEqual(reopened.presets, []);
});

test('older history without snapshots saves settings without inventing references', async () => {
  const settings = example('legacy').settings;
  const {history, jobs:[job]} = await open([{settings, name:'Old result', refCount:9}]);
  const preset = await history.presetFrom(job, 'Legacy');
  assert.equal(preset.snapshotKey, undefined);
  assert.equal(preset.refCount, 0);
  assert.equal(preset.result, undefined);
  await history.remove(job);
  assert.deepEqual(await history.load(preset), {prompt:settings.prompt, settings, refs:[], advanced:false});
});

test('a preset retains its files after history deletion and restores to an independent draft', async () => {
  const {history} = await open();
  const job = await saveRow(history, example('scene'));
  const preset = await saveRow(history, example('scene'), 'presets');
  await history.remove(job);
  const reopened = await open();
  assert.deepEqual(reopened.jobs, []);
  assert.deepEqual(reopened.presets.map(p => p.uid), [preset.uid]);
  const values = await reopened.history.load(reopened.presets[0]);
  await verify(values, 'scene');
  const draft = await reopened.library.create('Restored preset', values);
  await reopened.history.remove(preset);
  await verify((await reopened.library.load(draft.id)).values, 'scene');
  assert.deepEqual((await open()).presets, []);
});

test('legacy jobs and presets migrate once and continue loading their settings without media', async () => {
  const legacyJob = {name:'Old task', id:'wan:old', state:'running', settings:example('legacy').settings};
  const legacyPreset = {name:'Old preset', settings:example('preset').settings};
  const initial = await open([legacyJob], [legacyPreset]);
  const [job] = initial.jobs;
  const [preset] = initial.presets;
  assert.ok(job.uid && preset.uid && job.uid !== preset.uid);
  assert.equal(job.group, 'history');
  assert.equal(preset.group, 'presets');
  for (const item of [job, preset]) {
    assert.deepEqual(await initial.history.load(item), {
      prompt:item.settings.prompt, refs:[], advanced:false, settings:item.settings
    });
  }
  await initial.history.save({...job, state:'succeeded', note:'temporary'});
  await initial.history.remove(preset);
  const reopened = await open([legacyJob], [legacyPreset]);
  assert.deepEqual(reopened.presets, []);
  assert.deepEqual(reopened.jobs, [{...job, state:'succeeded'}]);
});
