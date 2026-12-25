'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const stat = file => fs.lstatSync(file, {throwIfNoEntry:false, bigint:true});
const regular = s => s?.isFile() && !s.isSymbolicLink() && s.nlink === 1n;
const sameFile = (a,b) => regular(a) && regular(b) && a.dev === b.dev && a.ino === b.ino;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
function check(ok) {
  if (!ok) throw Error('Invalid or unsafe phone pairing storage.');
}

// Copy only validated digests. Never serialize objects supplied by the caller.
function record(value) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Reflect.ownKeys(value).length === (Object.hasOwn(value,'shortcuts')?4:3) &&
    ['owner','code','sessions'].every(k => Object.hasOwn(value,k)));
  const {owner,code,sessions} = value;
  check(digest(owner) && digest(code) && Array.isArray(sessions) && sessions.length <= 6 &&
    Reflect.ownKeys(sessions).length === sessions.length + 1);
  const hashes = [];
  for (let i=0; i<sessions.length; i++) {
    const hash = sessions[i];
    check(Object.hasOwn(sessions,i) && digest(hash));
    hashes.push(hash);
  }
  const copy={owner,code,sessions:hashes};
  if(Object.hasOwn(value,'shortcuts')){
    const list=value.shortcuts;
    check(Array.isArray(list)&&list.length<=6&&Reflect.ownKeys(list).length===list.length+1);
    copy.shortcuts=[];
    for(let i=0;i<list.length;i++){
      check(Object.hasOwn(list,i)&&digest(list[i]));
      copy.shortcuts.push(list[i]);
    }
  }
  return copy;
}

function createPhoneStore(directory) {
  check(typeof directory === 'string' && path.isAbsolute(directory) && !directory.includes('\0') &&
    !directory.split(/[\\/]/).includes('..'));
  const root = path.resolve(directory);
  const volume = path.parse(root).root;
  check(root !== volume && (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(directory)));
  const file = path.join(root, 'phone-pairing-v1.json');

  function folder(create) {
    // Check each ancestor before descending so a junction cannot redirect a
    // missing directory's creation into another profile.
    let current = volume;
    for (const part of root.slice(volume.length).split(path.sep)) {
      current = path.join(current,part);
      let info = stat(current);
      if (!info) {
        if (!create) return false;
        fs.mkdirSync(current,{mode:0o700});
        info = stat(current);
      }
      check(info?.isDirectory() && !info.isSymbolicLink());
    }
    check(path.relative(root,fs.realpathSync.native(root)) === '');
    return true;
  }

  function existing() {
    const info = stat(file);
    check(!info || regular(info));
    return info;
  }

  function read() {
    if (!folder(false)) return null;
    const before = existing();
    if (!before) return null;
    check(before.size > 0n && before.size <= 1024n);
    const fd = fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const open = fs.fstatSync(fd,{bigint:true});
      check(sameFile(before,open) && open.size === before.size);
      const bytes = Buffer.alloc(1025);
      const count = fs.readSync(fd,bytes);
      check(count === Number(open.size));
      let data;
      try {data = JSON.parse(bytes.toString('utf8',0,count))}
      catch {throw Error('Invalid phone pairing data.')}
      return record(data);
    } finally {fs.closeSync(fd)}
  }

  function write(value) {
    const json = JSON.stringify(record(value));
    folder(true);
    existing();
    const temp = path.join(root,'.phone-pairing-' + randomUUID() + '.tmp');
    const fd = fs.openSync(temp,'wx',0o600);
    let created;
    try {
      try {
        created = fs.fstatSync(fd,{bigint:true});
        check(regular(created));
        fs.writeFileSync(fd,json);
        fs.fsyncSync(fd);
      } finally {fs.closeSync(fd)}
      check(folder(false) && sameFile(created,stat(temp)));
      existing();
      fs.renameSync(temp,file);
    } catch (error) {
      try {if (folder(false) && sameFile(created,stat(temp))) fs.unlinkSync(temp)} catch {}
      throw error;
    }
  }

  function clear() {
    if (folder(false) && existing()) fs.unlinkSync(file);
  }
  return {read,write,clear};
}
module.exports = {createPhoneStore};
