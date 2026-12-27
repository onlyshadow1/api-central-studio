'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/public/studio.js','utf8');
const between=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
const quote={usd:9.6,perRequestUsd:4.8,rate:.24,summary:'10s in + 10s out · 20s billed',detail:'10s in + 10s out · $4.80 per request × 2'};
function setup(){
 const nodes={},calls=[],saved=[],dialogs=[],notices=[];
 const $=id=>nodes[id]??={hidden:true,querySelector(){return {}}};
 const request={provider:'apipod',model:'wan3.0-spicy-r2v',outputs:2,duration:10,resolution:'1080P',options:{generateAudio:true}};
 const ctx=vm.createContext({
   $,all:()=>[],MediaCatalog:require('./public/catalog.js'),ReferenceLabels:require('./public/reference-labels.js'),
   model:{name:'Wan',id:request.model,output:'video',nativeTags:true,modes:[{id:'r2v',roles:[{id:'referenceVideos',kind:'video',max:1}]}]},
   provider:{id:'apipod',name:'APIPod'},revision:0,priceTimer:null,price:null,
   connected:true,busy:false,historyItems:[],crypto,clearTimeout,quote,
   refs:[{kind:'video',role:'referenceVideos',seconds:10,url:'https://example.org/v.mp4'}],formats:{video:true},
   input:()=>structuredClone({...request,refs:ctx.refs}),captureEditor:()=>({settings:request}),
   async post(route,data){
     calls.push({route,data});
     if(route==='quote')return ctx.quote;
     if(route==='validate')return ctx.validation??{ok:true,labels:[ctx.provider.id==='apipod'?'@Video1':'Video 1']};
     if(route==='generate')return {state:'running',id:'task-'+calls.length,costUsd:99};
     throw Error('Unexpected '+route)
   },
   mediaHistory:{snapshot:async()=>({snapshotKey:'example'}),save:async job=>saved.push(job)},
   refresh(){},showJob(){},track(){},imageFields(){},close(){},referenceReview(){return ''},
   notify:message=>notices.push(message),modal:(title,html)=>dialogs.push({title,html})
 });
 vm.runInContext(between('const esc=', 'const icon=')+between('const usd=','const wanBalance=')+
   between('const owner=', 'const service=')+between('const costCredits=', 'let checking=')+
   between('let quotedSettings;', 'function release(')+between('function podJobQuote(', 'function switchTab(')+
   between('function updateJob(', 'const polling=')+between("$('editor').onsubmit=", 'function meter('),ctx);
 return {ctx,$,calls,saved,dialogs,notices,request,review:()=>$('editor').onsubmit({preventDefault(){}})}
}
test('APIPod displays the duration breakdown, validates the reviewed total and saves each quoted task separately',async()=>{
 const {ctx,$,calls,saved,dialogs,review}=setup();
 await ctx.estimate();
 assert.equal($('priceSummary').textContent,quote.summary);
 assert.equal($('priceSummary').hidden,false);
 assert.match($('price').innerHTML,/\$9\.60.*\$0\.24\/s/);
 assert.equal($('cost').title,quote.detail);
 await review();
 assert.deepEqual(calls.map(x=>x.route),['quote','validate']);
 assert.match(dialogs[0].html,/Estimated \$9\.60/);
 await $('pay').onclick();
 assert.equal(saved.length,2);
 assert.deepEqual(calls.filter(x=>x.route==='generate').map(x=>x.data.estimate),[9.6,9.6]);
 for(const job of saved){
   assert.equal(job.estimatedUsd,4.8);assert.equal(job.costUsd,undefined);
   assert.match(ctx.jobCost(job),/Estimated \$4\.80.*pending/);
 }
});
test('missing or mismatched provider labels stop review before any upload or charge',async()=>{
 for(const validation of [{},{ok:true,labels:[]},{ok:true,labels:['@Image1']},{ok:true,labels:['@Video2']}]){
   const {ctx,calls,dialogs,notices,review}=setup();
   ctx.validation=validation;
   await ctx.estimate();await review();
   assert.deepEqual(calls.map(x=>x.route),['quote','validate']);
   assert.equal(dialogs.length,0);
   assert.equal(notices.at(-1),'Could not verify the reference order.')
 }
});
test('recent comparable receipts use clip lengths and per-request settings without changing the live price',async()=>{
 const {ctx,$,request}=setup();
 const old={snapshotKey:'old',state:'succeeded',settings:{...request,outputs:1},refCount:1,costUsd:4.72};
 ctx.historyItems.push({...old,state:'running',costUsd:10},{...old,settings:{...request,resolution:'720P'},costUsd:1},
   {...old,snapshotKey:'different',costUsd:2},old);
 ctx.mediaHistory.load=async j=>({refs:[{...ctx.refs[0],seconds:j.snapshotKey==='different'?9.26:10}]});
 ctx.quote={...quote};
 await ctx.estimate();
 assert.equal(ctx.price.usd,9.6);assert.match($('priceSummary').textContent,/Last similar charge \$4\.72 per request/);
 assert.match($('cost').title,/Last similar charge/);
 ctx.quote={...quote,preDeduct:true};await ctx.estimate();assert.doesNotMatch($('priceSummary').textContent,/Last similar/);
 ctx.quote={...quote};ctx.refs[0].seconds=9;await ctx.estimate();assert.doesNotMatch($('priceSummary').textContent,/Last similar/);
 ctx.refs[0].seconds=10;ctx.mediaHistory.load=async()=>{throw Error('Unavailable')};
 ctx.historyItems.splice(0,4,{...old});await ctx.estimate();assert.equal(ctx.price.usd,9.6);
 assert.doesNotMatch($('priceSummary').textContent,/Last similar/);
});
test('APIPod explicitly labels image holds and preserves the settled amount separately',async()=>{
 const {ctx,$,dialogs,review,request,saved}=setup();
 request.model='gpt-image-2';ctx.refs=[];ctx.model.output='image';
 ctx.quote={usd:1,perRequestUsd:.5,preDeduct:true,detail:'APIPod settles against actual usage.'};
 await ctx.estimate();assert.equal($('estimateLabel').textContent,'Temporary hold');
 $('cost').onclick();assert.equal(dialogs[0].title,'Temporary hold');
 await review();assert.match(dialogs[1].html,/Temporary hold \$1\.00/);
 await $('pay').onclick();
 const task=saved[0];
 ctx.updateJob(task,{state:'succeeded',costUsd:.03125});
 assert.match(ctx.jobCost(task),/APIPod reported \$0\.03125.*Temporary hold \$0\.50/);
});
test('APIPod never labels pending or missing charges as settled and reads old history without a new estimate',()=>{
 const {ctx}=setup(),item={settings:{provider:'apipod'},state:'running',costUsd:99};
 ctx.updateJob(item,{state:'succeeded'});
 assert.match(ctx.jobCost(item),/unavailable/);
 assert.doesNotMatch(ctx.jobCost(item),/99/);
 ctx.updateJob(item,{state:'succeeded',costUsd:0});
 assert.match(ctx.jobCost(item),/reported \$0\.00/);
 ctx.updateJob(item,{state:'succeeded',costUsd:2.25});
 assert.match(ctx.jobCost(item),/reported \$2\.25/);
 assert.doesNotMatch(ctx.jobCost(item),/Estimated/);
 assert.equal(ctx.jobCost({...item,settings:{provider:'openai'}}),'');
 assert.equal(ctx.podJobQuote({usd:.3},3).estimatedUsd,.1);
});
test('stale replies, provider switches and errors cannot retain earlier APIPod pricing details',async()=>{
 const {ctx,$}=setup();
 let resolve;
 ctx.quote=new Promise(done=>{resolve=done});
 const old=ctx.estimate();
 ctx.quote={usd:1,preDeduct:true,summary:'New amount',detail:'Latest'};
 await ctx.estimate();
 resolve(quote);await old;
 assert.equal($('priceSummary').textContent,'New amount');
 ctx.post=async()=>{throw Error('Bad clip length')};
 await ctx.estimate();
 assert.equal(ctx.price,null);assert.equal($('priceSummary').hidden,true);
 assert.equal($('priceSummary').textContent,'');assert.equal($('estimateLabel').textContent,'Estimated cost');
 assert.equal($('cost').title,'Bad clip length');
 ctx.provider={id:'openai'};ctx.post=async()=>({usd:.4,detail:'OpenAI'});
 await ctx.estimate();assert.equal($('estimateLabel').textContent,'Output estimate');
 assert.equal($('priceSummary').hidden,true);
});
test('changing the reference length invalidates an earlier estimate before review and after confirmation opens',async()=>{
 const {ctx,$,review,calls,dialogs,notices}=setup();
 await ctx.estimate();ctx.refs[0].seconds=10.001;
 await review();assert.equal(dialogs.length,0);assert.match(notices[0],/Settings changed/);
 assert.deepEqual(calls.map(x=>x.route),['quote','quote']);
 assert.equal(calls.at(-1).data.refs[0].seconds,10.001);
 await ctx.estimate();await review();ctx.refs[0].seconds=9;
 await $('pay').onclick();assert.equal(calls.some(x=>x.route==='generate'),false)
});
test('all providers quote without draft text and recheck billing inputs before review',async()=>{
 for(const provider of ['gengen','wanapi','sogni','openai','custom-future']){
   const {ctx,calls,request,review,dialogs,notices}=setup();
   request.provider=ctx.provider.id=provider;
   request.prompt='@Image1 '.repeat(300);
   request.options.negativePrompt='Example @Image1';
   if(provider==='sogni')Object.assign(ctx,{showSparkCost(){},needsSogniConsent:()=>false});
   if(provider==='custom-future'){
     ctx.provider.custom={baseUrl:'https://example.org'};
     ctx.quote={unknown:true,usd:null,detail:'No rate'};
   }
   await ctx.estimate();
   assert.equal(calls[0].data.prompt,'');
   assert.equal(calls[0].data.options.negativePrompt,undefined);
   assert.equal(calls[0].data.refs[0].url,undefined);
   request.prompt='@image_1 revised';
   if(provider==='wanapi')request.lowModeration=true;
   else if(provider==='sogni')ctx.refs[0].width=2048;
   else request.resolution='720P';
   await review();
   assert.equal(dialogs.length,0);
   assert.match(notices[0],/Settings changed/);
   assert.deepEqual(calls.map(c=>c.route),['quote','quote']);
   await ctx.estimate();
   request.prompt='Another edit';
   await review();
   assert.equal(calls.at(-1).route,'validate');
   assert.equal(calls.at(-1).data.prompt,'Another edit');
   assert.equal(dialogs[0].title,'Review generation')
 }
});
test('a declined price recheck invalidates the displayed quote without retrying a paid request',async()=>{
 const {ctx,$,review,saved}=setup();
 await ctx.estimate();await review();
 let sent=0;
 ctx.mediaHistory.remove=async()=>{};
 ctx.post=async route=>{assert.equal(route,'generate');sent++;throw Error('Price changed or unavailable.')};
 await $('pay').onclick();
 assert.equal(sent,1);assert.equal(saved.length,0);assert.equal(ctx.price,null);
 assert.equal($('priceSummary').hidden,true);assert.equal($('price').textContent,'Refresh estimate')
});
test('a lost submission receipt preserves the draft and stops the batch without retrying',async()=>{
 const {ctx,$,review,saved}=setup();
 await ctx.estimate();await review();
 let attempts=0;
 ctx.post=async route=>{assert.equal(route,'generate');attempts++;throw Error('Request timed out')};
 await $('pay').onclick();
 assert.equal(attempts,1);assert.equal(saved.length,1);
 assert.equal(saved[0].state,'failed');assert.equal(saved[0].snapshotKey,'example');
 assert.equal(ctx.canCheckResult(saved[0]),false);
 assert.equal(ctx.failureTitle(saved[0]),'No task ID returned')
});
