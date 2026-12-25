'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {setTimeout:delay}=require('node:timers/promises');
const {createServer}=require('./server.cjs');
const {ResultArchive}=require('./results.cjs');
const {createCameraJobs}=require('./camera-jobs.cjs');

const png=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const mp4=Buffer.from('000000206674797069736f6d00000200','hex');
const webm=Buffer.from('1a45dfa30000000000000000','hex');
const sample={provider:'gengen',model:'clip',id:'same-task'};
const finished={filenames:['IMG_1234.MOV']};

// Exercise the local HTTP routes with in-memory media. No provider, external
// service, installed processor, user archive or account is needed.
async function fixture(t,processMedia=async()=>finished){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'api-central-camera-'));
  const results=new ResultArchive(path.join(directory,'results'));
  const calls=[];
  t.mock.method(global,'fetch',async()=>{throw Error('Unexpected network request')});
  const providers=['gengen','other','sogni'].map(id=>({
    id,name:id,models:[{id:'clip',output:'video'},{id:'photo',output:'image'},{id:'text',output:'text'}],
    validateKey(){},validateTask(){},balance(){return {}},
    poll(model,id){return {id,state:'succeeded',url:new Response(model==='clip'?mp4:png)}}
  }));
  let server;
  async function restart(){
    if(server)await new Promise(resolve=>server.close(resolve));
    server=createServer({directory,providers,cameraRoom:job=>{
      calls.push(job);
      return processMedia(job,calls.length);
    }});
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  }
  t.after(async()=>{
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    assert.equal(global.fetch.mock.callCount(),0);
    assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));
    assert.match(path.basename(directory),/^api-central-camera-[a-zA-Z0-9]+$/);
    await fs.rm(directory,{recursive:true,force:true,maxRetries:2});
  });
  await restart();
  function request(route,body,expected=200,headers={},method='POST'){
    return new Promise((resolve,reject)=>{
      const req=http.request({host:'127.0.0.1',port:server.address().port,path:route,method,
        headers:{Host:'127.0.0.1:43917',Origin:'http://127.0.0.1:43917','X-Studio':'1',
          'X-Provider':body?.provider||'gengen',...headers}},res=>{
        let raw='';res.on('data',chunk=>raw+=chunk);
        res.on('end',()=>resolve({status:res.statusCode,raw}));
      });
      req.on('error',reject);
      req.end(method==='POST'?JSON.stringify(body):undefined);
    }).then(({status,raw})=>{
      assert.equal(status,expected,route+' returned '+status+' '+raw);
      return raw?JSON.parse(raw):null;
    });
  }
  async function save(item=sample,bytes=item.model==='photo'?png:mp4){
    const {provider,model,id,index}=item;
    const scope=provider==='gengen'?model:[provider,model];
    const saved=await results.save(index?[scope,index]:scope,id,()=>new Response(bytes),bytes===png?'image':'video');
    return {...item,localUrl:saved.url};
  }
  const run=item=>request('/camera-run',{...item,approved:true});
  const status=item=>request('/camera-status',item);
  async function until(item,wanted){
    const end=Date.now()+5000;
    let data;
    do{
      data=await status(item);
      if(data.status===wanted)return data;
      await delay(10);
    }while(Date.now()<end);
    assert.fail('Expected '+wanted+', received '+JSON.stringify(data));
  }
  return {directory,calls,request,restart,save,run,status,until};
}

test('Archiving and checking a result never start Camera Room. Only an approved local POST may run it',async t=>{
  const {calls,request,run,until}=await fixture(t);
  await request('/connect',{key:'offline'});
  const {url}=await request('/archive',sample);
  const item={...sample,localUrl:url};
  assert.equal((await request('/archive-check',item)).url,url);
  await request('/disconnect',{});
  assert.deepEqual(await request('/camera-status',{...item,approved:true}),{status:'idle'});
  await request('/camera-run',item,404,{},'GET');
  await request('/camera-run',{...item,approved:true},403,{'X-Studio':'0'});
  await request('/camera-run',{...item,approved:true},403,{Origin:'https://other.invalid'});
  for(const approved of [undefined,false,1,'true',{}]){
    assert.match((await request('/camera-run',{...item,approved},400)).error,/approve/i);
  }
  assert.equal(calls.length,0);
  assert.deepEqual(await run(item),{status:'queued'});
  assert.deepEqual(await until(item,'done'),{status:'done',...finished});
  assert.equal(calls.length,1);
  assert.equal(calls[0].kind,'video');
  assert.equal(path.basename(calls[0].file),path.basename(url));
  assert.deepEqual(await fs.readFile(calls[0].file),mp4);
});

test('export alerts follow each actual attempt once, without exposing details or blocking retries',async t=>{
  const {directory,save}=await fixture(t);
  const results=new ResultArchive(path.join(directory,'results'));
  const item=await save(),events=[],gate=Promise.withResolvers();
  let attempts=0;
  const jobs=createCameraJobs({directory,results,
    cameraRoom:async()=>{
      if(++attempts===1){
        await gate.promise;
        throw Error('private export path');
      }
      return finished;
    },
    notify(...args){
      events.push(args);
      if(events.length===1)throw Error('notification could not be sent');
      return Promise.reject(Error('notifications offline'));
    }
  });
  const request=start=>jobs.request(item.model,{...item,approved:true},'video',start);
  async function settle(){
    for(let i=0;i<250;i++){
      const result=await request(false);
      if(['done','failed'].includes(result.status))return result;
      await delay(10);
    }
    assert.fail('Export attempt did not finish');
  }
  assert.equal((await request(false)).status,'idle');
  await assert.rejects(jobs.request(item.model,item,'video',true),/Approve/);
  try{
    await Promise.all([request(true),request(true)]);
    assert.deepEqual(events,[]);
  }finally{gate.resolve()}
  assert.equal((await settle()).status,'failed');
  assert.equal((await request(false)).status,'failed');
  assert.deepEqual(events,[['export-failed']]);
  await request(true);
  assert.deepEqual(await settle(),{status:'done',...finished});
  assert.equal((await request(true)).status,'done');
  assert.equal(attempts,2);
  assert.deepEqual(events,[['export-failed'],['export-ready']]);
});

test('The approved task, provider, model, media type, layer and exact local URL must all match',async t=>{
  const {calls,request,save,run,status,until}=await fixture(t);
  const first=await save(),other=await save({...sample,provider:'other'});
  assert.notEqual(first.localUrl,other.localUrl);
  const badType=await save({...sample,model:'photo'},mp4);
  const unsupported=await save({...sample,id:'webm'},webm);
  for(const patch of [
    {id:'other-task'},{id:''},{id:1},{id:'a'.repeat(1025)},{model:'text'},{model:'missing'},
    {provider:'unknown'},{provider:'other'},{index:-1},{index:1},{index:0.5},{index:'0'},
    {localUrl:undefined},{localUrl:'C:/unrelated.png'},{localUrl:'https://invalid.example/file'},
    {localUrl:'/results/../other.mp4'},{localUrl:first.localUrl+'?copy=1'},
    {localUrl:other.localUrl},badType,unsupported
  ])await request('/camera-run',{...first,...patch,approved:true},400);
  await request('/camera-status',{...first,provider:'other'},400,{'X-Provider':'gengen'});
  await request('/camera-run',{...first,approved:true},400,{'X-Provider':'other'});
  assert.equal(calls.length,0);
  await run(other);await until(other,'done');
  assert.deepEqual(await status(first),{status:'idle'});
  assert.equal(calls.length,1);
});

test('Open in Files only reveals the completed selection, including after a restart, without submitting any job',async t=>{
  const room=require('./camera-room.cjs'),reveal=room.revealExport;
  const {calls,directory,request,save,run,restart,until}=await fixture(t);
  const source=await save(),other=await save({...sample,id:'other'});
  const selected=[];
  await fs.writeFile(path.join(directory,'IMG_1234.MOV'),'saved result');
  t.mock.method(room,'revealExport',(receipt,kind)=>reveal(receipt,kind,{ready:directory,select:file=>selected.push(file)}));
  await request('/camera-reveal',source,404,{},'GET');
  await request('/camera-reveal',source,403,{Origin:'https://other.invalid'});
  await request('/camera-reveal',source,403,{'X-Studio':'0'});
  await request('/camera-reveal',{...source,approved:true},400);
  assert.equal(calls.length,0);
  await run(source);
  await until(source,'done');
  await restart();
  await request('/camera-reveal',{...source,localUrl:other.localUrl},400);
  await request('/camera-reveal',other,400);
  assert.deepEqual(selected,[]);
  const reply=await request('/camera-reveal',{...source,path:'another/file',filenames:['IMG_0001.MOV']});
  assert.deepEqual(reply,{filename:'IMG_1234.MOV'});
  assert.deepEqual(selected,[path.join(directory,'IMG_1234.MOV')]);
  assert.equal(calls.length,1);
});

test('Duplicate approvals share a serial queue and archived outputs stay protected until delivery',async t=>{
  const gate=Promise.withResolvers(),events=[];
  const {calls,request,save,run,status,until}=await fixture(t,async(_,index)=>{
    events.push('start '+index);
    if(index===1)await gate.promise;
    events.push('finish '+index);
    return finished;
  });
  const first=await save(),next=await save({...sample,id:'second'});
  try{
    await Promise.all([run(first),run(first),run(first)]);
    await until(first,'running');
    assert.deepEqual(await run(next),{status:'queued'});
    assert.deepEqual(await run(next),{status:'queued'});
    for(const item of [first,next]){
      assert.match((await request('/archive-delete',item,400)).error,/Camera Room/);
      assert.equal((await request('/archive-check',item)).url,item.localUrl);
    }
  }finally{gate.resolve()}
  await until(next,'done');
  assert.deepEqual(events,['start 1','finish 1','start 2','finish 2']);
  assert.deepEqual(await status(first),{status:'done',...finished});
  assert.deepEqual(calls.map(j=>path.basename(j.file)),[first,next].map(r=>path.basename(r.localUrl)));
  assert.equal((await request('/archive-delete',first)).deleted,true);
  await request('/camera-run',{...first,approved:true},400);
});

test('Each image layer requires its own approval and a busy layer protects the entire history entry',async t=>{
  const gate=Promise.withResolvers();
  const photos={filenames:['IMG_1234.PNG','IMG_1234.JPG']};
  const {calls,request,save,run,status,until}=await fixture(t,async()=>{await gate.promise;return photos});
  const project={...sample,provider:'sogni',model:'photo',count:2};
  const first=await save(project),second=await save({...project,index:1});
  for(const index of [0,100])await request('/camera-run',{...second,index,approved:true},400);
  try{
    await run(second);await until(second,'running');
    assert.deepEqual(await status(first),{status:'idle'});
    await request('/archive-delete',project,400);
    assert.deepEqual((await request('/archive-check',project)).urls,[first.localUrl,second.localUrl]);
  }finally{gate.resolve()}
  assert.deepEqual(await until(second,'done'),{status:'done',...photos});
  assert.equal(calls[0].kind,'image');
  await run(first);await until(first,'done');
  assert.deepEqual(calls.map(j=>path.basename(j.file)),[second,first].map(r=>path.basename(r.localUrl)));
});

test('An old generic warning no longer blames the GPU or triggers a retry from History',async t=>{
  const {directory,calls,status,save,run,until}=await fixture(t,async()=>({filenames:['IMG_0007.PNG','IMG_0007.JPG']}));
  const item=await save({...sample,model:'photo'});
  const key=path.basename(item.localUrl,'.png');
  const receipt=path.join(directory,'camera-jobs',key+'.json');
  const state={stem:'IMG_0007'};
  const previous=JSON.stringify({status:'failed',state,error:'The local Qwen Q4 export failed. Check Camera Room and GPU availability.'});
  await fs.mkdir(path.dirname(receipt),{recursive:true});
  await fs.writeFile(receipt,previous);
  const data=await status(item);
  assert.equal(data.status,'failed');
  assert.match(data.error,/original in History/);
  assert.doesNotMatch(data.error,/GPU/);
  assert.equal(await fs.readFile(receipt,'utf8'),previous);
  assert.equal(calls.length,0);
  await run(item);
  await until(item,'done');
  assert.deepEqual(calls[0].state,state);
});

test('Failed exports resume only after fresh approval and never return private checkpoint data',async t=>{
  const state={stem:'IMG_1234',folderId:'private-folder-id',MOV:{driveId:'private-upload-id'}};
  const publicMessage='Drive delivery is pending.';
  const {directory,calls,request,restart,save,run,status,until}=await fixture(t,async(job,n)=>{
    if(n===1){
      await job.save(state);
      throw Object.assign(Error('private API response'),{publicMessage});
    }
    if(n===2)throw Error('private path '+job.workDir);
    return finished;
  });
  const item=await save();
  await run(item);
  const failed={status:'failed',error:publicMessage};
  assert.deepEqual(await until(item,'failed'),failed);
  await restart();
  assert.deepEqual(await status(item),failed);
  assert.equal(calls.length,1);
  const key=path.parse(item.localUrl).name;
  const receipt=path.join(directory,'camera-jobs',key+'.json');
  await request('/camera-jobs/'+key+'.json',item,404,{},'GET');
  await run(item);
  const error=await until(item,'failed');
  assert.doesNotMatch(JSON.stringify(error),/private|camera-jobs/);
  assert.deepEqual(calls[1].state,state);
  // Simulate a process that exited between a checkpoint and completion.
  await fs.writeFile(receipt,JSON.stringify({status:'running',state}));
  await restart();
  const interrupted=await status(item);
  assert.equal(interrupted.status,'failed');
  assert.doesNotMatch(JSON.stringify(interrupted),/private/);
  assert.equal(calls.length,2);
  await run(item);
  const done={status:'done',...finished};
  assert.deepEqual(await until(item,'done'),done);
  assert.deepEqual(calls[2].state,state);
  assert.deepEqual(JSON.parse(await fs.readFile(receipt,'utf8')),done);
  await restart();
  assert.deepEqual(await run(item),done);
  assert.equal(calls.length,3);
});

test('A damaged receipt cannot silently trigger a duplicate delivery or reveal its private contents',async t=>{
  const {calls,directory,save,request}=await fixture(t);
  const item=await save(),key=path.parse(item.localUrl).name;
  const folder=path.join(directory,'camera-jobs');
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(folder,key+'.json'),'{"state":"private checkpoint');
  for(const route of ['/camera-run','/camera-status']){
    const {error}=await request(route,{...item,approved:true},400);
    assert.match(error,/saved export status/);
    assert.doesNotMatch(error,/private|camera-jobs/);
  }
  assert.equal(calls.length,0);
});
