'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/public/studio.js','utf8');
const between=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const usdBalance=usd=>({usd,availableUsd:usd,keyRemainingUsd:null});
const genBalance=availableCredits=>({wallets:[{billingScope:'personal',availableCredits,totalCredits:100}]});
const sparkBalance=spark=>({spark,totalSpark:spark+10,freeSpark:10,availableUsd:spark/200,usd:(spark+10)/200});
function studio(id='apipod'){
 const nodes={},timers=new Map(),frames=new Set(),effects=[],calls=[],errors=[];
 const $=key=>nodes[key]??={hidden:true,style:{},setAttribute(k,v){this[k]=v},querySelector(){return {}},
   animate(steps){const effect={steps,cancel(){this.cancelled=true}};effects.push(effect);return effect}};
 const ctx=vm.createContext({
   $,accountRevision:1,provider:{id},wallet:null,connected:true,
   document:{hidden:false},window:{matchMedia:()=>({matches:ctx.reduced})},performance:{now:()=>0},
   requestAnimationFrame(fn){frames.add(fn);return fn},cancelAnimationFrame(fn){frames.delete(fn)},
   setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)},
   usesPremiumSpark:()=>ctx.premium,providerTitle:s=>s.provider,estimate(){},notify:m=>errors.push(m),
   async post(path,data){calls.push(path);
     if(path==='balance')return ctx.balance();
     if(path==='status')return {id:data.id,state:ctx.status};
     if(path==='validate')return {};
     if(path==='generate')return {id:'receipt',state:ctx.submitted};
     throw Error(path)
   },
   balance:()=>ctx.next,status:'succeeded',submitted:'succeeded',historyItems:[],tab:'preview',focusJob:null,
   mediaHistory:{async save(){},async snapshot(){return {}}},archiveResult(){},showJob(){},
   busy:false,crypto,URL,model:{name:'Sample',output:'image'},refs:[],price:{usd:1},imageFields(){},
   input:()=>({provider:id,outputs:1,refs:[]}),captureEditor:()=>({settings:{provider:id}}),
   priceSettings(){},quotedSettings:undefined,referenceReview(){return ''},costCredits(){return ''},close(){},modal(){}
 });
 vm.runInContext(between('const esc=', 'const icon=')+between('const usd=','function account(')+
   between('const owner=', 'const service=')+between('function updateJob(','function resume(')+
   between("$('editor').onsubmit=",'function captureEditor('),ctx);
 const tick=async ms=>{
   for(const [fn,delay] of [...timers])if(delay===ms){timers.delete(fn);fn()}
   await new Promise(resolve=>setImmediate(resolve))
 };
 const frame=ms=>{for(const fn of [...frames]){frames.delete(fn);fn(ms)}};
 const track=(uid=id,provider=id)=>ctx.track({uid,id:uid,settings:{provider},state:'running'});
 const submit=async()=>{await $('editor').onsubmit({preventDefault(){}});await $('pay').onclick()};
 return {ctx,$,calls,effects,errors,timers,frames,frame,tick,track,submit}
}
test('concurrent completions share a read, display a smooth debit and keep the real balance for accessibility',async()=>{
 const {ctx,$,calls,track,tick,frame,effects,errors}=studio();
 ctx.walletUI(usdBalance(16.16));ctx.next=usdBalance(15.83);
 await Promise.all([track('first'),track('second')]);await tick(100);
 assert.deepEqual(calls,['status','status','balance']);assert.deepEqual(errors,[]);
 assert.equal(ctx.wallet.usd,15.83);assert.match($('balance')['aria-label'],/15\.83/);
 assert.equal($('amount').textContent,'$16.16 available');assert.equal(effects.length,2);
 frame(425);assert.equal($('amount').textContent,'$15.91 available');
 frame(860);assert.equal($('amount').textContent,'$15.83 available');assert.equal($('total').textContent,'$15.83 account')
});
test('a synchronous generation refreshes once and a late debit gets one bounded recheck',async()=>{
 const {ctx,$,calls,timers,submit,tick,frame,frames}=studio('gengen');
 ctx.walletUI(genBalance(75));ctx.next=genBalance(75);
 await submit();await tick(100);
 assert.deepEqual(calls,['validate','generate','balance']);assert.equal(frames.size,0);
 assert.equal($('amount').textContent,'75 cr · ≈ $1.88');
 ctx.next=genBalance(60);await tick(3500);frame(850);
 assert.equal($('amount').textContent,'60 cr · ≈ $1.50');assert.equal($('fill').style.width,'60%');
 assert.equal(timers.size,0);assert.equal(calls.length,4)
});
test('a pending submission waits for completion, unrelated provider jobs and OpenAI do not refresh the wallet',async()=>{
 const {ctx,calls,submit,track,tick}=studio('gengen');
 ctx.walletUI(genBalance(75));ctx.submitted=ctx.status='running';
 await submit();await tick(100);
 assert.deepEqual(calls,['validate','generate','status']);
 ctx.status='succeeded';await track('other','wanapi');await tick(100);
 assert.equal(calls.includes('balance'),false);
 const direct=studio('openai');await direct.track();await direct.tick(100);
 assert.deepEqual(direct.calls,['status'])
});
test('provider changes cancel in-flight frames, delayed reads and stale responses',async()=>{
 const {ctx,$,calls,track,tick,frame,frames,effects}=studio();
 ctx.walletUI(usdBalance(16));ctx.next=usdBalance(15);await track();await tick(100);
 assert.equal(frames.size,1);await track();
 let resolve;ctx.balance=()=>new Promise(done=>resolve=done);const pending=ctx.refresh();
 ctx.accountRevision++;ctx.provider={id:'gengen'};ctx.walletUI(genBalance(55));
 resolve(usdBalance(14));await pending;await tick(100);frame(900);
 assert.equal(calls.filter(x=>x==='balance').length,2);assert.equal(frames.size,0);
 assert.ok(effects.every(effect=>effect.cancelled));assert.equal($('amount').textContent,'55 cr · ≈ $1.38')
});
test('out-of-order refreshes cannot overwrite a newer balance, reduced motion shows fractional USD immediately',async()=>{
 const {ctx,$,effects,frames}=studio('wanapi');
 ctx.reduced=true;ctx.walletUI(usdBalance(16));
 let resolve;ctx.balance=()=>new Promise(done=>resolve=done);const old=ctx.refresh();
 ctx.balance=()=>usdBalance(15.123456);await ctx.refresh();resolve(usdBalance(15.5));await old;
 assert.equal($('amount').textContent,'$15.123456 available');assert.equal(effects.length,0);assert.equal(frames.size,0)
});
test('both Spark modes retain their units, totals and subline',async()=>{
 const {ctx,$,track,tick,frame}=studio('sogni');
 ctx.premium=true;ctx.walletUI(sparkBalance(120));ctx.next=sparkBalance(80);
 await track();await tick(100);frame(850);
 assert.equal($('amount').textContent,'80 Premium Spark');assert.equal($('total').textContent,'≈ $0.40 · 10 regular Spark');
 ctx.premium=false;ctx.meter(ctx.wallet);ctx.next=sparkBalance(50);
 await track();await tick(100);frame(850);
 assert.equal($('amount').textContent,'60 total Spark');assert.equal($('total').textContent,'≈ $0.30 · 50 Premium Spark')
});
test('a second confirmed change continues from the on-screen amount with a single active counter',async()=>{
 const {ctx,$,track,tick,frame,frames}=studio();
 ctx.walletUI(usdBalance(16.16));ctx.next=usdBalance(15.83);await track();await tick(100);frame(425);
 const midpoint=$('amount').textContent;
 ctx.next=usdBalance(15.20);await track();await tick(100);
 assert.equal($('amount').textContent,midpoint);assert.equal(frames.size,1);
 frame(850);assert.equal($('amount').textContent,'$15.20 available');assert.equal(frames.size,0)
});
test('an early charge stays settled, with no synthetic debit or endless rechecking',async()=>{
 const {ctx,$,track,tick,frame,calls,frames,timers}=studio();
 ctx.walletUI(usdBalance(16));ctx.next=usdBalance(14.9);await ctx.refresh();frame(900);
 await track();await tick(100);await tick(3500);
 assert.equal($('amount').textContent,'$14.90 available');assert.equal(frames.size,0);
 assert.equal(timers.size,0);assert.deepEqual(calls,['balance','status','balance','balance'])
});
test('a provider without numeric credit access never invents an amount or schedules an extra read',async()=>{
 const {ctx,$,track,tick,timers,frames}=studio('custom');
 ctx.provider.custom={baseUrl:'https://example.org/'};ctx.walletUI({verified:true});ctx.next={verified:true};
 await track();await tick(100);
 assert.equal($('amount').textContent,'Key saved');assert.equal($('total').textContent,'example.org');
 assert.equal(timers.size,0);assert.equal(frames.size,0)
});
test('a failed balance read does not retry the paid submission or leave a false counter running',async()=>{
 const {ctx,$,track,tick,calls,errors,frames,timers}=studio();
 ctx.walletUI(usdBalance(16));ctx.next=usdBalance(15);await track();await tick(100);
 ctx.balance=()=>{throw Error('Unavailable')};await track();await tick(100);
 assert.equal($('amount').textContent,'Unavailable');assert.equal(frames.size,0);assert.equal(timers.size,0);
 assert.deepEqual(errors,['Unavailable']);assert.deepEqual(calls,['status','balance','status','balance'])
});
