'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const api=require('./apipod-transport.cjs');
const key='sk-unit-test-only';
const video={id:'wan3.0-spicy-r2v',kind:'video'};
const image={id:'seedream-5.5-layer',kind:'image'};
const host='https://api.apipod.ai/v1';
function mock(t,...responses){
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push({url,...options});
    if(!responses.length)throw Error('Unexpected fetch');
    const next=responses.shift();
    if(next instanceof Error)throw next;
    return next instanceof Response?next:Response.json({code:200,message:'success',data:next});
  });
  return calls;
}
test('balance and uploads use the APIPod account API and multipart file',async t=>{
  const calls=mock(t,{balance_usd:0},{url:'https://cdn.example.com/clip.mp4'});
  assert.deepEqual(await api.balance(key),{usd:0,availableUsd:0,keyRemainingUsd:null});
  const uploaded=await api.upload(key,Buffer.from('fixture'),'C:\\private\\clip.mp4','video/mp4');
  assert.equal(uploaded,'https://cdn.example.com/clip.mp4');
  assert.equal(calls[0].url,host+'/account/balance');
  assert.equal(calls[0].method,'GET');
  assert.equal(calls[1].url,host+'/uploads');
  assert.equal(calls[1].body.get('file').name,'clip.mp4');
  assert.equal(calls[1].body.get('file').type,'video/mp4');
  assert.equal(await calls[1].body.get('file').text(),'fixture');
  for(const call of calls){
    assert.equal(call.headers.Authorization,'Bearer '+key);
    assert.equal(call.redirect,'error');
  }
});
test('rejects invalid balances, insecure links and incorrect credentials',async t=>{
  const calls=mock(t,{balance_usd:null},{url:'javascript:alert(1)'});
  await assert.rejects(api.balance('Bearer '+key),/APIPod API key/);
  await assert.rejects(api.balance(key),/USD balance/);
  await assert.rejects(api.upload(key,Buffer.from('fixture'),'a.png','image/png'),/secure upload/);
  assert.equal(calls.length,2);
});
test('billing only uses a valid final cost from a completed APIPod task',async t=>{
  const id='vid_task_123',result=['https://example.org/done.mp4'];
  mock(t,{task_id:id,status:'processing',usage:{cost:8}},
    ...[-1,null,0].map(cost=>({task_id:id,status:'completed',result,usage:{cost}})));
  for(const expected of [undefined,undefined,undefined,0])assert.equal((await api.poll(video,id,key)).costUsd,expected);
});
test('video request preserves tags, uses idempotency and polls until done',async t=>{
  const id='vid_task_123';
  const url='https://example.org/video.mp4?token=abc';
  const calls=mock(t,{task_id:id},{task_id:id,status:'processing',progress:41},
    {task_id:id,status:'completed',result:[url],usage:{cost:2.4}});
  const payload={prompt:'@Video1 and @Image1',duration:15,watermark:false};
  assert.equal((await api.generate(video,payload,key)).state,'running');
  assert.equal(calls[0].url,host+'/videos/generations');
  assert.ok(calls[0].headers['Idempotency-Key']);
  assert.deepEqual(JSON.parse(calls[0].body),{model:video.id,...payload});
  assert.equal((await api.poll(video,id,key)).progress,41);
  assert.equal(calls[1].url,host+'/videos/status/'+id);
  assert.equal(calls[1].method,'GET');
  assert.deepEqual(await api.poll(video,id,key),{id,state:'succeeded',url,urls:[url],error:'',costUsd:2.4});
});
test('image result keeps all HTTPS layers, handles errors and cancellation',async t=>{
  const id='img_task_123',urls=['https://cdn.example/a','https://cdn.example/b'];
  const calls=mock(t,{task_id:id,status:'completed',result:[{url:urls[0]},'javascript:alert(1)',urls[1]]},
    {task_id:id,status:'failed',error_message:'Rejected '+key},{task_id:id,status:'cancelled'},
    {task_id:id,status:'completed',result:[]},{task_id:'wrong',status:'completed',result:urls});
  const result=await api.poll(image,id,key);
  assert.equal(calls[0].url,host+'/images/status/'+id);
  assert.deepEqual(result.urls,urls);
  assert.equal(result.url,urls[0]);
  assert.equal((await api.poll(image,id,key)).error,'Rejected [private]');
  assert.equal((await api.poll(image,id,key)).state,'failed');
  assert.equal((await api.poll(image,id,key)).state,'failed');
  await assert.rejects(api.poll(image,id,key),/different task/);
});
test('a remote Sunburst timeout preserves the terminal error and does not resubmit or mislabel echoed data',async t=>{
  const model={id:'gpt-image-2.6-sunburst-saver',kind:'image'},task_id='img_timeout';
  const error_message='The upstream execution timed out, please submit the request again.';
  const calls=mock(t,
    {task_id,status:'failed',error_message,result:[{url:'https://cdn.example/preview.png'}],usage:{cost:.5}},
    {task_id,status:'timed_out',error:{message:error_message}},
    {task_id,status:'TIMEOUT',message:' '},
    {task_id,status:'timed_out',error_code:'504'},
    {task_id,status:'completed',result:[],error_message:error_message+' '+key});
  const fallback='APIPod reported that the task timed out.';
  for(const expected of [error_message,error_message,fallback,fallback+' 504',error_message+' [private]']){
    const job=await api.poll(model,task_id,key);
    assert.equal(job.state,'failed');
    assert.equal(job.error,expected);
    assert.equal(job.costUsd,undefined);
    assert.deepEqual(job.urls,[]);
  }
  assert.equal(calls.length,5);
  assert.ok(calls.every(call=>call.method==='GET'&&call.url===host+'/images/status/'+task_id));
});
test('a local timeout leaves task status unknown and a later read can recover a completed single image',async t=>{
  const task_id='img_read_timeout',status='completed',url='https://cdn.example/done.png';
  const calls=mock(t,new DOMException('read timeout','TimeoutError'),
    {task_id,status,result:{url},usage:{cost:.042}},
    {task_id,status,result:url},
    {task_id,status,result:{url:'https://user:password@example.org/input'}},
    {task_id,status,result:'javascript:alert(1)'});
  await assert.rejects(api.poll(image,task_id,key),/status check timed out.*may still be running/);
  assert.equal(calls.length,1);
  const recovered=await api.poll(image,task_id,key);
  assert.equal(recovered.state,'succeeded');
  assert.deepEqual(recovered.urls,[url]);
  assert.equal(recovered.costUsd,.042);
  assert.equal((await api.poll(image,task_id,key)).url,url);
  for(let i=0;i<2;i++)assert.equal((await api.poll(image,task_id,key)).state,'failed');
  assert.ok(calls.every(call=>call.method==='GET'&&call.url===host+'/images/status/'+task_id));
});
test('rejects path injection, conflicting model and unknown kind before submission',async t=>{
  const calls=mock(t);
  await assert.rejects(api.poll(video,'../account/status',key),/Invalid APIPod task/);
  await assert.rejects(api.generate(video,{model:'other'},key),/mismatch/);
  await assert.rejects(api.generate({...video,kind:'../'}, {},key),/Unsupported/);
  assert.equal(calls.length,0);
});
test('never retries uncertain submissions and redacts error echoes',async t=>{
  const calls=mock(t,new Error('timeout'),Response.json({error:{message:'Denied Bearer '+key}},{status:401}));
  await assert.rejects(api.generate(video,{},key),/before retrying/);
  assert.equal(calls.length,1);
  await assert.rejects(api.balance(key),error=>error.message.includes('[private]')&&!error.message.includes(key));
  assert.equal(calls.length,2);
});
test('synchronous chat returns text without polling',async t=>{
  const calls=mock(t,Response.json({id:'cmpl-1',choices:[{message:{content:'result'}}]}));
  const job=await api.generate({id:'gpt-5.4',kind:'llm'},{prompt:'hello'},key);
  assert.equal(job.state,'succeeded');
  assert.equal(job.text,'result');
  assert.equal(calls[0].url,'https://api-sync.apipod.ai/v1/chat/completions');
  assert.deepEqual(JSON.parse(calls[0].body),{model:'gpt-5.4',stream:false,messages:[{role:'user',content:'hello'}]});
});
test('Claude uses native messages and only returns text blocks',async t=>{
  const calls=mock(t,Response.json({id:'msg_1',content:[{type:'thinking',thinking:'hidden'},{type:'text',text:'hello'},{type:'text',text:'world'}]}));
  const job=await api.generate({id:'claude-sonnet-5-5',kind:'text'},{prompt:'hi',max_tokens:123},key);
  assert.equal(job.text,'hello\nworld');
  assert.equal(calls[0].url,'https://api-sync.apipod.ai/v1/messages');
  assert.equal(calls[0].headers['x-api-key'],key);
  assert.equal(calls[0].headers.Authorization,undefined);
  assert.equal(calls[0].headers['anthropic-version'],'2023-06-01');
  assert.equal(JSON.parse(calls[0].body).max_tokens,123);
});
test('Responses-only GPT models receive input and max_output_tokens',async t=>{
  const models=['gpt-6-astra','gpt-5.4-pro'];
  const calls=mock(t,...models.map(()=>Response.json({id:'resp_1',output:[{type:'reasoning'},{type:'message',content:[{type:'output_text',text:'answer'}]}]})));
  for(const id of models){
    const job=await api.generate({id,kind:'text'},{prompt:'hi',max_tokens:321},key);
    const request=calls.at(-1);
    assert.equal(job.text,'answer');
    assert.equal(request.url,'https://api-sync.apipod.ai/v1/responses');
    assert.deepEqual(JSON.parse(request.body),{model:id,input:[{role:'user',content:'hi'}],stream:false,max_output_tokens:321});
  }
});
test('GPT chat uses max_completion_tokens without changing the draft body',async t=>{
  const calls=mock(t,Response.json({id:'cmpl-1',choices:[{message:{content:'answer'}}]}));
  const body={prompt:'hi',max_tokens:222};
  await api.generate({id:'gpt-5.6-sol',kind:'text'},body,key);
  const sent=JSON.parse(calls[0].body);
  assert.equal(sent.max_completion_tokens,222);
  assert.equal(sent.max_tokens,undefined);
  assert.deepEqual(body,{prompt:'hi',max_tokens:222});
});
