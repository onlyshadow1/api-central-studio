'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const g=require('./gengen.cjs'),media=require('./gengen-media.cjs'),sync=require('./gengen-sync.cjs'),{estimate}=require('./gengen-prices.cjs');
const rates=require('./gengen-rates.json'),extra=require('./gengen-models.json');
function sample(m,o){
 const roles=o.roles.filter(r=>r.min);
 if(!roles.length&&o.requireReference)roles.push(o.roles[0]);
 const resolution=(o.resolutions||m.resolutions)[0];
 return {model:m.id,mode:o.id,prompt:(o.promptMax??m.promptMax)?'A landscape':'',resolution,ratio:(o.ratios||m.ratios)[0],
   duration:(o.durationLimits?.[resolution]||o.durations||m.durations).find(n=>n>0),
   options:{presetId:'test'},refs:roles.map(s=>({kind:s.kind,role:s.id,url:'https://example.org/input',seconds:5}))}
}
test('GenGen only bundles active image and video models',()=>{
 assert.equal(new Set(g.models.map(m=>m.id)).size,48);
 assert.equal(g.models.filter(m=>m.output==='image').length,19);
 assert.equal(g.models.filter(m=>m.output==='video').length,29);
 assert.ok(!g.models.some(m=>m.id.includes('omni')&&m.id.includes('preview')))
});
for(const m of extra)test('GenGen '+m.id+' has buildable requests and quotes for each mode',()=>{
 for(const o of m.modes){
   const input=sample(m,o);
   const req=g.build(input);
   assert.equal(req.body.model,m.id);
   assert.ok(estimate(input,rates.find(r=>r.id===m.id),1,false).usd>0,o.id);
   assert.throws(()=>g.build({...input,mode:'invalid'}))
 }
});
test('GenGen Smart HappyWan edits reserve 45s of output and price input separately',()=>{
 for(const id of ['happywan','happywan-prime']){
   const item=rates.find(r=>r.id===id);
   const input={model:id,mode:'video_edit',resolution:'720p',duration:-1,refs:[{kind:'video',role:'referenceVideos',seconds:10}]};
   const rate=direction=>item.prices.find(r=>r.basis==='720P '+direction+' video').priceUsd;
   const result=estimate(input,item,2,false);
   assert.equal(result.usd,Number(((45*rate('output')+10*rate('input'))*2).toFixed(10)));
   assert.equal(result.smart,true);
   assert.match(result.detail,/reserves 45s/);
   assert.throws(()=>estimate({...input,refs:[]},item,1,false),/input video duration/);
   const fixed=estimate({...input,mode:'reference_to_video',duration:10},item,1,false);
   assert.equal(fixed.usd,Number(((rate('output')+rate('input'))*10).toFixed(10)));
   assert.doesNotMatch(fixed.detail,/reserves/);
 }
});
test('GenGen Seedance Smart edits estimate source-length output and charge every input once',()=>{
 for(const id of ['dreamina-seedance-2-5-260628','dreamina-seedance-2-5-flash-261115']){
   const item=rates.find(r=>r.id===id);
   const src={kind:'video',role:'sourceVideo',seconds:10};
   const aux={kind:'video',role:'referenceVideos',seconds:4};
   const input={model:id,mode:'video_modify',resolution:'720p',duration:-1,refs:[aux,src]};
   const rate=item.prices.find(r=>r.basis.toLowerCase()==='720p with video input').priceUsd;
   const result=estimate(input,item,1,false);
   assert.equal(result.usd,Number((rate*1280*720*24*(14+10)/1024/1e6).toFixed(10)));
   assert.equal(result.smart,false);
   assert.match(result.detail,/10s output matching the source and 14s total video input/);
   assert.equal(estimate({...input,refs:[src]},item,1,false).usd,Number((rate*1280*720*24*20/1024/1e6).toFixed(10)));
   assert.throws(()=>estimate({...input,refs:[aux]},item,1,false),/source video/);
 }
});
test('GenGen synchronous image receipts stay scoped to the model and credential',async()=>{
 const m=extra.find(m=>m.id==='gpt-image-2');
 const r=media.normalize(m,{outputs:{images:['https://example.org/out.jpg']}},'test');
 assert.equal(r.state,'succeeded');assert.deepEqual(await g.poll(m.id,r.id,'test'),r);
 await assert.rejects(g.poll(m.id,r.id,'wrong'));
 assert.throws(()=>g.validateTask(m.id,'../escape'))
});
test('GenGen public refresh accepts supported new modes without trusting a remote route',()=>{
 const caps={schemaVersion:1,endpoint:'/v1/contents/generations/tasks',models:[{id:'new-video',modes:[{id:'text_to_video',label:'Text to video',controls:[],mediaSlots:[]}]}]};
 const pricing={currency:'USD',models:[{id:'new-video',name:'New video',modality:'video'},{id:'text',name:'Text',modality:'text'}]};
 const next=sync.compile(pricing,caps);
 assert.equal(next.at(-1).id,'new-video');
 assert.ok(!next.some(m=>m.id==='text'));
 assert.throws(()=>sync.compile(pricing,{...caps,endpoint:'https://example.org'}));
 const copy=g.models.slice();try{sync.install(next);assert.equal(g.build({model:'new-video',mode:'text_to_video',prompt:'test'}).path,'/contents/generations/tasks')}finally{sync.install(copy)}
});
