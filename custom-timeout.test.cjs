'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createMediaTasks}=require('./custom-media.cjs');
const {createOpenAI}=require('./openai.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function tasks(request){
  return createMediaTasks({id:'future-provider',base:'https://example.invalid',
    models:[{id:'image',output:'image'},{id:'clip',output:'video'}],
    results:{check:async()=>({})},request});
}
test('compatible image timeouts keep an ID, hide provider details, and do not resubmit',async()=>{
  for(const reply of [()=>({status:'timed_out'}),()=>{throw Object.assign(Error('private'),{status:504})},
    ()=>{throw Object.assign(Error('private'),{code:'ETIMEDOUT'})}]){
    let count=0;
    const api=tasks(async()=>{count++;return reply()});
    const {id}=await api.generateImage('image','/images/generations',{},'fixture');
    await tick();
    for(let n=0;n<2;n++){
      const failed=await api.poll('image',id,'fixture');
      assert.equal(failed.state,'failed');
      assert.match(failed.error,/timed out/);
      assert.doesNotMatch(failed.error,/private/);
    }
    assert.equal(count,1);
  }
});
test('custom video separates status read timeouts from terminal timeouts without a second POST',async()=>{
  const methods=[];
  const api=tasks(async(url,{method='GET'})=>{
    methods.push(method);
    if(methods.length===2)throw Error('timed out');
    return {id:'task',status:methods.length===1?'queued':'TIMEOUT'};
  });
  const {id}=await api.generateVideo('clip',{},'fixture');
  await assert.rejects(api.poll('clip',id,'fixture'),/timed out/);
  const failed=await api.poll('clip',id,'fixture');
  assert.equal(failed.state,'failed');
  assert.match(failed.error,/timed out/);
  assert.deepEqual(methods,['POST','GET','GET']);
  const direct=tasks(async()=>({id:'task',status:'timed-out'}));
  assert.match((await direct.generateVideo('clip',{},'fixture')).error,/timed out/);
});
test('OpenAI image timeouts report a local failure without leaking details or replaying edits',async t=>{
  const api=createOpenAI({}),model=api.models[0].id;
  let count=0;
  t.mock.method(globalThis,'fetch',async()=>{
    if(++count===1)throw new DOMException('private','TimeoutError');
    return Response.json({error:{message:'private'}},{status:504});
  });
  for(let n=1;n<=2;n++){
    const {id}=await api.generate(model,{params:{},images:[]},'sk-offlineFixtureOnly123');
    await tick();
    const failed=await api.poll(model,id);
    assert.equal(failed.state,'failed');
    assert.match(failed.error,/timed out/);
    assert.doesNotMatch(failed.error,/private/);
    await api.poll(model,id);
    assert.equal(count,n);
  }
});
