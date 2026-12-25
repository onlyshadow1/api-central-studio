'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {create}=require('./public/clip-stage.js');
const {getLink}=require('./public/share.js');
function harness(){
  const ticket=randomUUID(),url='https://pin.it/Sample',id='1'.repeat(64);
  const pending={ticket,url,state:'pending'},done={...pending,state:'ready',id};
  const calls=[],replies=[],local=new Map();
  const storage=()=>({setItem:(key,value)=>local.set(key,value),getItem:key=>local.get(key)});
  const createClient=()=>create({getLink,storage,delay:async()=>{},post:async body=>{
    calls.push(body);
    const next=replies.shift();
    if(next instanceof Error)throw next;
    return {json:async()=>({job:next})};
  }});
  return {createClient,replies,calls,local,ticket,url,pending,done};
}
test('linked posts and saved files can be opened explicitly but never stand in for each other',async()=>{
  const {createClient,replies,done,pending}=harness(),app=createClient();
  const link={...pending,state:'linked',error:'restricted'};
  const uploaded={...done,ticket:randomUUID(),url:'',source:'file'};
  replies.push(link,link,link,uploaded);
  const received=await app.recent();
  assert.deepEqual(received,link);
  await assert.rejects(app.ready({job:received},new AbortController().signal,()=>{}),{code:'restricted'});
  app.seen(received.ticket);
  assert.equal(await app.recent(),null);
  assert.deepEqual(await app.recent(true),link);
  assert.deepEqual(await app.recent(),uploaded);
});
test('a share starts before the library loads and polling uses only the handoff ticket',async()=>{
  const {createClient,replies,calls,local,ticket,url,pending,done}=harness();
  const studio=createClient(),signal=new AbortController().signal;
  replies.push(pending,pending,done);
  const start=studio.begin(url);
  assert.deepEqual(calls,[{action:'stage',url}]);
  const ready=await studio.ready(start,signal,job=>assert.equal(job.ticket,ticket));
  assert.deepEqual(ready,done);
  assert.deepEqual(calls.slice(1),[{action:'staged',ticket},{action:'staged',ticket}]);
  assert.equal(local.size,0);
  studio.seen(ticket);
  assert.deepEqual([...local.values()],[ticket]);
});
test('a second window resumes a share from the PC once without replaying a download',async()=>{
  const {createClient,replies,calls,ticket,done}=harness();
  replies.push(done,done,null);
  const app=createClient();
  assert.deepEqual(await app.recent(),done);
  app.seen(ticket);
  assert.equal(await createClient().recent(),null);
  assert.equal(await app.recent(),null);
  assert.deepEqual(calls,Array(3).fill({action:'staged'}));
});
test('failure, cancellation, or a mismatched handoff does not retry or open a different clip',async()=>{
  const {createClient,replies,calls,url,pending,done}=harness();
  const app=createClient(),ctrl=new AbortController(),noop=()=>{};
  replies.push({...pending,state:'failed',error:'unavailable'},pending,{...done,ticket:randomUUID()},pending);
  await assert.rejects(app.ready(app.begin(url),ctrl.signal,noop),{code:'unavailable'});
  await assert.rejects(app.ready(app.begin(url),ctrl.signal,noop),{code:'expired'});
  ctrl.abort();
  await assert.rejects(app.ready(app.begin(url),ctrl.signal,noop),{name:'AbortError'});
  assert.deepEqual(calls.map(c=>c.action),['stage','stage','staged','stage']);
});
