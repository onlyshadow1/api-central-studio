'use strict';
const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'gengen-results-'));
const original = process.env.LOCALAPPDATA;
const realFetch = global.fetch;
process.env.LOCALAPPDATA = temp;
const root = path.join(temp,'APICentralStudio','results');
const server = require('./server.cjs');
const {ResultArchive} = require('./results.cjs');
const key = 'gengen_live_test_archive_key';
const sample = {id:'wan:abc',model:'wan-3.0-prime-pro-spicy'};
const video = Buffer.from('000000206674797069736f6d0000020001020304050607','hex');
const image = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
let calls = [];

function request(route,body,headers={},method=body?'POST':'GET') {
  return new Promise((resolve,reject)=>{
    const req = http.request({
      host:'127.0.0.1',port:server.address().port,path:route,method,
      headers:{Host:'127.0.0.1:43917',Origin:'http://127.0.0.1:43917','X-Studio':'1',...headers}
    },resp=>{
      const chunks=[];
      resp.on('data',chunk=>chunks.push(chunk));
      resp.on('end',()=>{
        const bytes=Buffer.concat(chunks);
        resolve({status:resp.statusCode,headers:resp.headers,bytes,
          data:body && bytes.length?JSON.parse(bytes):null});
      });
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  });
}
before(async()=>{
  global.fetch=async (url,init={})=>{
    calls.push(url);
    assert.equal(init.method||'GET','GET');
    if(url.startsWith('https://gengen.farm/')){
      assert.equal(init.headers.Authorization,'Bearer '+key);
      if(url.endsWith('/credits/balance'))return Response.json({wallets:[{availableCredits:0,totalCredits:0,reservedCredits:0}]});
      const id=decodeURIComponent(url.split('/').at(-1));
      const media='https://media.invalid/'+id;
      return Response.json({id,status:id==='wan:pending'?'running':'succeeded',outputs:{
        videos:[id==='wan:local'?'https://127.0.0.1/private':media],images:[media]
      }});
    }
    assert.equal(init.headers?.Authorization,undefined);
    assert.ok(url.startsWith('https://media.invalid/'));
    if(url.endsWith(':expired'))return new Response('',{status:403});
    if(url.endsWith(':short'))return new Response(video,{headers:{'Content-Length':'500'}});
    if(url.endsWith(':html'))return new Response('<h1>not a file</h1>');
    return new Response(url.endsWith(':image')?image:video);
  };
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
});
after(async()=>{
  await new Promise(ok=>server.close(ok));
  global.fetch=realFetch;
  if(original==null)delete process.env.LOCALAPPDATA;
  else process.env.LOCALAPPDATA=original;
  if(fs.existsSync(root)){
    for(const name of fs.readdirSync(root)){
      if(/^[a-f0-9]{64}\.(mp4|png)$/.test(name)||name==='.archive-key')fs.unlinkSync(path.join(root,name));
    }
    fs.rmdirSync(root);
    fs.rmdirSync(path.dirname(root));
  }
  fs.rmdirSync(temp);
});
test('local archive, seek playback, recovery and deletion use saved media',async()=>{
  assert.deepEqual((await request('/archive-check',sample)).data,{url:null});
  assert.equal((await request('/archive',sample)).status,400);
  assert.equal((await request('/archive-delete',sample,{'X-Studio':'0'})).status,403);
  assert.equal((await request('/archive',{...sample,id:'../secret'})).status,400);
  assert.equal(calls.length,0);
  assert.equal((await request('/connect',{key})).status,200);
  const [a,b]=await Promise.all([request('/archive',{...sample,url:'https://untrusted.invalid'}),request('/archive',sample)]);
  assert.equal(a.status,200,JSON.stringify(a.data));
  assert.deepEqual(a.data,b.data);
  const {url,bytes}=a.data;
  assert.match(url,/^\/results\/[a-f0-9]{64}\.mp4$/);
  assert.equal(bytes,video.length);
  assert.equal(calls.length,3);
  assert.equal(calls[2],'https://media.invalid/wan:abc');
  await request('/disconnect',{});
  const restored=new ResultArchive(root);
  assert.deepEqual(await restored.check(sample.model,sample.id),a.data);
  assert.deepEqual((await request('/archive-check',sample)).data,a.data);
  assert.deepEqual((await request('/archive',sample)).data,a.data);
  assert.deepEqual((await request(url)).bytes,video);
  const header=await request(url,null,{},'HEAD');
  assert.equal(header.headers['content-type'],'video/mp4');
  assert.equal(+header.headers['content-length'],video.length);
  const part=await request(url,null,{Range:'bytes=2-8'});
  assert.equal(part.status,206);
  assert.equal(part.headers['content-range'],'bytes 2-8/'+video.length);
  assert.deepEqual(part.bytes,video.subarray(2,9));
  assert.deepEqual((await request(url,null,{Range:'bytes=-3'})).bytes,video.subarray(-3));
  assert.deepEqual((await request(url,null,{Range:'bytes=5-'})).bytes,video.subarray(5));
  assert.equal((await request(url,null,{Range:'bytes=900-'})).status,416);
  assert.equal((await request('/results/.archive-key')).status,404);
  assert.equal((await request('/archive-delete',{...sample,id:'wan:other'})).data.deleted,false);
  assert.equal((await request('/archive-delete',sample)).data.deleted,true);
  assert.equal((await request(url)).status,404);
  assert.equal(calls.length,3);
});
test('failed downloads leave no playable partial file and trusted image outputs are typed',async()=>{
  await request('/connect',{key});
  for(const suffix of ['pending','local','expired','short','html']){
    const input={...sample,id:'wan:'+suffix};
    assert.equal((await request('/archive',input)).status,400);
    assert.deepEqual((await request('/archive-check',input)).data,{url:null});
  }
  assert.deepEqual(fs.readdirSync(root),['.archive-key']);
  const input={model:'wan-face-swap',id:'wan:image'};
  const saved=await request('/archive',input);
  assert.equal(saved.status,200);
  assert.match(saved.data.url,/\.png$/);
  const result=await request(saved.data.url);
  assert.equal(result.headers['content-type'],'image/png');
  assert.deepEqual(result.bytes,image);
});
test('Sogni archives base and ordered layers, recovering only missing images after restart',async()=>{
  const archive=new ResultArchive(root),scope=['sogni','seedream-5-5-uncensored'],id='test-layers';
  const sources=['https://media.invalid/base:image','https://media.invalid/first:expired','https://media.invalid/second:image'];
  let polls=0;
  const receipt=async()=>{polls++;return sources};
  for(const count of [0,101,1.2,'2'])await assert.rejects(archive.images(scope,id,count,'save',receipt),/Invalid image count/);
  const partial=await archive.images(scope,id,3,'save',receipt);
  assert.equal(polls,1);assert.equal(partial.complete,false);
  assert.equal(partial.urls[0],partial.url);assert.equal(partial.urls[1],null);
  assert.match(partial.urls[2],/\.png$/);
  const reopened=new ResultArchive(root);
  assert.deepEqual(await reopened.images(scope,id,3,'check'),partial);
  sources[1]='https://media.invalid/first:image';
  const before=calls.length,done=await reopened.images(scope,id,3,'save',receipt);
  assert.equal(calls.length,before+1);assert.equal(polls,2);
  assert.equal(done.complete,true);assert.equal(new Set(done.urls).size,3);
  assert.equal(done.url,partial.url);
  assert.deepEqual(await reopened.images(scope,id,3,'save',receipt),done);
  assert.equal(polls,2);
  for(const url of done.urls)assert.deepEqual((await request(url)).bytes,image);
  await reopened.images(scope,id,3,'remove');
  assert.deepEqual((await reopened.images(scope,id,3,'check')).urls,[null,null,null]);
  await assert.rejects(reopened.images(scope,id,1,'save',async()=>['https://media.invalid/wrong:video']),/Unexpected output type/);
});
