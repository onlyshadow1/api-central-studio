'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/public/studio.js','utf8');
const between=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const failure={id:'existing',state:'failed',url:'',error:'The upstream execution timed out, please submit the request again.'};
function setup(){
 const job={...failure,uid:'a',name:'Sunburst Saver',time:42,snapshotKey:'snap',refCount:6,estimatedUsd:.04,
   settings:{provider:'apipod',model:'gpt-image-2.6-sunburst-saver',prompt:'original'}};
 const calls=[],saved=[],archives=[],timers=[],messages=[];
 const ctx=vm.createContext({
   owner:s=>s.provider,providerTitle:s=>s.provider,provider:{id:'other'},connected:true,historyItems:[job],focusJob:job,tab:'preview',
   document:{createElement(){return {}}},esc:String,dollars:String,
   async post(path,data){calls.push([path,{...data}]);return ctx.reply()},
   reply:()=>({...failure}),mediaHistory:{save:async j=>saved.push({...j})},archiveResult:j=>archives.push(j.id),
   setTimeout:(fn,ms)=>timers.push({fn,ms}),notify:s=>messages.push(s),
   showJob(){},redraw(){},refresh(){},recoverOutputs(){}
 });
 vm.runInContext(between('function jobCost(', 'function switchTab(')+between('function updateJob(', 'function referenceReview('),ctx);
 return {job,ctx,calls,saved,archives,timers,messages}
}
test('timeout check only queries the original APIPod ID, even after switching providers',async()=>{
 const {ctx,job,calls,archives,messages,timers}=setup();
 assert.equal(ctx.taskTimedOut(job),true);
 assert.match(ctx.jobCost(job),/Final cost unavailable/);
 const button=ctx.resultCheckButton(job);
 assert.equal(button.textContent,'Check result');
 await Promise.all([button.onclick(),button.onclick()]);
 assert.deepEqual(calls,[['status',{provider:'apipod',model:job.settings.model,id:job.id}]]);
 assert.equal(job.state,'failed');
 assert.equal(job.error,failure.error);
 assert.match(messages.at(-1),/still reports a timeout/);
 assert.deepEqual([archives,timers],[[],[]]);
 assert.equal(ctx.resultCheckButton(job).disabled,false)
});
test('a late result updates the existing history entry and uses the normal local save',async()=>{
 const {ctx,job,archives,saved,timers,calls}=setup();
 ctx.reply=()=>({id:'existing',state:'succeeded',error:'',url:'https://example.org/file.png',costUsd:.03});
 await ctx.track(job,true);
 await ctx.track(job,true);
 assert.equal(job.state,'succeeded');
 assert.equal(job.error,'');
 assert.equal(ctx.canCheckResult(job),false);
 assert.equal(calls.length,1);
 assert.deepEqual(archives,['existing']);
 assert.equal(saved.length,1);
 assert.deepEqual([saved[0].time,job.snapshotKey,job.refCount,job.estimatedUsd,job.costUsd,job.settings.prompt],[42,'snap',6,.04,.03,'original']);
 assert.equal(timers.length,0)
});
test('status lookup failure or mismatched ID cannot overwrite a saved failure or resubmit',async()=>{
 const {ctx,job,saved,archives,timers,messages,calls}=setup();
 const before=structuredClone(job);
 ctx.reply=()=>{throw Error('Status check timed out')};
 await ctx.track(job,true);
 ctx.reply=()=>({id:'other',state:'succeeded',url:'https://example.org/wrong.png'});
 await ctx.track(job,true);
 assert.deepEqual(job,before);
 assert.deepEqual([saved,archives,timers],[[],[],[]]);
 assert.equal(messages.length,2);
 assert.ok(calls.every(([route])=>route==='status'))
});
test('a job still being processed resumes polling and survives a local read timeout',async()=>{
 const {ctx,job,calls,timers,archives}=setup();
 ctx.reply=()=>({id:job.id,state:'running',error:''});
 await ctx.track(job,true);
 assert.equal(job.state,'running');
 assert.equal(job.error,'');
 ctx.reply=()=>{throw Error('Status check timed out')};
 await timers.shift().fn();
 assert.equal(job.state,'running');
 assert.match(job.note,/Status check timed out.*Checking the same task again/);
 ctx.reply=()=>({id:job.id,state:'succeeded',url:'https://example.org/ready.png'});
 await timers.shift().fn();
 assert.deepEqual(archives,[job.id]);
 assert.deepEqual(calls.map(c=>c[0]),['status','status','status']);
 assert.equal(timers.length,0)
});
test('resume checks all pending jobs, never failed entries or deleted tasks',async()=>{
 const {ctx,job,calls}=setup();
 const job2={...job,uid:'b',state:'running',id:'next'};
 const job3={...job,uid:'c',state:'running',id:'last'};
 ctx.historyItems.push(job2,job3);
 ctx.reply=()=>({state:'running'});
 ctx.resume();
 assert.deepEqual(calls.map(c=>c[1].id),['next','last']);
 ctx.historyItems.shift();
 await ctx.track(job,true);
 assert.equal(calls.length,2);
 assert.equal(ctx.canCheckResult({...job,id:''}),false);
 assert.equal(ctx.canCheckResult({...job,settings:{provider:'other',model:'a'}}),true)
});
test('checks route to the original provider for all built-ins and a newly added provider',async()=>{
 for(const id of ['gengen','wanapi','apipod','sogni','openai','future-provider']){
   const {job,ctx,calls,archives}=setup();
   job.settings={provider:id,model:id+'-model'};
   job.url='https://example.org/preview.png';
   assert.equal(ctx.failureTitle(job),id+' timed out');
   const button=ctx.resultCheckButton(job);
   assert.equal(button.disabled,false);
   assert.ok(button.title.includes(id));
   ctx.reply=()=>({id:job.id,state:'succeeded',url:'/results/existing.png',localUrl:'/results/existing.png'});
   await button.onclick();
   assert.deepEqual(calls,[['status',{provider:id,model:id+'-model',id:job.id}]]);
   assert.equal(job.error,'');
   assert.deepEqual(archives,[job.id])
 }
});
test('a new adapter inherits terminal timeout and receipt checks without a provider override',()=>{
 const {taskResult}=require('./task-timeout.cjs');
 for(const state of ['TIMEOUT','timed-out','timed_out','timed out']){
   const job=taskResult({state,id:'existing',error:'Worker limit',url:'https://example.org/preview'},'existing');
   assert.equal(job.state,'failed');assert.match(job.error,/timed out.*Worker limit/);
   assert.equal(job.url,'')
 }
 assert.throws(()=>taskResult({id:'other',state:'succeeded'},'existing'),/different task ID/);
 const running={id:'existing',state:'running'};
 assert.equal(taskResult(running,'existing'),running)
});
test('failed preview opens the saved inputs even when a new provider returns no task ID',async()=>{
 const {ctx,job,calls}=setup();
 job.settings.provider='future-provider';
 const node=()=>({children:[],append(...items){this.children.push(...items)}});
 let actions,restored;
 const nodes={screen:{querySelector:()=>({})},examples:{},caption:{querySelector:()=>({after(row){actions=row}})}};
 Object.assign(ctx,{document:{createElement:node},$:id=>nodes[id],modelFor:()=>({output:'image'}),
   cameraFlow:{show(){}},switchTab(){},icon:()=>'',draft:{async fromHistory(name,load){restored=await load()}}});
 const snapshot={prompt:'original',refs:['reference'],settings:job.settings};
 ctx.mediaHistory.load=async j=>{assert.equal(j.snapshotKey,'snap');return snapshot};
 vm.runInContext(between('function showJob(', 'function updateJob('),ctx);
 for(const id of ['existing','']){
   job.id=id;ctx.showJob(job);
   const [check,load]=actions.children;
   assert.equal(check.textContent,'Check result');assert.equal(check.disabled,!id);
   assert.equal(load.textContent,'Open as draft');
   await load.onclick();assert.equal(restored,snapshot);
   assert.deepEqual(calls,[])
 }
});
