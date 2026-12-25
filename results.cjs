'use strict';
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { isIP } = require('node:net');
const { pipeline } = require('node:stream/promises');

const types = {
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp'
};

function extension(bytes) {
  if (bytes.toString('ascii', 4, 8) === 'ftyp') {
    return bytes.toString('ascii', 8, 12) === 'qt  ' ? 'mov' : 'mp4';
  }
  if (bytes.readUInt32BE() === 0x1a45dfa3) return 'webm';
  if (bytes.readUInt32BE() === 0x89504e47) return 'png';
  if (bytes.readUInt16BE() === 0xffd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw Error('The downloaded file is not a supported result.');
}

function byteRange(value, size) {
  const parts = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!parts || (!parts[1] && !parts[2])) return null;
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]));
  const end = parts[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

async function fetchResult(source) {
  // An adapter may already have authenticated a same-origin artifact request.
  if(source instanceof Response&&source.status===200&&source.body)return source;
  // Only the server's authenticated provider task response supplies this URL.
  // The signed media endpoint receives no API credentials.
  const signal = AbortSignal.timeout(600000);
  let url = new URL(source);
  for (let hop = 0; hop < 5; hop++) {
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !host.includes('.') || host.endsWith('.localhost') || host.endsWith('.local') ||
        host.startsWith('[') || isIP(host)) {
      throw Error('Invalid media link.');
    }
    const response = await fetch(url.href, {redirect:'manual',signal});
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel().catch(() => {});
    const next = response.headers.get('location');
    if (![301,302,303,307,308].includes(response.status) || !next) {
      throw Error('Could not download the result (HTTP ' + response.status + ').');
    }
    url = new URL(next,url);
  }
  throw Error('Too many redirects when saving this result.');
}

class ResultArchive {
  constructor(directory) {
    this.directory = directory;
    this.pending = new Map();
  }

  // Task IDs are local lookup keys. A random profile secret makes file URLs
  // unguessable and keeps API key rotations from invalidating saved results.
  digest(model,id,create) {
    const file = path.join(this.directory,'.archive-key');
    if (!this.salt) {
      if (!fs.existsSync(file)) {
        if (!create) return null;
        fs.mkdirSync(this.directory,{recursive:true});
        try {
          fs.writeFileSync(file,crypto.randomBytes(32),{flag:'wx',mode:0o600});
        } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
      this.salt = fs.readFileSync(file);
      if (this.salt.length !== 32) throw Error('The local archive key is damaged.');
    }
    return crypto.createHmac('sha256',this.salt).update(JSON.stringify([model,id])).digest('hex');
  }

  async check(model,id) {
    const hash = this.digest(model,id,false);
    if (hash) {
      for (const ext of Object.keys(types)) {
        const name = hash + '.' + ext;
        const stat = await fsp.lstat(path.join(this.directory,name)).catch(e => {
          if (e.code !== 'ENOENT') throw e;
        });
        if (stat?.isFile() && stat.size > 0) return {url:'/results/' + name,bytes:stat.size};
      }
    }
    return {url:null};
  }

  // Serialize same-task writes and deletes. A second tab reuses a finished
  // download, and a deletion waits for an in-flight download to settle.
  async run(model,id,task) {
    const key = JSON.stringify([model,id]);
    const pending = (this.pending.get(key) || Promise.resolve()).catch(() => {}).then(task);
    this.pending.set(key,pending);
    try { return await pending; }
    finally { if (this.pending.get(key) === pending) this.pending.delete(key); }
  }

  save(model,id,getSource,output=model==='wan-face-swap'?'image':'video') {
    return this.run(model,id,async () => {
      const existing = await this.check(model,id);
      if (existing.url) return existing;
      const source = await getSource();
      const hash = this.digest(model,id,true);
      const temp = path.join(this.directory,crypto.randomUUID() + '.part');
      try {
        const response = await fetchResult(source);
        await pipeline(response.body,fs.createWriteStream(temp,{flags:'wx',mode:0o600}));
        const bytes = (await fsp.stat(temp)).size;
        const expected = Number(response.headers.get('content-length'));
        if (bytes < 12 || (!response.headers.get('content-encoding') && expected && expected !== bytes)) {
          throw Error('The download is incomplete.');
        }
        const file = await fsp.open(temp,'r');
        const header = Buffer.alloc(12);
        try { await file.read(header,0,header.length,0); } finally { await file.close(); }
        const ext = extension(header);
        if (types[ext].startsWith('image/') !== (output === 'image')) {
          throw Error('Unexpected output type.');
        }
        const name = hash + '.' + ext;
        await fsp.rename(temp,path.join(this.directory,name));
        return {url:'/results/' + name,bytes};
      } finally {
        await fsp.rm(temp,{force:true}).catch(() => {});
      }
    });
  }

  // The first output retains its existing archive key. Fetch the authenticated
  // receipt only once and bound concurrency for projects with up to 99 layers.
  async images(scope,id,count,action,getSources) {
    if (!Number.isInteger(count) || count<1 || count>100) throw Error('Invalid image count.');
    if(action==='remove'&&this.inUse){
      for(let i=0;i<count;i++){
        if(this.inUse(this.digest(i?[scope,i]:scope,id,false)))throw Error('Wait for Camera Room to finish before removing this entry.');
      }
    }
    let receipt, next=0;
    const urls=Array(count).fill(null), errors=[];
    const worker=async()=>{
      while(next<count){
        const i=next++, key=i===0?scope:[scope,i];
        try{
          if(action==='remove')await this.remove(key,id);
          else if(action==='check')urls[i]=(await this.check(key,id)).url;
          else if(action==='save'){
            const result=await this.save(key,id,async()=>{
              const sources=await (receipt??=getSources());
              if(!Array.isArray(sources)||sources.length!==count)throw Error('Image count changed. Refresh the result.');
              return sources[i];
            },'image');
            urls[i]=result.url;
          }else throw Error('Invalid archive action.');
        }catch(e){errors.push(e)}
      }
    };
    await Promise.all(Array.from({length:Math.min(count,4)},worker));
    if(errors.length&&(!urls.some(Boolean)||action!=='save'))throw errors[0];
    return {url:urls[0],urls,complete:urls.every(Boolean)};
  }

  remove(model,id) {
    return this.run(model,id,async () => {
      if(this.inUse?.(this.digest(model,id,false)))throw Error('Wait for Camera Room to finish before removing this entry.');
      const {url} = await this.check(model,id);
      if (url) await fsp.unlink(path.join(this.directory,path.basename(url)));
      return {url:null,deleted:Boolean(url)};
    });
  }

  async serve(route,req,res) {
    const match = /^\/results\/([a-f0-9]{64})\.(mp4|mov|webm|jpg|png|webp)$/.exec(route);
    if (!match) return res.writeHead(404).end();
    const file = path.join(this.directory,path.basename(route));
    const info = await fsp.lstat(file).catch(() => null);
    if (!info?.isFile() || !info.size) return res.writeHead(404).end();
    const size = info.size;
    const range = req.headers.range ? byteRange(req.headers.range,size) : {start:0,end:size-1};
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Accept-Ranges','bytes');
    if (!range) return res.writeHead(416,{'Content-Range':'bytes */'+size}).end();
    res.setHeader('Content-Type',types[match[2]]);
    res.setHeader('Content-Length',range.end-range.start+1);
    if (req.headers.range) {
      res.statusCode = 206;
      res.setHeader('Content-Range','bytes '+range.start+'-'+range.end+'/'+size);
    }
    if (req.method === 'HEAD') return res.end();
    // Seeking and closing a player routinely aborts its previous range request.
    await pipeline(fs.createReadStream(file,range),res).catch(() => res.destroy());
  }
}

module.exports = {ResultArchive};
