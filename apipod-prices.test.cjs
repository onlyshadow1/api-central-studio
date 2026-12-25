'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {quote,mediaRequest}=require('./apipod-prices.cjs');
const catalog=require('./apipod-catalog.json');
const get=id=>catalog.find(m=>m.id===id);
const wan=get('wan3.0-spicy-r2v');
function reply(t,price,is_pre_deduct=false,breakdown){
 return t.mock.method(global,'fetch',async()=>Response.json({code:200,data:{currency:'USD',price,is_pre_deduct,breakdown}}));
}
test('APIPod Wan Spicy bills output and video references and sends no prompt or files for pricing',async t=>{
 const fetch=reply(t,4.799999999999999,false,{
   duration_trace:{formula_kind:'split_linear_dimension',output_seconds:15,reference_video_seconds:5,billed_seconds:20},
   linear_items:['duration','input_video_duration'].map(dimension=>({dimension,unit:'seconds',unit_price:.06})),discrete_multiplier:4
 });
 const refs=[{kind:'image'},{kind:'video',seconds:3.5,url:'https://example.com/private'},{kind:'video',seconds:1.5},{kind:'audio',seconds:9}];
 const q=await quote({outputs:2,refs},wan,{duration:15,resolution:'1080P',prompt:'private',video_urls:['https://example.com/private']},'example');
 assert.equal(q.usd,9.6);assert.equal(q.perRequestUsd,4.8);assert.equal(q.rate,.24);
 assert.match(q.detail,/5s in \+ 15s out · 20s billable/);
 const [url,options]=fetch.mock.calls[0].arguments;
 assert.equal(url,'https://api.apipod.ai/v1/pricing/estimate');
 assert.equal(options.headers.Authorization,'Bearer example');assert.equal(options.redirect,'error');
 assert.deepEqual(JSON.parse(options.body),{model_id:wan.id,dimensions:{resolution:'1080P',duration:'15',image_count:'1'},has_video_material:true,reference_video_seconds:5});
});
test('APIPod refuses invalid quantities, missing reference lengths and unusable prices',async t=>{
 const fetch=reply(t,0);
 await assert.rejects(quote({outputs:8},wan,{duration:6}),/outputs/);
 await assert.rejects(quote({refs:[{kind:'video'}]},wan,{duration:6}),/length/);
 assert.equal(fetch.mock.callCount(),0);
 await assert.rejects(quote({},wan,{duration:6}),/could not price/);
});
test('APIPod token based image reserves and chat estimates remain distinct',async t=>{
 const fetch=reply(t,.5,true);
 const image=await quote({outputs:3},get('gpt-image-2'));
 assert.equal(image.usd,1.5);assert.equal(image.preDeduct,true);assert.match(image.detail,/reserves/);
 const text=await quote({outputs:1},get('claude-haiku-4-5'),{messages:[],max_tokens:1000});
 assert.equal(text.usd,.005001);assert.match(text.detail,/tokens/);assert.equal(fetch.mock.callCount(),1);
});
test('APIPod accounts for different video time rules and image counts',()=>{
 const refs=[{kind:'video',seconds:3},{kind:'image'}];
 const dims=(id,body)=>mediaRequest({refs},get(id),body).request.dimensions;
 assert.equal(dims('seedance-2.5-r2v',{duration:15}).duration,'15');
 assert.equal(dims('kling-4.0-r2v',{duration:10}).duration,'10');
 assert.equal(dims('kling-2.6-motion-control',{}).duration,undefined);
 assert.equal(mediaRequest({refs},get('kling-2.6-motion-control')).request.reference_video_seconds,3);
 assert.deepEqual(dims('qwen-image-3.0-pro',{n:2}),{n:'2',request_count:'2',image_count:'1'});
});
const prime={kind:'video',id:'wan3.0-prime-pro-spicy-r2v'};
const clip=seconds=>({refs:[{kind:'video',seconds},...Array.from({length:8},()=>({kind:'image'}))]});
for(const [seconds,output,cost] of [[10,10,2.42],[10.518005,10,2.508],[9.26,9,2.266]]){
 test('APIPod WAN Prime Pro 2K charges separate rates for '+seconds+'s in and '+output+'s out',async t=>{
   const paidInput=Math.ceil(seconds);
   const fetch=reply(t,cost,false,{
     duration_trace:{formula_kind:'split_linear_dimension',output_seconds:output,reference_video_seconds:paidInput,billed_seconds:paidInput+output},
     linear_items:[{dimension:'duration',quantity:output,unit:'seconds',unit_price:.14},
       {dimension:'input_video_duration',quantity:paidInput,unit:'seconds',unit_price:.08}],discrete_multiplier:1.1
   });
   const q=await quote(clip(seconds),prime,{duration:output,resolution:'2K',generate_audio:true});
   const sent=JSON.parse(fetch.mock.calls[0].arguments[1].body);
   assert.equal(sent.reference_video_seconds,seconds);
   assert.deepEqual(sent.dimensions,{resolution:'2K',generate_audio:'true',duration:String(output),image_count:'8'});
   assert.equal(q.usd,cost);assert.equal(q.rate,undefined);
   assert.ok(q.detail.includes('Input '+paidInput+'s × $0.088/s'));
   assert.ok(q.detail.includes('Output '+output+'s × $0.154/s'));
   if(paidInput!==seconds)assert.ok(q.detail.includes('counts '+paidInput+'s'));
 });
}
test('APIPod sends no input duration for a video using pictures alone',async t=>{
 const fetch=reply(t,1.54,false,{duration_trace:{formula_kind:'output_only',output_seconds:10,billed_seconds:10}});
 const q=await quote({refs:[{kind:'image'}]},prime,{duration:10,resolution:'2K'});
 const sent=JSON.parse(fetch.mock.calls[0].arguments[1].body);
 assert.equal(sent.has_video_material,false);assert.ok(!('reference_video_seconds' in sent));
 assert.equal(q.summary,'10s out · 10s billable');
});
test('APIPod displays the provider floor without inflating the requested output',async t=>{
 const fetch=reply(t,5.527788,false,{duration_trace:{formula_kind:'seedance_accumulate_floor',output_seconds:10,reference_video_seconds:3,billed_seconds:17,floor_seconds:17}});
 const q=await quote(clip(3),get('seedance-2.5-r2v'),{duration:10,resolution:'1080p'});
 const sent=JSON.parse(fetch.mock.calls[0].arguments[1].body);
 assert.equal(sent.dimensions.duration,'10');assert.equal(sent.dimensions.video_count,'1');
 assert.match(q.summary,/17s billable/);assert.match(q.detail,/17s billing minimum/);
});
test('APIPod warns about silent substitutions for selected durations',async t=>{
 const fetch=reply(t,1.44,false,{duration_trace:{output_seconds:5,billed_seconds:6}});
 await assert.rejects(quote(clip(9.26),wan,{duration:9}),/different durations/);
 fetch.mock.mockImplementation(async()=>Response.json({code:200,data:{currency:'USD',price:2.64,breakdown:{
   duration_trace:{output_seconds:10,billed_seconds:11,assumed_min_reference_floor:true}}}}));
 await assert.rejects(quote(clip(10),wan,{duration:10}),/different durations/);
 await assert.rejects(quote(clip(10),wan,{duration:9.26}),/valid duration/);
});
test('APIPod Smart uses the actual precharge duration for a hold',async t=>{
 const fetch=reply(t,5.588,false,{duration_trace:{formula_kind:'split_linear_dimension',output_seconds:30,reference_video_seconds:11,billed_seconds:41,smart_duration_precharge:true}});
 const q=await quote(clip(10.518005),prime,{duration:-1,resolution:'2K'});
 assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).dimensions.duration,'-1');
 assert.equal(q.preDeduct,true);assert.match(q.summary,/41s reserved/);assert.match(q.detail,/actual usage/);
});
test('APIPod image pricing counts n and references per request, then multiplies by outputs once',async t=>{
 const fetch=reply(t,.159,false,{discrete_multiplier:1.875,addon_items:[{dimension:'image_count',quantity:3,subtotal:.009}]});
 const q=await quote({outputs:2,refs:Array(3).fill({kind:'image'})},get('qwen-image-3.0-pro'),{resolution:'2K',n:2});
 assert.equal(q.usd,.318);assert.equal(q.perRequestUsd,.159);
 assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body).dimensions,{n:'2',request_count:'2',image_count:'3',resolution:'2K'});
 assert.match(q.summary,/2 images per request · 3 references · 2 requests/);
 assert.match(q.detail,/Includes \$0\.009 per request for 3 image references/);
 assert.deepEqual(mediaRequest({resolution:'1K',duration:5},get('nano-banana-pro'),{quality:'2K'}).request.dimensions,{quality:'2K'});
});
test('APIPod flags conflicting 2K Seedream layer pricing without overwriting the quote',async t=>{
 reply(t,.2);
 const q=await quote({outputs:2},get('seedream-5.5-layer'),{resolution:'2K',max_images:10});
 assert.equal(q.usd,.4);assert.match(q.summary,/2K list estimate \$0\.70 differs/);
});
test('APIPod does not invent a per-second rate when a video includes image surcharges',async t=>{
 reply(t,.504,false,{duration_trace:{formula_kind:'split_linear_dimension',reference_video_seconds:10,output_seconds:10,billed_seconds:20},
   discrete_multiplier:1.5,linear_items:[{unit:'seconds',unit_price:.015}],addon_items:[{dimension:'extra_reference_images',quantity:3,subtotal:.054}]});
 const q=await quote(clip(10),{id:'minimax-h3-lite-r2v',kind:'video'},{duration:10,resolution:'1080P'});
 assert.equal(q.rate,undefined);assert.match(q.detail,/\$0\.054 per request for 3 extra image references/);
});
test('APIPod pricing preview accepts every catalog entry without using the network',async t=>{
 reply(t,1);
 const api=require('./apipod.cjs');
 for(const model of api.models){
   const refs=model.modes[0].roles.map(r=>({kind:r.kind,seconds:4}));
   const preview=await api.quote({model:model.id,refs,prompt:model.promptMax?'test':'',duration:model.durations[0],resolution:model.resolutions[0],ratio:model.ratios[0]});
   assert.ok(preview.usd>0,model.id);
 }
});
test('Kling draft seconds are for estimation only and the private task ID stays out of pricing',async t=>{
 const api=require('./apipod.cjs'),model='kling-4.5-preview-draft';
 api.installMedia([{id:model,name:'Draft',kind:'video',schema:{properties:{draft_task_id:{type:'string'}}},pricing_config:{linear_dimensions:{duration:.22}}}]);
 const fetch=reply(t,2.2);
 const input={model,options:{pod_draft_task_id:'private'}};
 await assert.rejects(api.quote(input),/draft duration/);
 input.options.pod_estimateDraftSeconds=10;
 assert.equal((await api.quote(input)).usd,2.2);
 assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body).dimensions,{duration:'10'});
 assert.doesNotMatch(fetch.mock.calls[0].arguments[1].body,/private/);
 assert.deepEqual(api.build(input),{model,draft_task_id:'private'});
});
