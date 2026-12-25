'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const gen=require('./wan.cjs'),media=require('./gengen-media.cjs');
const wan=require('./wanapi-transport.cjs'),sogni=require('./sogni-transport.cjs');

function timedOut(job,id){
  assert.equal(job.id,id);
  assert.equal(job.state,'failed');
  assert.equal(job.url,'');
  assert.match(job.error,/timed out/i);
}

test('GenGen normalizers keep timed-out tasks separate from pending jobs and preview URLs',()=>{
  const model=require('./public/models.js')[0].id;
  const id='test:job',url='https://example.org/preview.png';
  for(const status of ['timeout','TIMED_OUT','timed-out']){
    const reply={id,status,outputs:{images:[url],videos:[url]}};
    timedOut(gen.normalize(model,reply),id);
    for(const output of ['image','video'])timedOut(media.normalize({id:'example',output},reply),id);
  }
  assert.equal(gen.normalize(model,{id,status:'pending'}).state,'running');
  assert.equal(media.normalize({id:'example',output:'video'},{id,status:'pending'}).state,'running');
});

test('WanAPI and Sogni distinguish a task timeout from a failed status read and reject mismatched IDs',async t=>{
  const id=randomUUID(),key='sogni_dev_test-only-'+randomUUID();
  let reply;
  t.mock.method(global,'fetch',async(url,init)=>{
    assert.equal(init.method||'GET','GET');
    if(!reply)throw new DOMException('deadline','TimeoutError');
    return Response.json(reply);
  });
  const wanPoll=()=>wan.poll('wan3.0-video',id,key);
  const sogniPoll=()=>sogni.poll('seedream-5-5-uncensored',id,key);
  await assert.rejects(wanPoll,/Could not reach/);
  await assert.rejects(sogniPoll,/deadline/);
  reply={task_info:{id,status:'TIMED-OUT',error:{message:key}}};
  const w=await wanPoll();
  timedOut(w,id);
  assert.ok(!w.error.includes(key));
  reply.task_info.id=randomUUID();
  await assert.rejects(wanPoll,/different task/);
  reply={data:{project:{id,status:'timed_out',failure:key}}};
  const s=await sogniPoll();
  timedOut(s,id);
  assert.ok(!s.error.includes(key));
  reply.data.project.id=randomUUID();
  await assert.rejects(sogniPoll,/Mismatched/);
});
