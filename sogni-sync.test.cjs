'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compile,discover}=require('./sogni-sync.cjs');
const snapshot=require('./sogni-catalog.json');
const model={id:'future-model',mediaType:'image',name:'Future model',tierId:'image-v1',
  parameters:{id:'image-v1',type:'image',steps:{default:8},maxContextImages:6},
  availableNetworks:['relaxed','fast'],tags:['new','standard']};
const catalog=(...models)=>({models,count:models.length});

test('public discovery sends no credentials, ignores non-images and preserves new models',async t=>{
  const fetchMock=t.mock.method(global,'fetch',async (url,options)=>{
    assert.equal(url,'https://api.sogni.ai/v1/model-catalog?mediaType=image&include=parameters');
    assert.deepEqual(Object.keys(options).sort(),['redirect','signal']);
    assert.equal(options.redirect,'error');
    return Response.json({data:catalog({mediaType:'video'},model,{mediaType:'audio'})});
  });
  const rows=await discover();
  assert.equal(fetchMock.mock.callCount(),1);
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].tier,model.parameters);
  assert.deepEqual(rows[0].tags,model.tags);
  assert.equal(rows[0].network,'fast');
  assert.equal(rows[0].maxRefs,6);
});

test('incomplete or malformed responses cannot replace the image catalog',async t=>{
  for(const data of [{},catalog(),catalog({mediaType:'audio'}),{count:2,models:[model]},
    catalog(model,model),catalog({...model,id:'__proto__'}),catalog({...model,name:'<script>'}),
    catalog({...model,tierId:'different'}),catalog({...model,parameters:{id:'image-v1',maxContextImages:-1}}),
    catalog({...model,parameters:{id:'image-v1',outputMedia:'video'}})]){
    assert.throws(()=>compile(data),/Sogni/);
  }
  t.mock.method(global,'fetch',async()=>new Response('',{status:503}));
  await assert.rejects(discover(),/503/);
  global.fetch.mock.mockImplementation(async()=>new Response(new Uint8Array(12*1024*1024+1)));
  await assert.rejects(discover(),/size/);
});

test('a temporary lack of workers does not remove desktop models',()=>{
  const [entry]=compile(catalog({...model,id:'coreml-example',availableNetworks:[],
    parameters:{id:'image-v1',steps:{default:20}}}));
  assert.equal(entry.network,'relaxed');
  assert.deepEqual(entry.availableNetworks,[]);
  assert.equal(entry.referenceKind,'startingImage');
  assert.equal(entry.minRefs,0);
});

test('bundled catalog round-trips and preserves model-specific image inputs',()=>{
  const rows=compile(catalog(...snapshot.map(m=>({...m,mediaType:'image',parameters:m.tier}))));
  assert.deepEqual(rows,snapshot);
  assert.ok(rows.length>=439);
  const byId=new Map(rows.map(m=>[m.id,m]));
  for(const [id,kind,min,max] of [
    ['seedream-5-5-uncensored','contextImages',0,10],
    ['gpt-image-2','contextImages',0,16],
    ['qwen_image_edit_2511_fp8','contextImages',1,3],
    ['birefnet_image_background_removal_fp16','startingImage',1,1]
  ]){
    const row=byId.get(id);
    assert.deepEqual([row.referenceKind,row.minRefs,row.maxRefs],[kind,min,max]);
  }
});
