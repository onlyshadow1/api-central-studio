'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const sync=require('./apipod-sync.cjs'),pod=require('./apipod.cjs');
const {mediaRequest}=require('./apipod-prices.cjs');
const sample=pod.mediaRow('happywan-prime-r2v');
const image=pod.mediaRow('gpt-image-2');
const row=m=>'| ['+m.name+']('+m.url+') | `'+m.id+'` | Example | '+m.price+' |';
const index=m=>['## LLMs (1 model)',row(pod.mediaRow('claude-haiku-4-5')),'## Video (1 model)',row(m),'## Image (1 model)',row(image)].join('\n');
function page(m){
 const doc={info:{'x-apipod-metadata':{modelId:m.id,modelType:m.kind}},components:{schemas:{Input:m.schema}},paths:{[m.endpoint]:{post:{}}}};
 const data=JSON.stringify({model_id:m.id,pricing_config:m.pricing_config,initialSchema:doc});
 return '<script>self.__next_f.push([1,'+JSON.stringify(data)+'])</script>'
}
test('APIPod sync reads media sections by heading, rejects incomplete lists and unsafe links',()=>{
 assert.deepEqual(sync.index(index(sample)).map(x=>x.id),[sample.id,image.id]);
 assert.throws(()=>sync.index(index(sample).replace('Video (1','Video (2')),/Incomplete/);
 assert.throws(()=>sync.index(index(sample).replace(sample.url,'https://example.org/models/a/b')),/Invalid/);
 assert.throws(()=>sync.parseModel(image,page(sample)),/Incompatible/)
});
test('APIPod discovers new model schemas without credentials or submissions and compiles them for generation',async t=>{
 const model={...sample,id:'new-test-r2v',url:'https://www.apipod.ai/models/test/new-test-r2v'};
 const requests=[];
 t.mock.method(global,'fetch',async(url,options)=>{
   assert.deepEqual(Object.keys(options).sort(),['redirect','signal']);assert.equal(options.redirect,'error');
   requests.push(url);return new Response(url===model.url?page(model):index(model))
 });
 const rows=await sync.discover(),models=pod.models;
 assert.deepEqual(requests,['https://www.apipod.ai/pricing.md',model.url]);
 sync.install(JSON.parse(JSON.stringify(rows)));
 assert.equal(pod.models,models);
 const added=pod.models.find(x=>x.id===model.id);
 assert.equal(added.output,'video');assert.equal(added.modes[0].roles.find(x=>x.kind==='image').max,50);
 assert.equal(pod.build({model:added.id,prompt:'A lake',duration:5}).model,added.id);
 assert.equal(pod.models[0].id,'wan3.0-spicy-r2v');
 await sync.discover();assert.equal(requests.length,3);
});
test('one broken listing cannot hide a new reference model, and failed updates keep the known schema',async t=>{
 const newRow=id=>({...sample,id,url:'https://www.apipod.ai/models/test/'+id});
 const broken=newRow('invalid-video'),valid=newRow('working-video-r2v'),changed={...sample,price:'changed'};
 const listing=index(changed).replace('Video (1 model)','Video (3 models)').replace(row(changed),[changed,broken,valid].map(row).join('\n'));
 const invalid={...broken,schema:{...broken.schema,properties:{...broken.schema.properties,badField:{type:'unknown'}}}};
 t.mock.method(global,'fetch',async url=>{
   if(url===changed.url)return new Response('missing',{status:404});
   return new Response(url===valid.url?page(valid):url===broken.url?page(invalid):listing)
 });
 const rows=await sync.discover();
 assert.equal(rows.skipped,2);
 assert.deepEqual(rows.map(m=>m.id),[sample.id,valid.id,image.id]);
 assert.equal(rows[0],sample);
 sync.install(rows);
 assert.equal(pod.mediaRow(broken.id),undefined);
 assert.equal(pod.mediaRow(valid.id).endpoint,'/v1/videos/generations')
});
test('Synced empty enums allow switches in APIPod estimates and generation while real choices stay enforced',async t=>{
 const model=structuredClone(pod.mediaRow('wan3.0-spicy-r2v'));
 model.id='wan3.0-test-r2v';model.url='https://www.apipod.ai/models/test/'+model.id;
 const props=model.schema.properties;
 for(const key of ['generate_audio','prompt_extend','watermark'])props[key].enum=[];
 props.quality={type:'string',title:'Quality',enum:['standard','high'],default:'standard'};
 sync.install([model]);
 const input={model:model.id,ratio:'9:16',resolution:'1080P',duration:9,outputs:1,prompt:'A lake',
   refs:[{kind:'image',role:'referenceImages',url:'https://example.org/lake.png'}]};
 const fetch=t.mock.method(global,'fetch',async()=>Response.json({code:200,data:{currency:'USD',price:1}}));
 for(const generateAudio of [true,false,undefined]){
   const settings={...input,options:{generateAudio,promptExtend:false,pod_watermark:false}};
   assert.equal((await pod.quote(settings)).usd,1);
   const {dimensions}=JSON.parse(fetch.mock.calls.at(-1).arguments[1].body);
   assert.equal(dimensions.generate_audio,String(generateAudio??true));
   const body=pod.build(settings);
   assert.equal(body.generate_audio,generateAudio??true);
   assert.equal(body.prompt_extend,false);
   assert.equal(body.watermark,false);
 }
 assert.throws(()=>pod.build({...input,options:{generateAudio:'false'}},true),/Invalid switch/);
 assert.throws(()=>pod.build({...input,options:{pod_quality:'invalid'}},true),/Choose a valid Quality/);
});
test('Invalid APIPod schema fails without corrupting the installed catalog',()=>{
 const before=pod.models.slice();
 assert.throws(()=>sync.install([sample,{...image,endpoint:'/v1/chat/completions'}]),/Invalid/);
 assert.deepEqual(pod.models,before)
});
test('HappyWan and H3 pricing dimensions include source length, acceleration and extra references',()=>{
 const refs=[{kind:'video',seconds:3},{kind:'video',seconds:4},...Array(7).fill({kind:'image'})];
 const dims=m=>{
   const request=mediaRequest({refs},m,{duration:10,fast_mode:m.id==='minimax-h3-lite'}).request;
   assert.equal(request.reference_video_seconds,7);
   return request.dimensions;
 };
 assert.deepEqual(dims(sample),{image_count:'7',duration:'10'});
 assert.deepEqual(dims(pod.mediaRow('minimax-h3-lite')),{image_count:'7',duration:'10',fast_mode:'true',extra_reference_images:'2'});
 assert.throws(()=>pod.build({model:'happywan-edit',refs:[]}),/Reference|Video/);
 assert.throws(()=>pod.build({model:'minimax-h3-lite',prompt:'Clouds',resolution:'2K',duration:22}),/15 seconds/);
});
