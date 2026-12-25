'use strict';

// Keep watching already submitted jobs while iOS suspends a browser. A watcher
// can only read the existing task. It never receives a submission callback.
const idleMs=15000, maxAgeMs=2*60*60*1000, maxJobs=128, parallel=4;
const keyOf=(provider,model,id)=>[provider,model,id].every(v=>typeof v==='string'&&v.length&&v.length<=1024)
  ?JSON.stringify([provider,model,id]):null;
const eventFor=state=>state==='succeeded'?'generation-ready':state==='failed'?'generation-failed':null;

function createStudioEvents({notify,enabled}){
  const watching=new Map(),finished=new Map();
  let timer,closed=false;

  function active(current){
    try{return !closed&&enabled()&&(!current||current())}
    catch{return false}
  }
  function forget(job){
    watching.delete(job.key);
    if(!watching.size){clearInterval(timer);timer=undefined}
  }
  function live(job){
    if(!job||watching.get(job.key)!==job)return false;
    if(Date.now()<job.deadline&&active(job.current))return true;
    forget(job);
    return false;
  }
  function deliver(key,event){
    if(key){
      finished.set(key,Date.now()+maxAgeMs);
      if(finished.size>512)finished.delete(finished.keys().next().value);
    }
    // A failed push must never turn a paid submission into an apparent error.
    // Do not pass provider responses, identifiers or prompts to notification code.
    try{Promise.resolve(notify(event)).catch(()=>{})}catch{}
  }
  function generated({provider,model,task,poll,current}){
    if(!active(current))return;
    const key=keyOf(provider,model,task?.id),event=eventFor(task?.state);
    if(key&&finished.get(key)>Date.now())return;
    const existing=watching.get(key);
    if(live(existing)){
      if(event)update(existing,task);
      return;
    }
    if(event)return deliver(key,event);
    if(!key||task?.state!=='running'||typeof poll!=='function'||watching.size>=maxJobs)return;
    const now=Date.now();
    watching.set(key,{key,id:task.id,poll,current,deadline:now+maxAgeMs,next:now+idleMs,errors:0});
    timer??=setInterval(tick,1000).unref();
  }
  function update(job,task){
    if(!live(job))return;
    // A transport timeout or unexpected ID is not a failed generation.
    if(task?.id!==job.id){
      job.next=Date.now()+30000*2**Math.min(job.errors++,2);
      return;
    }
    const event=eventFor(task.state);
    if(event){
      forget(job);
      deliver(job.key,event);
    }else{
      job.errors=0;
      job.next=Date.now()+idleMs;
    }
  }
  function observed({provider,model,id,task}){
    update(watching.get(keyOf(provider,model,id)),task);
  }
  function check(job,poll,background){
    if(job.read)return job.read;
    job.background=background;
    job.read=(async()=>poll(job.id))().then(task=>{
      update(job,task);
      return task;
    },error=>{
      update(job,null);
      throw error;
    }).finally(()=>{job.read=null});
    return job.read;
  }
  async function status({provider,model,id,poll,current}){
    const job=watching.get(keyOf(provider,model,id));
    return live(job)&&(!current||current())?check(job,poll,false):poll(id);
  }
  function tick(){
    let busy=0;
    const due=[];
    for(const job of watching.values()){
      if(!live(job))continue;
      if(job.read){if(job.background)busy++}
      else if(Date.now()>=job.next)due.push(job);
    }
    // The foreground polls every 6.5 seconds. Only take over after it stops.
    for(const job of due.sort((a,b)=>a.next-b.next)){
      if(busy>=parallel)break;
      busy++;
      check(job,job.poll,true).catch(()=>{});
    }
  }
  function close(){
    closed=true;
    clearInterval(timer);
    watching.clear();
    finished.clear();
  }
  return {generated,observed,status,close};
}
module.exports={createStudioEvents};
