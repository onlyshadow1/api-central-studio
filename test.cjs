'use strict';
// Run with node --test test.cjs. Only the ephemeral loopback server receives traffic.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const originalHome = process.env.LOCALAPPDATA;
const oldFetch = global.fetch;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gengen-studio-test-'));
process.env.LOCALAPPDATA = temp;
const key = 'gengen_live_fake_for_tests';
const origin = 'http://127.0.0.1:43917';
const calls = [];
const task = 'wan:sample-123';
const media = 'https://mock.invalid/reference.mp4';
const result = 'https://mock.invalid/video.mp4';
const catalog = require('./wan-pricing.json');
const input = {model:'wan-3.0-prime-pro-spicy', mode:'reference_to_video',
  prompt:'Slow pan across @video_1', resolution:'2k', duration:5, ratio:'9:16',
  options:{generateAudio:false,seed:0}, refs:[{kind:'video',role:'referenceVideos',url:media,seconds:3}]};
const api = 'https://gengen.farm/api/gengen/v1/contents/generations/tasks';
const imageApi = 'https://gengen.farm/api/gengen/v1/wan-face-swaps/generations';
global.fetch = async (url, init = {}) => {
  const {headers = {}, method = 'GET', body} = init;
  calls.push({url, method, headers, body});
  if (url === 'https://gengen.farm/api/public/pricing') {
    if (headers.Authorization?.endsWith('_offline')) throw Error('Simulated outage');
    return Response.json(catalog);
  }
  if (url === 'https://mock.invalid/signed-put') {
    assert.equal(headers.Authorization, undefined);
    assert.equal(method, 'PUT');
    return Response.json({metadata:{url:media}});
  }
  if (url === 'https://gengen.farm/v1/credits/balance') {
    if (headers.Authorization?.endsWith('_bad')) return Response.json({}, {status:401});
    assert.ok([key, key + '_offline'].includes(headers.Authorization?.slice(7)));
    return Response.json({wallets:[{billingScope:'shared',availableCredits:82,reservedCredits:18,totalCredits:100},
      {billingScope:'personal',availableCredits:20,reservedCredits:0,totalCredits:20}]});
  }
  assert.equal(headers.Authorization, 'Bearer ' + key);
  if (url === imageApi && method === 'POST') return Response.json({id:'wan:portrait',status:'queued'});
  if (url === imageApi + '/wan%3Aportrait' && method === 'GET') {
    return Response.json({id:'wan:portrait',status:'succeeded',outputs:{images:['https://mock.invalid/out.jpg']}});
  }
  if (url === 'https://gengen.farm/v1/uploads' && method === 'POST') {
    return Response.json({uploadUrl:'https://mock.invalid/signed-put',url:media}, {status:201});
  }
  if (url === api && method === 'POST') return Response.json({id:task,status:'queued'});
  if (url === api + '/' + encodeURIComponent(task) && method === 'GET') {
    return Response.json({id:task,status:'succeeded',outputs:{videos:[result]}});
  }
  if (url === api + '/wan%3Afailed') return Response.json({id:'wan:failed',status:'failed',failureReason:'Provider declined'});
  if (url === api + '/wan%3Arejected') return Response.json({message:'Rejected ' + key},{status:400});
  throw Error('Unexpected request to ' + url);
};
const server = require('./server.cjs');
before(async () => {
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  global.fetch = oldFetch;
  if (originalHome == null) delete process.env.LOCALAPPDATA;
  else process.env.LOCALAPPDATA = originalHome;
  const dir = path.join(temp, 'APICentralStudio');
  fs.rmSync(path.join(dir, 'account.bin'), {force:true});
  if (fs.existsSync(dir)) fs.rmdirSync(dir);
  fs.rmdirSync(temp);
});

function post(route, body = {}, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({host:'127.0.0.1',port:server.address().port,path:route,method:'POST',
      headers:{Host:origin.slice(7),Origin:origin,'X-Studio':'1','Content-Type':'application/json',...headers}},
    res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', b => { raw += b; });
      res.on('end', () => {
        try {
          assert.ok(!raw.includes(key), 'API key disclosed to browser');
          assert.equal(res.headers['cache-control'], 'no-store');
          resolve({code:res.statusCode,data:raw ? JSON.parse(raw) : null});
        } catch(e) { reject(e); }
      });
    });
    req.on('error',reject);
    req.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
}
async function connect(value = key, save = false) {
  const response = await post('/connect',{key:value,save});
  assert.equal(response.code,200,JSON.stringify(response.data));
  return response.data;
}
test('loopback host, origin and custom header are all required',async () => {
  assert.deepEqual((await post('/info')).data,{connected:false,saved:false});
  for (const headers of [{Host:'other.invalid'},{Origin:'https://other.invalid'},{'X-Studio':'0'}]) {
    assert.equal((await post('/connect',{key},headers)).code,403);
  }
  for (const route of ['/balance','/generate','/upload','/status']) assert.equal((await post(route)).code,400);
  assert.equal(calls.length,0);
});
test('public estimate includes reference length and all output copies',async () => {
  const {data:q} = await post('/quote',{...input,outputs:2});
  assert.equal(q.offline,false);
  assert.equal(q.units,8);
  assert.equal(q.usd,Number((q.rate * 16).toFixed(10)));
  assert.equal(calls.at(-1).headers.Authorization,undefined);
  assert.equal((await post('/quote',{...input,duration:29})).code,400);
});
test('wallet priority, bad credentials and session-only connection',async () => {
  const b = await connect();
  assert.equal(b.credits,82);
  assert.equal(b.wallets.length,2);
  assert.equal((await post('/connect',{key:key+'_bad'})).code,400);
  assert.equal((await post('/balance')).data.credits,82);
  assert.deepEqual((await post('/info')).data,{connected:true,saved:false});
});
test('media PUT preserves bytes without a bearer token',async () => {
  await connect();
  const bytes = Buffer.from([0,1,127,255]);
  const r = await post('/upload?name=motion.mp4',bytes,{'Content-Type':'video/mp4'});
  assert.deepEqual(r.data,{url:media});
  assert.deepEqual(JSON.parse(calls.at(-2).body),{filename:'motion.mp4',contentType:'video/mp4'});
  assert.deepEqual(calls.at(-1).body,bytes);
  assert.equal((await post('/upload',bytes,{'Content-Type':'text/plain'})).code,400);
});
test('offline quotes and stale prices cannot start a paid task',async () => {
  await connect(key+'_offline');
  const {data:q} = await post('/quote',input);
  assert.equal(q.offline,true);
  assert.equal((await post('/generate',{...input,estimate:q.usd})).code,400);
  await connect();
  assert.equal((await post('/generate',{...input,estimate:q.usd+1})).code,400);
  assert.equal((await post('/generate',{...input,estimate:q.usd,ratio:'bad'})).code,400);
  assert.equal(calls.filter(c=>c.url===api).length,0);
});
test('create, poll, report failure, reject invalid IDs and redact errors',async () => {
  await connect();
  const {data:q} = await post('/quote',input);
  const {data:job} = await post('/generate',{...input,estimate:q.usd});
  assert.equal(job.state,'running');
  assert.equal(job.id,task);
  const sent = JSON.parse(calls.at(-1).body);
  assert.equal(sent.model,input.model);
  assert.deepEqual(sent.assets.referenceVideos,[media]);
  assert.equal(sent.controls.generateAudio,false);
  assert.equal(sent.controls.seed,0);
  const poll = id => post('/status',{id,model:input.model});
  assert.equal((await poll(job.id)).data.url,result);
  assert.equal((await poll('wan:failed')).data.state,'failed');
  assert.equal((await poll('wan:rejected')).code,400);
  const previous = calls.length;
  assert.equal((await poll('../../outside')).code,400);
  assert.equal(calls.length,previous);
  await post('/disconnect');
  assert.deepEqual((await post('/info')).data,{connected:false,saved:false});
});
test('Windows key protection is confined to the test profile', {skip:process.platform !== 'win32'},async () => {
  await connect(key,true);
  const file = path.join(temp,'APICentralStudio','account.bin');
  assert.ok(!fs.readFileSync(file,'utf8').includes(key));
  assert.deepEqual((await post('/info')).data,{connected:true,saved:true});
  await post('/disconnect');
  assert.equal(fs.existsSync(file),false);
});
test('the still-image model uses its own pricing and task routes',async () => {
  await connect();
  const image = {model:'wan-face-swap',mode:'face_swap',
    refs:['targetImage','faceImage'].map(role=>({kind:'image',role,url:'https://mock.invalid/'+role+'.jpg'}))};
  const {data:q} = await post('/quote',image);
  assert.equal(q.unit,'image');
  const {data:job} = await post('/generate',{...image,estimate:q.usd});
  assert.equal(job.id,'wan:portrait');
  const {data:done} = await post('/status',{model:image.model,id:job.id});
  assert.equal(done.url,'https://mock.invalid/out.jpg');
  await post('/disconnect');
});
