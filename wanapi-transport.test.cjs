'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const api=require('./wanapi-transport.cjs');
const key='example-credential',model='w3.0-video-prime-pro';
function offline(t,...fixtures){
  const calls=[];
  t.mock.method(global,'fetch',async(url,options)=>{
    calls.push({url,...options});
    const next=fixtures.shift();
    if(!next)throw Error('Simulated disconnect');
    return Response.json(next.body??next,{status:next.http??200});
  });
  return calls;
}
test('read-only USD balance honors per-key caps including a zero cap',async t=>{
  const sample={object:'balance',currency:'USD',balance:12.5};
  const calls=offline(t,...[null,0,5,50].map(key_remaining=>({...sample,key_remaining})),{...sample,key_remaining:'unavailable'});
  for(const keyRemainingUsd of [null,0,5,50]){
    assert.deepEqual(await api.balance(key),{usd:12.5,keyRemainingUsd,availableUsd:Math.min(12.5,keyRemainingUsd??Infinity)});
  }
  await assert.rejects(api.balance(key),/valid USD/);
  for(const call of calls){
    assert.equal(call.url,'https://api.wanapi.app/v1/balance');
    assert.equal(call.method,'GET');assert.equal(call.body,undefined);
    assert.equal(call.headers.Authorization,'Bearer '+key);assert.equal(call.redirect,'error');
  }
});
test('four native models submit once each and poll their own URL for signed video results',async t=>{
  const models=['wan3.0-video','wan3.0-video-prime','w3.0-video-pro','w3.0-video-prime-pro'];
  const url='https://example.invalid/file.mp4?token=signature&expires=123';
  const id='task_EXAMPLE',body={prompt:'Clouds',nsfw_checker:false};
  const calls=offline(t,...models.flatMap(()=>['pending','processing','completed'].map(status=>({task_info:{id,status},videos:[url]}))));
  for(const m of models){
    const endpoint='https://api.wanapi.app/wan/v1/'+m+'/generation';
    assert.equal((await api.generate(m,body,key)).state,'running');
    const submit=calls.shift();assert.equal(submit.url,endpoint);assert.equal(submit.method,'POST');
    assert.deepEqual(JSON.parse(submit.body),body);
    assert.equal((await api.poll(m,id,key)).state,'running');
    assert.deepEqual(await api.poll(m,id,key),{id,state:'succeeded',url,error:''});
    for(const call of calls.splice(0)){assert.equal(call.url,endpoint+'/'+id);assert.equal(call.method,'GET')}
  }
});
test('invalid requests and local uploads never leave the app',async t=>{
  const calls=offline(t);
  await assert.rejects(api.upload(key,Buffer.from('local'),'reference.png','image/png'),/Add URL/);
  await assert.rejects(api.balance('gengen_live_example'),/WanAPI key/);
  await assert.rejects(api.poll(model,'../other',key),/task ID/);
  await assert.rejects(api.generate('unknown',{},key),/Unknown/);
  await assert.rejects(api.generate(model,{model},key),/Invalid/);
  assert.equal(calls.length,0);
});
test('failed tasks, mismatched receipts, invalid media and network errors fail safely without retries',async t=>{
  const id='task_demo';
  const calls=offline(t,{task_info:{id,status:'failed'},error:{message:'Rejected '+key}},
    {task_info:{id:'task_other',status:'processing'}},{task_info:{id,status:'completed'},videos:['javascript:void(0)']},
    {http:401,body:{error:{message:'Unknown '+key}}});
  const task=await api.poll(model,id,key);
  assert.equal(task.state,'failed');assert.equal(task.error,'Rejected [private]');
  await assert.rejects(api.poll(model,id,key),/different task/);
  assert.equal((await api.poll(model,id,key)).state,'failed');
  await assert.rejects(api.balance(key),/Unknown \[private\]/);
  await assert.rejects(api.generate(model,{prompt:'test'},key),/status unknown/);
  assert.equal(calls.length,5);
});
