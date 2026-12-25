'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {SogniClient}=require('@sogni-ai/sogni-client');
const t=require('./sogni-transport.cjs');
const key='sogni_dev_test-only-' +randomUUID(),model='seedream-5-5-uncensored',id=randomUUID().toUpperCase();
const jpeg=Buffer.from('ffd8ffe000104a4649460001','hex');
const body={modelId:model,type:'image',numberOfMedia:1,width:1536,height:1536,positivePrompt:'Image 1, in watercolor',disableNSFWFilter:true};
function api(ctx,handler){
  ctx.mock.method(global,'fetch',async(url,init)=>{
    assert.equal(init.headers.Authorization,'Bearer '+key);
    assert.equal(init.redirect,'error');assert.ok(!init.method||init.method==='GET');
    const u=new URL(url);assert.equal(u.origin,'https://api.sogni.ai');
    const data=handler(u.pathname,u.searchParams);
    return data instanceof Response?data:Response.json({status:'success',data})
  });
  ctx.after(()=>t.disconnect(key))
}
function sdk(ctx,projects){
  ctx.mock.method(SogniClient,'createInstance',async config=>{
    assert.equal(config.apiKey,key);return {projects,dispose(){}}
  });
  ctx.after(()=>t.disconnect(key))
}
function register(ctx,id,output='image'){
  const registry=require('./sogni-models.cjs').models;
  if(!registry.some(m=>m.id===id)){
    const entry={id,output};
    registry.push(entry);ctx.after(()=>registry.splice(registry.indexOf(entry),1))
  }
  return id
}
test('Developer and original credentials only. Secrets stay out of responses',async ctx=>{
  t.validateKey(key);t.validateKey(randomUUID());
  assert.throws(()=>t.validateKey('sogni_wkr_test-only'));assert.throws(()=>t.validateKey(''));
  api(ctx,()=>Response.json({message:'Invalid '+key},{status:403}));
  await assert.rejects(t.balance(key),err=>!err.message.includes(key)&&err.message.includes('[private]'))
});
test('Spark balance distinguishes net from Premium credit and checks consent',async ctx=>{
  api(ctx,path=>path==='/v4/account/balance'?{spark:{net:'20.5',settled:'3',premiumCredit:'4'}}:{accepted:true});
  const b=await t.balance(key);
  assert.equal(b.keyType,'developer');
  assert.equal(b.totalSpark,20.5);assert.equal(b.spark,4);assert.equal(b.freeSpark,16.5);assert.equal(b.consentAccepted,true);
});
test('settled regular Spark cannot fund a Premium project',async ctx=>{
  api(ctx,path=>path==='/v4/account/balance'?{spark:{net:'529.6',settled:'525',premiumCredit:'4.6'}}:{accepted:true});
  const b=await t.balance(key);
  assert.equal(b.spark,4.6);assert.equal(b.freeSpark,525);assert.equal(b.availableUsd,0.023);
});
test('A newly catalogued image model can quote and use staged starting images without Seedream consent',async ctx=>{
  const modelId=register(ctx,'fixture-coreml'),startingImage=await t.upload(key,jpeg,'start.jpg','image/jpeg');
  const options={...body,modelId,network:'relaxed',startingImage,startingImageStrength:.45,steps:21,sampler:'euler',guidance:6};
  let reads=0;api(ctx,()=>{reads++;return {accepted:false}});
  sdk(ctx,{waitForModels:async()=>[],estimateCost:async p=>{
    assert.equal(p.model,modelId);assert.equal(p.stepCount,21);assert.equal(p.network,'relaxed');
    assert.equal(p.startingImageStrength,.45);assert.equal(p.sampler,'euler');assert.equal(p.guidance,6);
    assert.equal(p.previewCount,0);assert.equal(p.contextImages,0);
    assert.equal(p.positivePrompt,undefined);assert.equal(p.startingImage,undefined);
    return {spark:1,usd:.005}
  },create:async p=>{
    assert.deepEqual(p.startingImage,jpeg);assert.equal(p.contextImages,undefined);assert.equal(p.network,'relaxed');
    return {id,finished:false,params:p}
  }});
  assert.equal((await t.estimateAPI(options,key)).spark,1);
  assert.equal((await t.generate(modelId,options,key)).id,id);
  await assert.rejects(t.poll(model,id,key),/Mismatched/);
  assert.equal(reads,0);assert.equal(options.startingImage,startingImage)
});
test('SDK quotes retain GPT and Ming pricing fields without disclosing layer instructions',async ctx=>{
  const modelId=register(ctx,'fixture-priced');
  sdk(ctx,{estimateCost:async p=>{
    assert.equal(p.gptImageQuality,'high');assert.equal(p.gptImageComplexity,'medium');
    assert.equal(p.mingLayers.layerCount,2);assert.deepEqual(p.mingLayers.layers[0].box,[4,5,30,40]);
    assert.ok(!JSON.stringify(p).includes('private text'));
    return {spark:10,usd:.05}
  }});
  await t.estimateAPI({...body,modelId,gptImageQuality:'high',gptImageComplexity:'medium',
    mingLayers:{bucket:'1k',mode:'boxes',layerCount:2,layers:[{box:[4,5,30,40],description:'private text'},{description:'private text'}]}},key)
});
test('Reject unknown and non-image models, explain restricted keys and preserve Seedream consent',async ctx=>{
  const pro=register(ctx,'seedream-5-0-pro-uncensored'),video=register(ctx,'fixture-video','video');
  api(ctx,()=>({accepted:false}));
  sdk(ctx,{estimateCost:async()=>{throw {payload:{errorCode:4205}}}});
  await assert.rejects(t.estimateAPI(body,key),/does not allow this model/);
  await assert.rejects(t.generate(pro,{...body,modelId:pro},key),/consent agreement/);
  for(const modelId of [video,'unknown-model']){
    await assert.rejects(t.estimateAPI({...body,modelId},key),/Unsupported/);
    await assert.rejects(t.generate(modelId,{...body,modelId},key),/Invalid/);
    assert.throws(()=>t.validateTask(modelId,id),/Invalid/)
  }
});
test('SDK quote uses only pricing dimensions, including number of references and layers',async ctx=>{
  sdk(ctx,{estimateCost:async o=>{
    assert.equal(o.model,model);assert.equal(o.contextImages,1);assert.equal(o.tokenType,'spark');
    assert.equal(o.seedreamLayerMaxImages,17);assert.ok(!JSON.stringify(o).includes('watercolor'));
    return {spark:'180.9',usd:'0.9045'}
  }});
  assert.deepEqual(await t.estimateAPI({...body,contextImages:['placeholder'],seedreamLayerDecomposition:true,seedreamLayerMaxImages:17},key),{spark:180.9,usd:.9045})
});
test('Unaccepted consent blocks the SDK before generation. Untrusted links and non-image files fail locally',async ctx=>{
  let accepted=false;api(ctx,()=>({accepted}));sdk(ctx,{});
  await assert.rejects(t.generate(model,body,key),/consent agreement/);
  accepted=true;
  await assert.rejects(t.generate(model,{...body,contextImages:['https://127.0.0.1/']},key),/public HTTPS/);
  await assert.rejects(t.upload(key,Buffer.alloc(16),'x.jpg','image/jpeg'),/PNG/);
  await assert.rejects(t.upload(key,jpeg,'x.mp4','video/mp4'),/images only/);
  assert.throws(()=>t.validateTask(model,'../../other'));
});
test('Local references are staged only in memory and the SDK receives image bytes in order',async ctx=>{
  let calls=0;api(ctx,()=>({accepted:true}));
  const image1=await t.upload(key,jpeg,'one.jpg','image/jpeg'),other=Buffer.concat([jpeg,Buffer.from('two')]);
  const image2=await t.upload(key,other,'two.jpg','image/jpeg');
  sdk(ctx,{waitForModels:async()=>[],create:async p=>{
    assert.deepEqual(p.contextImages,[other,jpeg]);assert.equal(p.disableNSFWFilter,true);assert.equal(p.modelId,model);
    calls++;return {id,finished:false}
  }});
  const args={...body,contextImages:[image2,image1]};
  assert.equal((await t.generate(model,args,key)).state,'running');assert.equal(calls,1);
  t.disconnect(key);await assert.rejects(t.generate(model,args,key),/expired/);
});
test('Project and layer URLs can be recovered with a stored project ID and no live session',async ctx=>{
  const imgID=randomUUID();
  api(ctx,(path,params)=>{
    if(path==='/v2/projects/'+id)return {project:{id,status:'completed',model:{id:model},completedWorkerJobs:[{status:'jobCompleted',imgID,
      result:{layers:[{zIndex:3,url:'https://example.org/3'},{zIndex:1,name:'Title',textRecognition:{text:'Hello'}}]}}]}};
    assert.equal(path,'/v1/image/downloadUrl');assert.equal(params.get('imageId'),imgID);
    return {downloadUrl:'https://example.org/'+(params.get('layerIndex')||'base')}
  });
  const job=await t.poll(model,id,key);
  assert.equal(job.state,'succeeded');assert.equal(job.url,job.urls[0]);
  assert.deepEqual(job.urls,['https://example.org/base','https://example.org/1','https://example.org/3']);
  assert.equal(job.layers[0].textRecognition.text,'Hello')
});
test('Pending, refused and mismatched projects are never submitted again',async ctx=>{
  let p={id,status:'queued'};api(ctx,()=>({project:p}));
  assert.equal((await t.poll(model,id,key)).state,'running');
  p={id,status:'failed',failure:{errorCode:4103}};
  assert.match((await t.poll(model,id,key)).error,/consent agreement/);
  p={id:randomUUID(),status:'completed'};
  await assert.rejects(t.poll(model,id,key),/Mismatched/)
});

