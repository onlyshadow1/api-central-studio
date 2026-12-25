'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {getLink}=require('./public/share.js');
const {mp4}=require('./share-video.cjs');

const lifetime=24*60*60*1000,maxClips=5,maxVideo=100*1024**2,maxBody=24*1024;
const failedLifetime=15*60*1000,maxStages=16;
const filename=/^(\d{1,16})-(\d{1,12})-(instagram|pinterest|file)-([0-9a-f]{64})\.mp4$/;
const partial=/^stage-(\d{1,16})-[a-f0-9-]{36}\.tmp$/;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const statuses={link:400,unavailable:422,restricted:422,size:413,timeout:504,busy:429,expired:410,storage:503};
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false});
function regular(s){
  return s?.isFile()&&!s.isSymbolicLink()&&s.nlink===1
}
class InboxError extends Error{
  constructor(code){super();this.code=code}
}
function check(ok,code='storage'){if(!ok)throw new InboxError(code)}

function createInbox({directory,resolveVideo,now=Date.now,notify}){
  const base=path.resolve(directory),root=path.join(base,'share-inbox-v1');
  let timer,queue=Promise.resolve(),active=0;
  // Handoffs live only in this Studio process. No URL, caption, ticket or
  // tracking data goes into the on-disk clip cache.
  const stages=new Map();
  let stageTimer,latest;
  function pruneStages(clips){
    clearTimeout(stageTimer);
    const time=now();
    let next=Infinity;
    for(const [ticket,job] of stages){
      const expires=job.createdAt+(job.state==='failed'?failedLifetime:lifetime);
      if(job.createdAt>time||time>=expires||
        (clips&&job.state==='ready'&&!clips.some(c=>c.id===job.id))){
        stages.delete(ticket);
      }else next=Math.min(next,expires)
    }
    if(Number.isFinite(next))stageTimer=setTimeout(pruneStages,Math.max(1,next-time)).unref()
  }
  function emit(event){
    if(notify)void Promise.resolve().then(()=>notify(event)).catch(()=>{});
  }
  function folder(){
    for(const p of [base,root]){
      if(!stat(p))fs.mkdirSync(p,{mode:0o700});
      const s=stat(p);
      check(s?.isDirectory()&&!s.isSymbolicLink()&&path.relative(p,fs.realpathSync.native(p))==='')
    }
  }
  function serial(work){
    const run=queue.then(work);
    queue=run.then(()=>{},()=>{});
    return run
  }
  // All metadata comes from a strictly formatted local filename. No source
  // links, cookies, downloaded titles, credentials or client paths are saved.
  function inventory(){
    folder();
    const time=now(),items=[];
    check(Number.isSafeInteger(time)&&time>=0);
    let next=Infinity;
    for(const name of fs.readdirSync(root)){
      const match=filename.exec(name),tmp=partial.exec(name);
      if(!match&&!tmp)continue;
      const file=path.join(root,name),s=stat(file);
      if(!regular(s))continue;
      const createdAt=Number((match||tmp)[1]);
      if(!Number.isSafeInteger(createdAt))continue;
      if(createdAt>time||time-createdAt>=lifetime){
        fs.unlinkSync(file);
        continue
      }
      if(tmp){next=Math.min(next,createdAt+lifetime);continue}
      items.push({createdAt,sequence:Number(match[2]),source:match[3],id:match[4],file,size:s.size})
    }
    items.sort((a,b)=>b.createdAt-a.createdAt||b.sequence-a.sequence);
    const clips=[];
    for(const item of items){
      if(clips.length>=maxClips||clips.some(c=>c.id===item.id)){
        fs.unlinkSync(item.file);
        continue
      }
      next=Math.min(next,item.createdAt+lifetime);
      if(item.size>0&&item.size<=maxVideo)clips.push(item)
    }
    clearTimeout(timer);
    // Expire idle clips while Studio is open. On restart or any request the
    // timestamps are checked again, including after sleep or an app crash.
    if(Number.isFinite(next))timer=setTimeout(()=>{serial(inventory)},Math.max(1,next-time)).unref();
    if(stages.size)pruneStages(clips);
    return clips
  }
  if(fs.existsSync(root))serial(inventory);
  async function save({bytes,source,id}){
    const clips=inventory(),time=now(),seq=(clips[0]?.sequence||0)+1;
    check(Number.isSafeInteger(time)&&time>=0&&seq<=999999999999);
    const file=path.join(root,time+'-'+seq+'-'+source+'-'+id+'.mp4');
    const temp=path.join(root,'stage-'+time+'-'+randomUUID()+'.tmp');
    const handle=await fs.promises.open(temp,'wx',0o600);
    try{
      try{await handle.writeFile(bytes)}finally{await handle.close()}
      folder();
      check(regular(stat(temp))&&!stat(file));
      fs.renameSync(temp,file)
    }finally{
      folder();
      if(regular(stat(temp)))fs.unlinkSync(temp)
    }
    check(inventory().some(c=>c.id===id),'expired')
  }
  async function open(id){
    check(typeof id==='string'&&/^[a-f0-9]{64}$/.test(id),'expired');
    const clip=inventory().find(c=>c.id===id);
    check(clip,'expired');
    const before=stat(clip.file);
    check(regular(before));
    const handle=await fs.promises.open(clip.file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{
      const s=await handle.stat();
      check(regular(s)&&s.ino===before.ino&&s.dev===before.dev&&s.size===clip.size);
      const bytes=await handle.readFile();
      check(bytes.length===s.size&&digest(bytes)===id);
      check(now()-clip.createdAt<lifetime,'expired');
      return {bytes,id,source:clip.source}
    }finally{await handle.close()}
  }
  async function download(url,signal){
    let video;
    try{video=await resolveVideo(url,{signal})}
    catch(e){
      const code=e?.code;
      throw new InboxError(typeof code==='string'&&Object.hasOwn(statuses,code)?code:'unavailable')
    }
    check(!signal.aborted,'timeout');
    const source=video?.name==='instagram-reel.mp4'?'instagram':video?.name==='pinterest-pin.mp4'?'pinterest':null;
    const bytes=video?.bytes;
    check(source&&video.type==='video/mp4'&&Buffer.isBuffer(bytes)&&bytes.length,'unavailable');
    check(bytes.length<=maxVideo,'size');
    const clip={source,bytes,id:digest(bytes)};
    await serial(()=>{
      check(!signal.aborted,'timeout');
      return save(clip)
    });
    return clip
  }
  // The phone may switch to the Home Screen app as soon as Safari submits
  // the handoff. Give it an independent, bounded lifetime on the PC.
  async function runStage(job){
    active++;
    try{
      const {id}=await download(job.url,AbortSignal.timeout(60000));
      job.id=id;job.state='ready';
      emit('import-ready')
    }catch(e){
      job.error=e instanceof InboxError?e.code:'storage';
      // Keep a confirmed login-gated Reel as an editable link for the same
      // lifetime as a shared clip. There are no playable bytes to announce.
      job.state=job.error==='restricted'?'linked':'failed';
      if(job.state==='failed'&&job.error!=='link'&&job.error!=='busy')emit('import-failed')
    }finally{active--;pruneStages()}
  }
  function stage(text){
    const url=getLink(text);
    check(url,'link');
    pruneStages();
    for(const job of stages.values()){
      if(job.url===url&&job.state==='pending'){
        latest=job.ticket;
        return job
      }
    }
    check(active<2,'busy');
    const job=register({url,state:'pending'});
    void runStage(job);
    return job
  }
  function register(details){
    if(stages.size>=maxStages){
      for(const [ticket,job] of stages){
        if(job.state!=='pending'){stages.delete(ticket);break}
      }
    }
    const createdAt=now();
    check(Number.isSafeInteger(createdAt)&&createdAt>=0);
    const job={ticket:randomUUID(),createdAt,...details};
    latest=job.ticket;
    stages.set(latest,job);
    pruneStages();
    return job
  }
  function staged(ticket=latest){
    if(ticket!==undefined)check(typeof ticket==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ticket),'link');
    pruneStages();
    return stages.get(ticket)||null
  }
  // The router verifies the origin and Studio header before entering either
  // handler. File bytes are accepted only on the dedicated upload route.
  async function upload(req,read,signal){
    const mime=String(req.headers?.['content-type']||'').split(';')[0].trim().toLowerCase();
    check(['video/mp4','video/quicktime','application/octet-stream'].includes(mime),'unavailable');
    const length=req.headers?.['content-length'];
    check(length===undefined||(/^\d+$/.test(length)&&Number(length)<=maxVideo),'size');
    check(active<2,'busy');
    active++;
    try{
      let bytes;
      try{bytes=await read(req,maxVideo)}catch{throw new InboxError('size')}
      check(!signal.aborted,'timeout');
      check(Buffer.isBuffer(bytes)&&bytes.length&&(length===undefined||bytes.length===Number(length)),'unavailable');
      check(bytes.length<=maxVideo,'size');
      try{mp4(bytes)}catch{throw new InboxError('unavailable')}
      const id=digest(bytes);
      return await serial(async()=>{
        check(!signal.aborted,'timeout');
        await save({source:'file',id,bytes});
        const job=register({url:'',source:'file',id,state:'ready'});
        emit('import-ready');
        return job
      })
    }finally{active--}
  }
  async function handle(req,res,read,file){
    const cancel=new AbortController(),abort=()=>cancel.abort();
    req.once?.('aborted',abort);
    res.once?.('close',abort);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/json');
    try{
      check(!req.method||req.method==='POST','link');
      if(file){
        const job=await upload(req,read,cancel.signal);
        if(!cancel.signal.aborted&&!res.destroyed)return res.end(JSON.stringify({job}));
        return
      }
      check(!(Number(req.headers?.['content-length'])>maxBody),'size');
      let raw,data;
      try{raw=await read(req,maxBody)}catch{throw new InboxError('size')}
      check(raw.length<=maxBody,'size');
      try{data=JSON.parse(raw.toString('utf8'))}catch{throw new InboxError('link')}
      if(cancel.signal.aborted||res.destroyed)return;
      if(data?.action==='stage'||data?.action==='staged'){
        const job=data.action==='stage'?stage(data.url):staged(data.ticket);
        return res.end(JSON.stringify({job}))
      }
      if(data?.action==='list'){
        const clips=(await serial(inventory)).map(({id,source,createdAt,size})=>({id,source,createdAt,size}));
        return res.end(JSON.stringify({clips}))
      }
      check(data?.action==='import'||data?.action==='open','link');
      const importing=data.action==='import';
      if(importing)check(typeof data.url==='string'&&data.url.trim()&&data.url.length<=16384,'link');
      check(active<2,'busy');
      let clip;
      active++;
      try{clip=importing?await download(data.url,cancel.signal):await serial(()=>open(data.id))}
      catch(e){
        // A resolver may reject an invalid link before starting any download.
        if(importing&&!cancel.signal.aborted&&!res.destroyed&&e?.code!=='link'&&e?.code!=='busy')emit('import-failed');
        throw e
      }finally{active--}
      const {id,source,bytes}=clip;
      if(cancel.signal.aborted||res.destroyed)return;
      if(importing)emit('import-ready');
      res.setHeader('Content-Type','video/mp4');
      res.setHeader('Content-Length',bytes.length);
      res.setHeader('X-Clip-Id',id);
      res.setHeader('X-Clip-Source',source);
      return res.end(bytes)
    }catch(e){
      if(cancel.signal.aborted||res.destroyed||res.headersSent)return;
      const code=e instanceof InboxError?e.code:'storage';
      res.writeHead(statuses[code]);
      return res.end(JSON.stringify({error:code}))
    }finally{
      req.removeListener?.('aborted',abort);
      res.removeListener?.('close',abort)
    }
  }
  const inbox=(req,res,read)=>handle(req,res,read,false);
  inbox.upload=(req,res,read)=>handle(req,res,read,true);
  return inbox
}
module.exports={createInbox};
