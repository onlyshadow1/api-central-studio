'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setImmediate:flush}=require('node:timers/promises');
const {createStudioEvents}=require('./studio-events.cjs');
const {taskResult}=require('./task-timeout.cjs');

function setup(t){
  t.mock.timers.enable({apis:['setInterval','Date']});
  const calls=[],pushes=[];
  const fx={calls,pushes,enabled:true,current:true};
  const monitor=createStudioEvents({
    enabled:()=>fx.enabled,
    notify:(...args)=>{pushes.push(args);return fx.deliver?.()}
  });
  t.after(monitor.close);
  const fake={provider:'example',model:'video',current:()=>fx.current,
    poll:id=>{calls.push(id);return fx.poll?fx.poll(id):{id,state:'running'}}};
  fx.submit=(task={id:'first',state:'running'},extras={})=>monitor.generated({...fake,task,...extras});
  fx.observe=(state,extras={})=>monitor.observed({...fake,id:'first',task:{id:'first',state},...extras});
  fx.status=(extras={})=>monitor.status({...fake,id:'first',...extras});
  fx.wait=async ms=>{t.mock.timers.tick(ms);await flush()};
  fx.close=monitor.close;
  return fx;
}

test('immediate terminal results send only the event type and push errors do not affect generations',async t=>{
  const fx=setup(t);
  fx.deliver=()=>{throw Error('push unavailable')};
  fx.submit({id:'done',state:'succeeded',url:'private result'});
  fx.deliver=async()=>{throw Error('unreachable')};
  fx.submit({id:'done',state:'failed'});
  fx.submit({id:'rejected',state:'failed',error:'private reason'});
  fx.submit({state:'failed'});
  await fx.wait(30000);
  assert.deepEqual(fx.pushes,[['generation-ready'],['generation-failed'],['generation-failed']]);
  assert.deepEqual(fx.calls,[]);
});

test('an active browser handles checks until suspended, then shares the in-flight background result on return',async t=>{
  const fx=setup(t);
  fx.submit();
  fx.submit();
  for(let i=0;i<6;i++){
    await fx.wait(6500);
    assert.equal((await fx.status()).state,'running');
  }
  assert.equal(fx.calls.length,6);
  const {promise,resolve}=Promise.withResolvers();
  fx.poll=()=>promise;
  await fx.wait(16000);
  const resumed=fx.status();
  await fx.wait(30000);
  assert.equal(fx.calls.length,7);
  const done={id:'first',state:'succeeded',url:'result'};
  resolve(done);
  assert.equal(await resumed,done);
  fx.observe('succeeded');
  await fx.wait(60000);
  assert.deepEqual(fx.pushes,[['generation-ready']]);
  assert.deepEqual(fx.calls,Array(7).fill('first'));
});

test('only submitted tasks in the correct model and provider trigger notifications',async t=>{
  const fx=setup(t);
  fx.submit();
  fx.observe('succeeded',{model:'other'});
  fx.observe('failed',{provider:'other'});
  fx.observe('succeeded',{task:{id:'different',state:'succeeded'}});
  fx.poll=id=>({id,state:'succeeded'});
  assert.equal((await fx.status({id:'historical'})).state,'succeeded');
  assert.deepEqual(fx.pushes,[]);
  fx.observe('failed');
  fx.observe('succeeded');
  await fx.wait(60000);
  assert.deepEqual(fx.pushes,[['generation-failed']]);
  assert.deepEqual(fx.calls,['historical']);
});

test('status transport failures back off while an authoritative task timeout sends a failure',async t=>{
  const fx=setup(t);
  fx.poll=()=>{throw Error('temporary error')};
  fx.submit();
  await fx.wait(15000);
  await fx.wait(29000);
  assert.equal(fx.calls.length,1);
  assert.deepEqual(fx.pushes,[]);
  fx.poll=id=>taskResult({id,state:'timed_out'},id);
  await fx.wait(1000);
  assert.equal(fx.calls.length,2);
  assert.deepEqual(fx.pushes,[['generation-failed']]);
});

test('no subscribers means no extra work and no replay of past statuses',async t=>{
  const fx=setup(t);
  fx.enabled=false;
  fx.submit();
  fx.submit({id:'unwatched',state:'succeeded'});
  fx.enabled=true;
  await fx.wait(30000);
  fx.observe('failed');
  assert.deepEqual(fx.calls,[]);
  assert.deepEqual(fx.pushes,[]);
});

test('credential changes, unsubscribe, and shutdown discard in-flight and pending notifications',async t=>{
  const fx=setup(t);
  for(const stop of [()=>{fx.current=false},()=>{fx.enabled=false},()=>fx.close()]){
    fx.current=fx.enabled=true;
    const {promise,resolve}=Promise.withResolvers();
    fx.poll=()=>promise;
    fx.submit();
    await fx.wait(15000);
    stop();
    fx.poll=id=>({id,state:'succeeded',url:'fresh'});
    const resumed=fx.status();
    resolve({id:'first',state:'succeeded',url:'old'});
    assert.equal((await resumed).url,'fresh');
    await fx.wait(30000);
    assert.deepEqual(fx.pushes,[]);
  }
});

test('bounded polling gives large batches fair access and retires overdue jobs silently',async t=>{
  const fx=setup(t);
  for(let i=0;i<150;i++)fx.submit({id:'job'+i,state:'running'});
  await fx.wait(15000);
  assert.equal(fx.calls.length,4);
  for(let i=1;i<32;i++)await fx.wait(1000);
  assert.equal(new Set(fx.calls).size,128);
  await fx.wait(2*60*60*1000);
  assert.equal(fx.calls.length,128);
  assert.deepEqual(fx.pushes,[]);
});
