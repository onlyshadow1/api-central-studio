'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {classify,ShotError}=require('./shot-codex.cjs');

// Accept the bounded JPEG contact sheet only. Never accept a caller-defined
// prompt, provider, URL, CLI flag, destination or path.
function sheet(image){
  const prefix='data:image/jpeg;base64,';
  if(typeof image!=='string'||image.length>2_000_000||!image.startsWith(prefix))throw new ShotError('invalid');
  const bytes=Buffer.from(image.slice(prefix.length),'base64');
  if(bytes.length<32||prefix+bytes.toString('base64')!==image||bytes.readUInt16BE(0)!==0xffd8||
      bytes.readUInt16BE(bytes.length-2)!==0xffd9)throw new ShotError('invalid');
  for(let i=2;i+10<bytes.length&&bytes[i]===255;){
    const marker=bytes[i+1],n=bytes.readUInt16BE(i+2);
    if(n<2||i+n+2>bytes.length||marker===0xda)break;
    if(marker===0xc0||marker===0xc2){
      const h=bytes.readUInt16BE(i+5),w=bytes.readUInt16BE(i+7);
      if(n>=8&&w>0&&h>0&&w<=1024&&h<=1024&&w%2===0&&h%2===0)return bytes;
      break
    }
    i+=2+n
  }
  throw new ShotError('invalid')
}
function createFraming(directory,run=classify){
  const file=path.join(directory,'video-framing-v1.enabled');
  const cache=new Map(),pending=new Map();
  let queue=Promise.resolve();
  function enabled(){
    try{return fs.lstatSync(file).isFile()&&fs.readFileSync(file,'utf8')==='codex-plan'}catch{return false}
  }
  function configure(on){
    if(typeof on!=='boolean')throw new ShotError('invalid');
    if(!on){fs.rmSync(file,{force:true});cache.clear()}
    else if(!enabled()){
      fs.mkdirSync(directory,{recursive:true,mode:0o700});
      fs.writeFileSync(file,'codex-plan',{flag:'wx',mode:0o600})
    }
    return {videoAuto:enabled()}
  }
  async function analyze(input){
    if(!enabled())throw new ShotError('stopped');
    if(Object.keys(input).some(key=>!['action','image','refresh'].includes(key))||
      (input.refresh!=null&&typeof input.refresh!=='boolean'))throw new ShotError('invalid');
    const bytes=sheet(input.image),id=createHash('sha256').update(bytes).digest('hex');
    for(const [key,row] of cache)if(row.expires<=Date.now())cache.delete(key);
    if(!input.refresh&&cache.has(id))return cache.get(id).value;
    if(pending.has(id))return pending.get(id);
    if(pending.size>=2)throw new ShotError('busy');
    const task=queue.then(async()=>{
      if(!enabled())throw new ShotError('stopped');
      const shot=await run(bytes);
      if(!enabled())throw new ShotError('stopped');
      const value={shot,model:'Codex · ChatGPT'};
      if(cache.size>=80)cache.delete(cache.keys().next().value);
      cache.set(id,{value,expires:Date.now()+45*60000});
      return value
    }).finally(()=>pending.delete(id));
    pending.set(id,task);queue=task.catch(()=>{});
    return task
  }
  return {enabled,configure,analyze}
}
module.exports={createFraming,sheet};
