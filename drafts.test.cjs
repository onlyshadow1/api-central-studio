'use strict';
// Tests only. Install fake-indexeddb@6 as a dev dependency or expose it through NODE_PATH.
const {test, beforeEach} = require('node:test');
const assert = require('node:assert/strict');
let fake;
try {
  fake = require('fake-indexeddb');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  test.skip('Install fake-indexeddb@6 to run local draft storage checks', () => {});
  return;
}
const DraftLibrary = require('./public/draft-store.js');

beforeEach(() => {
  globalThis.indexedDB = new fake.IDBFactory();
  globalThis.IDBKeyRange = fake.IDBKeyRange;
});

async function openLibrary() {
  const library = new DraftLibrary();
  await library.open();
  return library;
}

function sample(name, duration = 5) {
  const prompt = name + ' from @image_1 with @video_1';
  const settings = {
    model:'wan-3.0-prime-pro-spicy', mode:'reference_to_video', prompt,
    options:{seed:0, generateAudio:false}, duration, ratio:'9:16', resolution:'2k', outputs:2
  };
  const refs = ['image', 'video'].map(kind => {
    const mime = kind === 'image' ? 'image/jpeg' : 'video/mp4';
    const filename = kind === 'image' ? 'photo.jpg' : 'clip.mp4';
    return {
      kind, name:filename, role:kind === 'image' ? 'referenceImages' : 'referenceVideos',
      mime, file:new File([name + '-' + kind], filename, {type:mime}),
      preview:'blob:temporary-preview'
    };
  });
  refs[1].seconds = 2.125;
  refs.push({kind:'page', role:'page', name:'example.invalid', url:'https://example.invalid/' + name});
  return {prompt, settings, advanced:true, refs};
}

async function verifySample(values, name, duration = 5) {
  const expected = sample(name, duration);
  assert.deepEqual(values.settings, expected.settings);
  assert.equal(values.prompt, expected.prompt);
  assert.equal(values.advanced, true);
  assert.equal(values.refs.length, 3);
  for (const i of [0, 1]) {
    const {file, ...ref} = values.refs[i];
    const {file:original, preview, ...expectedRef} = expected.refs[i];
    assert.deepEqual(ref, expectedRef);
    assert.ok(file instanceof Blob);
    assert.equal(file.type, original.type);
    assert.equal(await file.text(), await original.text());
  }
  assert.deepEqual(values.refs[2], expected.refs[2]);
}

function seedLegacyDraft() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('GenGenStudio', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('workspace');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('workspace', 'readwrite');
      const store = tx.objectStore('workspace');
      const values = sample('legacy', 7);
      values.refs = values.refs.map(({file, preview, ...ref}) => {
        if (file) {
          ref.fileId = crypto.randomUUID();
          store.put(file, ref.fileId);
        }
        return ref;
      });
      store.put({version:crypto.randomUUID(), values}, 'current');
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => { db.close(); resolve(); };
    };
  });
}

test('legacy autosave becomes exactly one draft with all original media after reopening', async () => {
  await seedLegacyDraft();
  const lib = await openLibrary();
  const id = await lib.active();
  assert.ok(id);
  assert.equal(await (await lib.cover(id)).text(), 'legacy-image');
  await verifySample((await lib.load(id)).values, 'legacy', 7);
  const reopened = await openLibrary();
  assert.deepEqual((await reopened.list()).map(d => d.id), [id]);
  await verifySample((await reopened.load(id)).values, 'legacy', 7);
});

test('switching and reopening preserve each draft even with identical filenames', async () => {
  const lib = await openLibrary();
  const a = await lib.create('City', sample('city'));
  const b = await lib.create('Ocean', sample('ocean', 12));
  assert.notEqual(a.id, b.id);
  assert.equal(await lib.active(), b.id);
  await lib.select(a.id);
  const reopened = await openLibrary();
  assert.equal(await reopened.active(), a.id);
  await verifySample((await reopened.load(a.id)).values, 'city');
  await reopened.select(b.id);
  await verifySample((await reopened.load(b.id)).values, 'ocean', 12);
});

test('renaming, editing and deleting a duplicate leave the original intact', async () => {
  const lib = await openLibrary();
  const a = await lib.create('Original', sample('original'));
  const b = await lib.duplicate(a.id, 'Copy');
  assert.notEqual(a.id, b.id);
  await verifySample((await lib.load(b.id)).values, 'original');
  await lib.rename(b.id, 'Alternate');
  assert.equal((await lib.list()).find(d => d.id === b.id).name, 'Alternate');
  const {version} = await lib.load(b.id);
  await lib.save(b.id, version, sample('alternate', 9));
  assert.equal(await (await lib.cover(a.id)).text(), 'original-image');
  assert.equal(await (await lib.cover(b.id)).text(), 'alternate-image');
  await verifySample((await lib.load(b.id)).values, 'alternate', 9);
  await verifySample((await lib.load(a.id)).values, 'original');
  await lib.select(a.id);
  await lib.remove(b.id);
  assert.ok(!(await lib.list()).some(d => d.id === b.id));
  await verifySample((await lib.load(a.id)).values, 'original');
});

test('deleting the source preserves all media on its unedited duplicate', async () => {
  const lib = await openLibrary();
  const source = await lib.create('Original', sample('original'));
  const copy = await lib.duplicate(source.id, 'Copy');
  await lib.select(copy.id);
  await lib.remove(source.id);
  await verifySample((await lib.load(copy.id)).values, 'original');
});

test('two tabs cannot overwrite newer changes using a stale version', async () => {
  const first = await openLibrary();
  const a = await first.create('Shared', sample('start'));
  const other = await openLibrary();
  const stale = await other.load(a.id);
  const nextVersion = await first.save(a.id, a.version, sample('updated', 8));
  assert.notEqual(nextVersion, stale.version);
  await assert.rejects(other.save(a.id, stale.version, sample('stale')));
  await assert.rejects(other.remove(a.id, stale.version));
  const latest = await other.load(a.id);
  assert.equal(latest.version, nextVersion);
  await verifySample(latest.values, 'updated', 8);
});

test('removing the active draft selects a survivor and stale edits cannot revive it', async () => {
  const lib = await openLibrary();
  const a = await lib.create('Original', sample('original'));
  const b = await lib.create('Alternate', sample('alternate'));
  await lib.remove(b.id, b.version);
  assert.equal(await lib.active(), a.id);
  await assert.rejects(lib.save(b.id, b.version, sample('deleted')));
  await assert.rejects(lib.select(b.id));
  assert.equal(await lib.active(), a.id);
  await lib.remove(a.id, a.version);
  const reopened = await openLibrary();
  assert.equal(await reopened.active(), null);
  assert.deepEqual(await reopened.list(), []);
});

test('a failed write rolls back its file changes together with the draft header', async () => {
  const lib = await openLibrary();
  const a = await lib.create('Original', sample('original'));
  const invalid = sample('replacement');
  invalid.settings.unsupported = () => {};
  await assert.rejects(lib.save(a.id, a.version, invalid));
  const restored = await lib.load(a.id);
  assert.equal(restored.version, a.version);
  await verifySample(restored.values, 'original');
  assert.equal(await (await lib.cover(a.id)).text(), 'original-image');
});
