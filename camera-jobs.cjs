'use strict';
const fs=require('node:fs/promises'), path=require('node:path');
const {randomUUID}=require('node:crypto');

// No archive watcher. Only the explicit approval route can enqueue a result.
// Each archived output (including each layer) owns a separate Drive receipt.
function createCameraJobs({directory,results,cameraRoom,notify}){
  const root=path.resolve(directory,'camera-jobs'),active=new Map();
  let tail=Promise.resolve();
  const receipt=key=>path.join(root,key+'.json');
  async function store(key,data){
    const tmp=receipt(key)+'.'+randomUUID()+'.part';
    await fs.mkdir(root,{recursive:true});
    try{
      await fs.writeFile(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});
      await fs.rename(tmp,receipt(key));
    }finally{await fs.rm(tmp,{force:true}).catch(()=>{})}
  }
  async function read(key){
    try{return JSON.parse(await fs.readFile(receipt(key),'utf8'))}
    catch(e){
      if(e.code==='ENOENT')return null;
      throw Error('Camera Room could not read the saved export status. Check local storage.')
    }
  }
  function summary(row){
    if(!row)return {status:'idle'};
    if(row.status==='done')return {status:'done',filenames:row.filenames};
    // Older versions also stored the GPU warning for failed input checks.
    // Keep the receipt and any saved progress intact until explicit approval.
    if(row.status==='failed'&&row.error==='The local Qwen Q4 export failed. Check Camera Room and GPU availability.')
      return {status:'failed',error:'The previous export stopped before the PNG was saved. Retry here using the original in History.'};
    return {status:'failed',error:row.error||'Camera Room was interrupted. Approve again to resume.'}
  }
  async function run(key,kind,filename,job,state){
    const workDir=path.join(root,key);
    let event='export-failed';
    job.status='running';
    const save=async next=>{
      await store(key,{status:'running',state:next});
      state=next;
    };
    try{
      await fs.mkdir(workDir,{recursive:true});
      await save(state);
      cameraRoom??=require('./camera-room.cjs').createCameraRoom();
      const signal=AbortSignal.timeout((kind==='image'?180:10)*60000);
      const output=await cameraRoom({file:path.join(results.directory,filename),kind,workDir,state,save,signal});
      await store(key,{status:'done',filenames:output.filenames});
      event='export-ready';
      if(path.dirname(workDir)===root&&/^[a-f0-9]{64}$/.test(key)){
        await fs.rm(workDir,{recursive:true,force:true,maxRetries:2}).catch(()=>{});
      }
    }catch(e){
      const error=e?.name==='TimeoutError'?'Camera Room timed out. Check the export before retrying.':
        String(e?.publicMessage||'Camera Room could not finish the export. Check local storage and retry.').slice(0,400);
      await store(key,{status:'failed',error,state}).catch(()=>{});
    }finally{active.delete(key)}
    // Delivery is best effort. Never hold the queue or send receipt details.
    if(notify)void Promise.resolve().then(()=>notify(event)).catch(()=>{});
  }
  async function request(scope,{id,index=0,localUrl,approved},kind,start){
    if(typeof id!=='string'||!id||id.length>1024||!['image','video'].includes(kind)||
       !Number.isSafeInteger(index)||index<0||index>99||index&&kind!=='image')throw Error('Invalid Camera Room selection.');
    if(start&&approved!==true)throw Error('Approve this result before running Camera Room.');
    const slot=index?[scope,index]:scope;
    return results.run(slot,id,async()=>{
      const {url}=await results.check(slot,id);
      const match=url?.match(/^\/results\/([a-f0-9]{64})\.(jpg|png|webp|mp4|mov|webm)$/);
      if(!match||url!==localUrl)throw Error('Select a locally saved result from History.');
      const [,key,ext]=match;
      if((kind==='image')!==['jpg','png','webp'].includes(ext))throw Error('Result type mismatch.');
      if(ext==='webm')throw Error('Camera Room accepts MOV and MP4 video. This WebM original is still saved.');
      if(active.has(key))return {...active.get(key)};
      const row=await read(key);
      if(!start||row?.status==='done')return summary(row);
      const job={status:'queued'};
      active.set(key,job);
      tail=tail.then(()=>run(key,kind,path.basename(url),job,row?.state||{}));
      return {...job};
    });
  }
  return {request,active:key=>active.has(key)};
}
module.exports={createCameraJobs};
