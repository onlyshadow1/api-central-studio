'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createPhoneStore} = require('./phone-store.cjs');
const hash = n => n.toString(16).padStart(64,'0');
const paired = {owner:hash(1),code:hash(2),sessions:[3,4,5,6,7,8].map(hash)};

function fixture(t) {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const base = fs.mkdtempSync(path.join(tmp,'studio-phone-'));
  t.after(() => {
    assert.equal(path.dirname(base),tmp);
    assert.match(path.basename(base),/^studio-phone-[a-zA-Z0-9]+$/);
    fs.rmSync(base,{recursive:true,force:true});
  });
  const directory = path.join(base,'private');
  const file = path.join(directory,'phone-pairing-v1.json');
  return {base,directory,file,vault:createPhoneStore(directory)};
}

test('pairing persists across restarts and disabling removes only its own file', t => {
  const {directory,file,vault} = fixture(t);
  assert.equal(vault.read(),null);
  vault.clear();
  assert.equal(fs.existsSync(directory),false);
  vault.write(paired);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),paired);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(directory).mode & 0o077,0);
    assert.equal(fs.statSync(file).mode & 0o077,0);
  }
  const next = createPhoneStore(directory);
  assert.deepEqual(next.read(),paired);
  const sibling = path.join(directory,'account.bin');
  fs.writeFileSync(sibling,'untouched');
  const fresh = {...paired,code:hash(9),sessions:[]};
  next.write(fresh);
  assert.deepEqual(vault.read(),fresh);
  vault.clear();
  next.clear();
  assert.equal(createPhoneStore(directory).read(),null);
  assert.deepEqual(fs.readdirSync(directory),['account.bin']);
  assert.equal(fs.readFileSync(sibling,'utf8'),'untouched');
});

test('only digest fields and at most six dense session entries can be written', t => {
  const {vault,file} = fixture(t);
  vault.write(paired);
  const original = fs.readFileSync(file,'utf8');
  for (const invalid of [null, [], {owner:hash(1),code:hash(2)}, {...paired,plain:'private'},
    {...paired,owner:'person'}, {...paired,code:'secret'}, {...paired,owner:'x'.repeat(64)},
    {...paired,code:hash(1)+'\n'}, {...paired,sessions:hash(3)}, {...paired,sessions:['cookie']},
    {...paired,sessions:Array(2)}, {...paired,sessions:[...paired.sessions,hash(9)]},
    {...paired,toJSON:() => 'secret'}, {...paired,sessions:Object.assign([],{toJSON:() => 'cookie'})}]) {
    assert.throws(() => vault.write(invalid),/phone pairing/);
    assert.equal(fs.readFileSync(file,'utf8'),original);
  }
});

test('pairing supports up to six optional shortcut digests without changing old records',t=>{
  const {vault}=fixture(t);
  const current={...paired,shortcuts:[9,10,11,12,13,14].map(hash)};
  vault.write(current);
  assert.deepEqual(vault.read(),current);
  for(const shortcuts of ['plaintext',[hash(0),'invalid'],Array(3),Array(7).fill(hash(2))]){
    assert.throws(()=>vault.write({...paired,shortcuts}),/phone pairing/);
    assert.deepEqual(vault.read(),current);
  }
});

test('corrupt storage fails closed without leaking contents and can still be cleared', t => {
  const {vault,file} = fixture(t);
  vault.write(paired);
  for (const bytes of ['', 'bad-secret', 'null', JSON.stringify({...paired,extra:true}),
    JSON.stringify({...paired,sessions:['bad-secret']}), JSON.stringify(paired)+' '.repeat(1025)]) {
    fs.writeFileSync(file,bytes);
    assert.throws(vault.read, error => /phone pairing/.test(error.message) && !error.message.includes('bad-secret'));
  }
  vault.clear();
  assert.equal(vault.read(),null);
});

test('interrupted replacement keeps the previous pairing and leaves unrelated files alone', t => {
  const {vault,directory,file} = fixture(t);
  vault.write(paired);
  const other = path.join(directory,'.phone-pairing-unrelated.tmp');
  fs.writeFileSync(other,'untouched');
  const rename = t.mock.method(fs,'renameSync',(tmp,destination) => {
    assert.equal(path.dirname(tmp),directory);
    assert.equal(destination,file);
    assert.equal(JSON.parse(fs.readFileSync(tmp,'utf8')).code,hash(9));
    throw Error('rename failed');
  });
  assert.throws(() => vault.write({...paired,code:hash(9)}),/rename failed/);
  rename.mock.restore();
  assert.deepEqual(vault.read(),paired);
  assert.deepEqual(fs.readdirSync(directory).sort(),[path.basename(other),path.basename(file)]);
  assert.equal(fs.readFileSync(other,'utf8'),'untouched');
});

function assertUnsafe(vault) {
  assert.throws(vault.read,/unsafe/);
  assert.throws(() => vault.write(paired),/unsafe/);
  assert.throws(vault.clear,/unsafe/);
}

test('hard links and directories in place of the pairing file are never followed or replaced', t => {
  const {vault,base,file} = fixture(t);
  vault.write(paired);
  const other = path.join(base,'other');
  fs.linkSync(file,other);
  assertUnsafe(vault);
  assert.deepEqual(fs.readFileSync(file),fs.readFileSync(other));
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assertUnsafe(vault);
  assert.ok(fs.statSync(file).isDirectory());
});

test('unsafe roots, directory links and linked ancestors cannot redirect storage', t => {
  const {base,directory,vault} = fixture(t);
  for (const invalid of ['', '.', path.parse(base).root, base+path.sep+'..'+path.sep+'elsewhere']) {
    assert.throws(() => createPhoneStore(invalid),/unsafe/);
  }
  const target = path.join(base,'other');
  fs.mkdirSync(target);
  fs.symlinkSync(target,directory,process.platform === 'win32' ? 'junction' : 'dir');
  assertUnsafe(vault);
  assertUnsafe(createPhoneStore(path.join(directory,'nested')));
  assert.deepEqual(fs.readdirSync(target),[]);
});
