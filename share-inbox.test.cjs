'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {createInbox}=require('./share-inbox.cjs');

const day=24*60*60*1000;
const example='https://www.instagram.com/reel/example/?privateMarker=not-a-real-link';
const canonical='https://www.instagram.com/reel/example/';
const pin='https://pin.it/Example';
const fake=(data='simulated media',name='instagram-reel.mp4')=>({bytes:Buffer.from(data),name,type:'video/mp4'});
function movie(content='clip',handler='vide'){
  function box(type,...parts){
    const body=Buffer.concat(parts),header=Buffer.alloc(8);
    header.writeUInt32BE(8+body.length);header.write(type,4);
    return Buffer.concat([header,body])
  }
  return Buffer.concat([box('ftyp',Buffer.from('qt  0000')),
    box('moov',box('trak',box('mdia',box('hdlr',Buffer.alloc(8),Buffer.from(handler))))),
    box('mdat',Buffer.from(content))])
}
function fixture(t,resolveVideo=async()=>fake(),notify){
  const temp=fs.realpathSync.native(os.tmpdir());
  const directory=fs.mkdtempSync(path.join(temp,'studio-inbox-'));
  const root=path.join(directory,'share-inbox-v1');
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync.native(directory)),temp);
    assert.equal(fs.realpathSync.native(directory),directory);
    fs.rmSync(directory,{recursive:true,force:true})
  });
  let clock=1800000000000;
  const now=()=>clock;
  const start=()=>createInbox({directory,resolveVideo,now,notify});
  let inbox=start();
  async function call(data,options={}){
    const req=Object.assign(new EventEmitter(),{method:'POST',headers:options.headers||{}});
    const headers={};
    const res=Object.assign(new EventEmitter(),{status:200,
      setHeader(k,v){headers[k]=v},writeHead(code){this.status=code},
      end(bytes){this.body=Buffer.isBuffer(bytes)?bytes:JSON.parse(bytes)}
    });
    const read=options.read||(async()=>Buffer.isBuffer(data)?data:Buffer.from(typeof data==='string'?data:JSON.stringify(data)));
    options.ready?.(req,res);
    if(options.file)await inbox.upload(req,res,read);
    else await inbox(req,res,read);
    assert.equal(req.listenerCount('aborted'),0);
    assert.equal(res.listenerCount('close'),0);
    assert.equal(headers['Cache-Control'],'no-store');
    return {headers,status:res.status,body:res.body}
  }
  return {directory,root,call,now,advance:ms=>{clock+=ms},restart:()=>{inbox=start()},
    upload:(bytes,mime='video/mp4',opts={})=>call(bytes,{...opts,file:true,headers:{'content-type':mime,...opts.headers}}),
    stage:async(url=example,options)=>(await call({action:'stage',url},options)).body.job,
    staged:async ticket=>(await call({action:'staged',ticket})).body.job,
    load:async()=> (await call({action:'list'})).body.clips,
    open:id=>call({action:'open',id}),add:(url=example)=>call({action:'import',url})}
}
async function complete(f,ticket){
  for(let i=0;i<500;i++){
    const job=await f.staged(ticket);
    if(job?.state!=='pending')return job;
    await new Promise(resolve=>setTimeout(resolve,3))
  }
  assert.fail('Share handoff did not finish')
}
test('uploaded files immediately stage as playable clips and reuse the shared deduplication and expiry rules',async t=>{
  const events=[],bytes=movie();
  const f=fixture(t,async()=>assert.fail('file upload called the link resolver'),event=>events.push(event));
  let latest;
  for(const mime of ['video/mp4','video/quicktime','application/octet-stream']){
    const response=await f.upload(bytes,mime,{headers:{'content-length':String(bytes.length),'content-disposition':'attachment; filename="not-retained.mov"'}});
    assert.equal(response.status,200);
    const {job}=response.body;
    assert.match(job.ticket,/^[a-f0-9-]{36}$/);
    assert.match(job.id,/^[a-f0-9]{64}$/);
    assert.deepEqual(job,{id:job.id,ticket:job.ticket,source:'file',url:'',state:'ready',createdAt:f.now()});
    if(latest){assert.equal(job.id,latest.id);assert.notEqual(job.ticket,latest.ticket)}
    latest=job;
    assert.deepEqual(await f.staged(job.ticket),job);
    assert.deepEqual(await f.staged(),job);
    assert.deepEqual(await f.load(),[{id:job.id,source:'file',createdAt:f.now(),size:bytes.length}]);
    const opened=await f.open(job.id);
    assert.equal(opened.headers['Content-Type'],'video/mp4');
    assert.equal(opened.headers['X-Clip-Source'],'file');
    assert.equal(opened.headers['X-Clip-Id'],job.id);
    assert.deepEqual(opened.body,bytes)
  }
  assert.deepEqual(events,['import-ready','import-ready','import-ready']);
  assert.equal(fs.readdirSync(f.root).length,1);
  assert.doesNotMatch(fs.readdirSync(f.root)[0],/retained/);
  f.restart();
  assert.equal(await f.staged(),null);
  assert.deepEqual((await f.open(latest.id)).body,bytes);
  const fresh=(await f.upload(bytes)).body.job;
  f.advance(day);
  assert.equal(await f.staged(fresh.ticket),null);
  assert.deepEqual(await f.load(),[]);
  assert.equal((await f.open(fresh.id)).status,410)
});
test('only complete allowed video bodies reach the file cache and upload errors do not leak details',async t=>{
  const f=fixture(t),bytes=movie();
  for(const mime of ['text/plain','image/jpeg','application/json','multipart/form-data','']){
    assert.equal((await f.upload(bytes,mime)).status,422)
  }
  for(const raw of [Buffer.alloc(0),Buffer.from('private text'),movie('audio','soun'),bytes.subarray(0,-1)]){
    assert.deepEqual((await f.upload(raw)).body,{error:'unavailable'})
  }
  let reads=0;
  const read=async(req,limit)=>{reads++;assert.equal(limit,100*1024**2);throw Error('private filename')};
  assert.equal((await f.upload(bytes,'video/mp4',{headers:{'content-length':String(100*1024**2+1)},read})).status,413);
  assert.equal(reads,0);
  assert.deepEqual((await f.upload(bytes,'video/mp4',{read})).body,{error:'size'});
  assert.equal(reads,1);
  assert.equal((await f.upload(bytes,'video/mp4',{headers:{'content-length':'4'}})).status,422);
  assert.equal((await f.upload(bytes,'video/mp4',{ready:req=>{req.method='GET'}})).status,400);
  assert.equal((await f.call({action:'upload',id:'ignored'})).status,400);
  assert.equal(await f.staged(),null);
  assert.deepEqual(await f.load(),[])
});
test('uploads share the active operation cap with link imports and cancel before saving',async t=>{
  const f=fixture(t),gate=[];
  const read=()=>new Promise(resolve=>gate.push(()=>resolve(movie())));
  let socket;
  const first=f.upload(null,'video/mp4',{read,ready:(req,res)=>{socket=res}});
  const second=f.upload(null,'video/mp4',{read});
  assert.equal((await f.add()).status,429);
  assert.equal((await f.upload(movie())).status,429);
  socket.emit('close');
  gate.forEach(release=>release());
  assert.equal((await first).body,undefined);
  assert.equal((await second).status,200);
  const {id,ticket}=await f.staged();
  for(let i=0;i<5;i++)await f.upload(movie('item'+i));
  assert.equal((await f.load()).length,5);
  assert.equal(await f.staged(ticket),null);
  assert.equal((await f.open(id)).status,410)
});
test('a share handoff responds immediately and survives closing Safari, retaining only its canonical URL in memory',async t=>{
  const requests=[],events=[];
  let finish,socket;
  const f=fixture(t,(url,{signal})=>new Promise(resolve=>{
    requests.push({url,signal});finish=resolve
  }),event=>events.push(event));
  assert.equal(await f.staged(),null);
  const job=await f.stage('Private caption\n('+example+'#fragment).',{ready:(_,res)=>{socket=res}});
  assert.match(job.ticket,/^[a-f0-9-]{36}$/);
  assert.deepEqual(job,{url:canonical,state:'pending',ticket:job.ticket,createdAt:f.now()});
  socket.emit('close');
  assert.equal(requests[0].signal.aborted,false);
  assert.equal(requests[0].url,canonical);
  assert.deepEqual(await f.stage(canonical+'?other=param'),job);
  assert.equal(requests.length,1);
  assert.deepEqual(await f.staged(job.ticket),job);
  assert.deepEqual(await f.staged(),job);
  assert.deepEqual(events,[]);
  finish(fake());
  const ready=await complete(f,job.ticket);
  assert.match(ready.id,/^[a-f0-9]{64}$/);
  assert.deepEqual(ready,{...job,state:'ready',id:ready.id});
  assert.deepEqual((await f.open(ready.id)).body,fake().bytes);
  assert.deepEqual(await f.staged(),ready);
  assert.equal(requests.length,1);
  assert.deepEqual(events,['import-ready']);
  const files=fs.readdirSync(f.root);
  assert.equal(files.length,1);
  assert.match(files[0],/^\d+-\d+-instagram-[a-f0-9]{64}\.mp4$/);
  assert.deepEqual(fs.readFileSync(path.join(f.root,files[0])),fake().bytes);
  f.restart();
  assert.equal(await f.staged(),null);
  assert.equal(await f.staged(job.ticket),null);
  assert.deepEqual((await f.load()).map(c=>c.id),[ready.id])
});
test('staging shares the two-download limit and a slow older import cannot supersede the latest handoff',async t=>{
  const gates=[];
  const f=fixture(t,()=>new Promise(resolve=>gates.push(resolve)));
  const first=await f.stage();
  const last=await f.stage(pin);
  assert.deepEqual((await f.call({action:'stage',url:canonical+'x'})).body,{error:'link'});
  assert.deepEqual((await f.call({action:'stage',url:pin+'1'})).body,{error:'busy'});
  assert.deepEqual((await f.add()).body,{error:'busy'});
  assert.equal(gates.length,2);
  assert.deepEqual(await f.stage(pin),last);
  gates[1](fake('latest','pinterest-pin.mp4'));
  const done=await complete(f,last.ticket);
  assert.equal(done.state,'ready');
  gates[0](fake('older'));
  assert.equal((await complete(f,first.ticket)).state,'ready');
  assert.deepEqual(await f.staged(),done);
  assert.deepEqual((await f.open(done.id)).body,Buffer.from('latest'))
});
test('a restricted Reel keeps its cleaned link for 24 hours without claiming it has a video',async t=>{
  const events=[];
  const f=fixture(t,async()=>{throw Object.assign(Error(),{code:'restricted'})},event=>events.push(event));
  const url='https://www.instagram.com/reel/Restricted_-/',job=await f.stage(url+'?evlk=tracking');
  const linked=await complete(f,job.ticket);
  assert.deepEqual(linked,{...job,state:'linked',url,error:'restricted'});
  assert.equal(linked.id,undefined);
  assert.deepEqual(events,[]);
  f.advance(60*60*1000);
  assert.deepEqual(await f.staged(),linked);
  assert.deepEqual(await f.load(),[]);
  f.advance(23*60*60*1000);
  assert.equal(await f.staged(),null);
});
test('invalid links and tickets trigger no downloads and failed handoffs keep only a reusable public URL and error code',async t=>{
  const events=[];let calls=0;
  const f=fixture(t,async()=>{
    if(++calls===1)throw Error('private transport details');
    if(calls===2)throw Object.assign(Error('private details'),{code:'size'});
    return fake()
  },event=>events.push(event));
  for(const url of [null,{},'','not a link','https://example.org/a','https://www.instagram.com/login/','https://pin.it/a/b','https://user@pin.it/Example/']){
    const result=await f.call({action:'stage',url});
    assert.equal(result.status,400);
    assert.deepEqual(result.body,{error:'link'})
  }
  for(const ticket of ['bad',null,1,'../foo',true]){
    assert.equal((await f.call({action:'staged',ticket})).status,400)
  }
  assert.equal(calls,0);
  const job=await f.stage();
  assert.deepEqual(await complete(f,job.ticket),{...job,state:'failed',error:'unavailable'});
  const retry=await f.stage();
  assert.notEqual(retry.ticket,job.ticket);
  assert.deepEqual(await complete(f,retry.ticket),{...retry,state:'failed',error:'size'});
  assert.deepEqual(events,['import-failed','import-failed']);
  assert.deepEqual(await f.load(),[]);
  f.advance(15*60*1000);
  assert.equal(await f.staged(),null);
  assert.equal(await f.staged(job.ticket),null);
  const success=await complete(f,(await f.stage()).ticket);
  assert.equal(success.state,'ready');
  assert.deepEqual(events,['import-failed','import-failed','import-ready'])
});
test('ordinary imports create no handoffs and stale staged URLs expire on clip eviction or the 24-hour deadline',async t=>{
  let i=0;
  const f=fixture(t,async()=>fake('item '+(++i)));
  await f.add();
  assert.equal(await f.staged(),null);
  const first=await complete(f,(await f.stage()).ticket);
  assert.equal(first.state,'ready');
  for(let i=0;i<5;i++)await f.add();
  assert.equal(await f.staged(first.ticket),null);
  assert.equal(await f.staged(),null);
  const ready=await complete(f,(await f.stage()).ticket);
  f.advance(day-1);
  assert.deepEqual(await f.staged(),ready);
  f.advance(1);
  assert.equal(await f.staged(),null);
  assert.equal(await f.staged(ready.ticket),null)
});
test('staged failures have bounded history even under repeated retries',async t=>{
  const f=fixture(t,async()=>{throw Error()});
  const tickets=[];
  for(let i=0;i<19;i++){
    const {ticket}=await f.stage();
    tickets.push(ticket);
    assert.equal((await complete(f,ticket)).state,'failed')
  }
  assert.equal(await f.staged(tickets[2]),null);
  assert.equal((await f.staged(tickets[3])).ticket,tickets[3]);
  assert.equal((await f.staged()).ticket,tickets.at(-1))
});
test('the phone and PC share temporary clips without retaining the source URL',async t=>{
  let requests=0;
  const f=fixture(t,async(url,{signal})=>{
    requests++;
    assert.equal(url,example);
    assert.ok(signal instanceof AbortSignal);
    return fake()
  });
  assert.deepEqual(await f.load(),[]);
  const response=await f.add(),id=response.headers['X-Clip-Id'];
  assert.equal(response.status,200);
  assert.match(id,/^[a-f0-9]{64}$/);
  assert.equal(response.headers['Content-Type'],'video/mp4');
  assert.equal(response.headers['X-Clip-Source'],'instagram');
  assert.equal(response.headers['Content-Length'],fake().bytes.length);
  assert.deepEqual(response.body,fake().bytes);
  f.restart();
  assert.deepEqual(await f.load(),[{id,source:'instagram',size:fake().bytes.length,createdAt:f.now()}]);
  assert.deepEqual(await f.open(id),response);
  assert.equal(requests,1);
  const files=fs.readdirSync(f.root);
  assert.equal(files.length,1);
  assert.doesNotMatch(files[0],/privateMarker|example/);
  assert.deepEqual(fs.readFileSync(path.join(f.root,files[0])),fake().bytes)
});
test('only actual imports alert and notification failures never change the download response',async t=>{
  const events=[];
  const f=fixture(t,async url=>{
    if(url===example)return fake();
    throw Object.assign(Error('private link'),{code:url});
  },(...args)=>{
    events.push(args);
    if(events.length===1)throw Error('notification offline');
    return Promise.reject(Error('notification failed'));
  });
  assert.equal((await f.add('')).body.error,'link');
  assert.equal((await f.add('link')).body.error,'link');
  assert.equal((await f.add('busy')).body.error,'busy');
  assert.deepEqual(events,[]);
  const saved=await f.add();
  assert.equal(saved.status,200);
  assert.deepEqual(events,[['import-ready']]);
  f.restart();
  const [clip]=await f.load();
  assert.deepEqual(await f.open(clip.id),saved);
  assert.equal((await f.open('missing')).body.error,'expired');
  assert.deepEqual(events,[['import-ready']]);
  assert.equal((await f.add('timeout')).body.error,'timeout');
  assert.deepEqual(events,[['import-ready'],['import-failed']]);
});
test('duplicate bytes replace one entry and the latest five are kept even with equal timestamps',async t=>{
  const f=fixture(t,async url=>url==='duplicate'?fake('5','pinterest-pin.mp4'):fake(url));
  const ids=[];
  for(let i=0;i<6;i++)ids.push((await f.add(String(i))).headers['X-Clip-Id']);
  assert.deepEqual((await f.load()).map(c=>c.id),ids.slice(1).reverse());
  assert.equal((await f.open(ids[0])).status,410);
  f.advance(100);
  const duplicate=await f.add('duplicate');
  assert.equal(duplicate.headers['X-Clip-Id'],ids[5]);
  assert.equal(duplicate.headers['X-Clip-Source'],'pinterest');
  const items=await f.load();
  assert.equal(items.length,5);assert.equal(items[0].createdAt,f.now());
  assert.equal(items[0].source,'pinterest');
  assert.equal(fs.readdirSync(f.root).length,5)
});
test('the 24h deadline is based on import time, independent of opens, filesystem mtime and restart',async t=>{
  const f=fixture(t);
  const id=(await f.add()).headers['X-Clip-Id'];
  f.advance(day-1);
  assert.equal((await f.open(id)).status,200);
  f.advance(1);f.restart();
  assert.deepEqual((await f.open(id)).body,{error:'expired'});
  assert.deepEqual(await f.load(),[]);
  assert.equal(fs.readdirSync(f.root).length,0)
});
test('idle expiry runs without an active request and frees the timer',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=fixture(t);
  await f.add();
  f.advance(day);
  t.mock.timers.tick(day);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(fs.readdirSync(f.root),[])
});
test('resolver errors stay redacted and invalid input cannot trigger a fetch or arbitrary file open',async t=>{
  let calls=0;
  const f=fixture(t,async code=>{
    calls++;
    if(code==='badfile')return fake('x','../../private.mp4');
    throw Object.assign(Error(example),{code})
  });
  assert.equal((await f.call('not JSON')).body.error,'link');
  assert.equal((await f.call({action:'other'})).body.error,'link');
  assert.equal((await f.call({action:'import',url:3})).body.error,'link');
  assert.equal((await f.call(' '.repeat(26000))).body.error,'size');
  assert.equal((await f.open('../test.mp4')).body.error,'expired');
  assert.equal(calls,0);
  for(const code of ['link','unavailable','restricted','size','busy','timeout','storage','expired']){
    const r=await f.add(code);
    assert.deepEqual(r.body,{error:code});
    assert.ok(r.status>=400)
  }
  for(const code of [example,'toString','constructor','badfile']){
    assert.deepEqual((await f.add(code)).body,{error:'unavailable'})
  }
  assert.deepEqual(await f.load(),[])
});
test('the cache never reads outside its folder or deletes unrelated, linked or malformed files',async t=>{
  const f=fixture(t);
  const external=path.join(f.directory,'unrelated.txt');
  fs.writeFileSync(external,'untouched');
  const id=(await f.add()).headers['X-Clip-Id'];
  const file=path.join(f.root,fs.readdirSync(f.root)[0]);
  fs.writeFileSync(file,'changed');
  assert.deepEqual((await f.open(id)).body,{error:'storage'});
  fs.unlinkSync(file);
  fs.linkSync(external,file);
  fs.writeFileSync(path.join(f.root,'unrelated.mp4'),'other');
  assert.deepEqual((await f.open(id)).body,{error:'expired'});
  f.advance(day);
  assert.deepEqual(await f.load(),[]);
  assert.equal(fs.readFileSync(file,'utf8'),'untouched');
  assert.equal(fs.readFileSync(path.join(f.root,'unrelated.mp4'),'utf8'),'other');
  assert.equal(fs.readFileSync(external,'utf8'),'untouched')
});
test('a redirected inbox directory is refused before any disk write',async t=>{
  const f=fixture(t);
  const target=path.join(f.directory,'other');
  fs.mkdirSync(target);
  fs.symlinkSync(target,f.root,'junction');
  try{
    assert.equal((await f.add()).body.error,'storage');
    assert.equal((await f.call({action:'list'})).body.error,'storage');
    assert.deepEqual(fs.readdirSync(target),[])
  }finally{fs.unlinkSync(f.root)}
});
test('simultaneous imports are bounded and a disconnected client stops pending work',async t=>{
  const gates=[],events=[];
  const f=fixture(t,async (url,{signal})=>new Promise(resolve=>{
    signal.addEventListener('abort',()=>resolve(fake('aborted')));
    gates.push(()=>resolve(fake(url)))
  }),event=>events.push(event));
  let socket;
  const pending=f.call({action:'import',url:'a'},{ready:(_,res)=>{socket=res}});
  const other=f.add('b');
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual((await f.add('c')).body,{error:'busy'});
  socket.emit('close');
  gates[1]();
  assert.equal((await pending).body,undefined);
  assert.equal((await other).status,200);
  assert.equal((await f.load()).length,1);
  assert.deepEqual(events,['import-ready'])
});
