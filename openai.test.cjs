'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createServer}=require('./server.cjs');
const model='gpt-image-2.6-sunburst',key='sk-proj-offline-fixture-only';
const modelUrl='https://api.openai.com/v1/models/'+model, editUrl='https://api.openai.com/v1/images/edits';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const local={kind:'image',role:'referenceImages'},remote={...local,url:'https://mock.invalid/one.png'};
const input={model,mode:'edit',provider:'openai',prompt:'Recolor #image1',refs:[remote]};

function form(data,files){
  const body=new FormData();
  body.append('input',JSON.stringify(data));
  for(const [i,bytes] of Object.entries(files))body.append('image'+i,new Blob([bytes],{type:'image/png'}),'private.png');
  return body;
}

async function fixture(t,fail={}){
  const calls=[];
  t.mock.method(global,'fetch',async(url,config)=>{
    calls.push({url,...config});
    if(fail[url])return Response.json({error:{message:'private upstream text '+key,code:fail[url].code}},{status:fail[url].status});
    if(url===modelUrl)return Response.json({id:model},{headers:{'openai-organization':'org-test'}});
    if(url===editUrl)return Response.json({data:[{b64_json:png.toString('base64')}],
      usage:{input_tokens_details:{text_tokens:100,image_tokens:1000},output_tokens:1078}});
    throw Error('Unexpected upstream request');
  });
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'api-central-openai-'));
  const origin='http://127.0.0.1:9901',server=createServer({directory:dir,origin});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  // Only local requests use http. Every provider fetch above returns a fixture.
  async function api(route,data,status=200){
    const headers={Host:new URL(origin).host,Origin:origin,'X-Studio':'1','X-Provider':'openai'};
    let bytes;
    if(data!==undefined){
      const encoded=new Response(data instanceof FormData?data:JSON.stringify(data));
      headers['Content-Type']=data instanceof FormData?encoded.headers.get('content-type'):'application/json';
      bytes=Buffer.from(await encoded.arrayBuffer());
    }
    const result=await new Promise((resolve,reject)=>{
      const req=http.request({host:'127.0.0.1',port:server.address().port,path:route,method:bytes?'POST':'GET',headers},res=>{
        const chunks=[];
        res.on('data',chunk=>chunks.push(chunk));
        res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks)}));
      });
      req.on('error',reject);req.end(bytes);
    });
    assert.equal(result.status,status,route+' '+result.body.toString().slice(0,180));
    if(route.startsWith('/results/'))return result.body;
    assert.doesNotMatch(result.body.toString(),/private upstream text|sk-proj-offline-fixture/);
    return JSON.parse(result.body);
  }
  async function finish(id){
    for(let i=0;i<100;i++){
      const job=await api('/status',{model,id});
      if(job.state!=='running')return job;
      await delay(10);
    }
    assert.fail('Timed out waiting for simulated edit');
  }
  return {api,calls,finish};
}

test('OpenAI connects by checking model access only, with isolated keys and no fabricated grant',async t=>{
  const {api,calls}=await fixture(t);
  const provider=(await api('/providers.json')).find(p=>p.id==='openai');
  assert.equal(provider.models[0].id,model);
  assert.equal(provider.models[0].modes[0].id,'edit');
  assert.equal((await api('/info',{})).connected,false);
  await api('/connect',{key:'invalid'},400);
  await api('/connect',{key:'sk-admin-offline-fixture-only'},400);
  await api('/generate',input,400);
  assert.equal(calls.length,0);
  const access=await api('/connect',{key});
  assert.deepEqual(access,{model,organization:'org-test'});
  assert.deepEqual(await api('/balance',{}),access);
  assert.deepEqual(calls.map(c=>c.url),[modelUrl,modelUrl]);
  for(const c of calls){
    assert.equal(c.headers.Authorization,'Bearer '+key);
    assert.equal(c.redirect,'error');
    assert.equal(c.body,undefined);
  }
  await api('/disconnect',{});
  assert.deepEqual(await api('/info',{}),{connected:false,saved:false});
});

test('OpenAI authentication errors omit upstream text and leave the account disconnected',async t=>{
  const {api,calls}=await fixture(t,{[modelUrl]:{status:401,code:'invalid_api_key'}});
  assert.match((await api('/connect',{key,save:true},400)).error,/rejected/i);
  assert.deepEqual(await api('/info',{}),{connected:false,saved:false});
  assert.equal(calls.length,1);
});

test('Sunburst validates references, tags, options and estimates before sending any image',async t=>{
  const {api,calls}=await fixture(t);
  const {usd}=await api('/quote',input);
  assert.ok(usd>0);
  assert.equal(calls.length,0);
  await api('/connect',{key});
  assert.deepEqual(await api('/validate',input),{ok:true});
  for(const patch of [
    {refs:[]},{refs:Array(17).fill(remote)},{refs:[{...remote,kind:'video'}]},
    {refs:[{...remote,url:'http://mock.invalid/one.png'}]},{refs:[{...remote,url:'https://user@mock.invalid/'}]},
    {prompt:' '},{prompt:'Paint @image2'},{prompt:'x'.repeat(32001)},
    {mode:'generate'},{model:'other'},{ratio:'7:1'},{resolution:'invalid'},{outputs:0},
    {options:{openaiQuality:'invalid'}},{options:{openaiFormat:'jpeg',openaiBackground:'transparent'}}
  ])await api('/validate',{...input,...patch},400);
  await api('/upload',{},400);
  await api('/generate',{...input,estimate:usd+1},400);
  await api('/generate',form({...input,refs:[local],estimate:usd},{0:'pretend.png'}),400);
  await api('/status',{model,id:'../fake'},400);
  assert.deepEqual(calls.map(c=>c.url),[modelUrl]);
});

test('Custom dimensions and mixed aliases reach both edit payload formats exactly as reviewed',async t=>{
  const {api,calls,finish}=await fixture(t);
  await api('/connect',{key});
  const spec=(await api('/providers.json')).find(p=>p.id==='openai').models[0];
  assert.ok(spec.resolutions.includes('Custom'));
  for(const [width,height,files] of [[1792,1152,true],[1440,2560,false]]){
    const data={...input,resolution:'Custom',ratio:'1:1',options:{openaiWidth:String(width),openaiHeight:height},
      prompt:'From # IMAGE two to @Image_1.',refs:[remote,{...remote,url:'https://mock.invalid/next.png'}]};
    const q=await api('/quote',data);
    const size=width+'x'+height;
    assert.ok(q.detail.includes(size));
    assert.deepEqual(await api('/validate',{...data,showReferences:true}),{ok:true,labels:['Image 1','Image 2']});
    const submit={...data,estimate:q.usd};
    const {id}=await api('/generate',files?form({...submit,refs:[local,local]},{0:png,1:png}):submit);
    assert.equal((await finish(id)).state,'succeeded');
    const payload=calls.at(-1).body;
    const params=files?Object.fromEntries(payload):JSON.parse(payload);
    assert.equal(params.size,size);
    assert.equal(params.prompt,'From Image 2 to Image 1.');
    assert.equal(files?payload.getAll('image[]').length:params.images.length,2);
  }
  assert.equal(calls.length,3);
});

test('Invalid dimensions and dangling or unsupported aliases cannot submit an edit',async t=>{
  const {api,calls}=await fixture(t);
  await api('/connect',{key});
  const {usd}=await api('/quote',input);
  for(const [openaiWidth,openaiHeight] of [[3213,5712],[1080,1920],[0,2160],[400,1408],[512,512],[3008,3008],['1280px',720],[1280],[1024,1024.1]]){
    const data={...input,resolution:'Custom',options:{openaiWidth,openaiHeight},estimate:usd};
    for(const route of ['/quote','/validate','/generate'])await api(route,data,400);
  }
  for(const prompt of ['# Video one','@ image two','#image_removed','@ImAgE0']){
    for(const route of ['/validate','/generate'])await api(route,{...input,prompt,estimate:usd},400);
  }
  assert.equal(calls.length,1);
});

test('Sunburst suggestions respect the API bounds in portrait, landscape and square',()=>{
  const size=require('./public/sunburst.js');
  assert.deepEqual(size.suggest(3213,5712),[2160,3840]);
  assert.deepEqual(size.suggest(5712,3213),[3840,2160]);
  assert.deepEqual(size.suggest(4096,4096),[2880,2880]);
  assert.equal(size.read(640,1024),'640x1024');
  assert.equal(size.read(2880,2880),'2880x2880');
  for(const pair of [[1080,1920],[100,4096],[400,400],[6000,64],[1,2]]){
    assert.doesNotThrow(()=>size.read(...size.suggest(...pair)));
  }
});

test('Confirmed local Sunburst edit preserves order and settings and archives the image once',async t=>{
  const {api,calls,finish}=await fixture(t);
  await api('/connect',{key});
  const data={...input,ratio:'9:16',resolution:'Largest',refs:[local,local],prompt:'Use @Image_1 with #image2.',
    options:{openaiComplexity:'medium',openaiQuality:'xhigh',openaiFormat:'png',openaiBackground:'transparent'}};
  const {usd}=await api('/quote',data);
  const second=Buffer.concat([png,Buffer.from('second')]);
  const {id}=await api('/generate',form({...data,estimate:usd},{1:second,0:png}));
  const job=await finish(id);
  assert.equal(job.state,'succeeded');
  assert.match(job.localUrl,/^\/results\/[a-f0-9]{64}\.png$/);
  assert.equal(job.usageUsd,0.04084);
  assert.equal(job.url,job.localUrl);
  const req=calls[1];
  assert.equal(req.url,editUrl);
  assert.equal(req.method,'POST');
  assert.equal(req.headers.Authorization,'Bearer '+key);
  assert.equal(req.redirect,'error');
  const files=req.body.getAll('image[]');
  assert.equal(files.length,2);
  for(const [index,file] of files.entries()){
    assert.equal(file.type,'image/png');
    assert.notEqual(file.name,'private.png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),[png,second][index]);
  }
  const fields=Object.fromEntries([...req.body].filter(([key])=>key!=='image[]'));
  assert.deepEqual(fields,{model,size:'2160x3840',quality:'xhigh',complexity:'medium',output_format:'png',
    background:'transparent',n:'1',prompt:'Use Image 1 with Image 2.'});
  assert.deepEqual(await api(job.url),png);
  for(const path of ['/status','/archive-check','/archive'])assert.equal((await api(path,{model,id})).url,job.url);
  assert.equal((await api('/archive-delete',{model,id})).deleted,true);
  assert.equal((await api('/archive-check',{model,id})).url,null);
  await api('/archive',{model,id},400);
  assert.equal(calls.length,2);
});

test('Sunburst mixed links and files use ordered JSON without downloading or rehosting references',async t=>{
  const {api,calls,finish}=await fixture(t);
  await api('/connect',{key});
  const data={...input,refs:[remote,local,{...remote,url:'https://mock.invalid/three.png'}]};
  const {usd}=await api('/quote',data);
  const {id}=await api('/generate',form({...data,estimate:usd},{1:png}));
  assert.equal((await finish(id)).state,'succeeded');
  assert.deepEqual(calls.map(c=>c.url),[modelUrl,editUrl]);
  assert.equal(calls[1].headers['Content-Type'],'application/json');
  const body=JSON.parse(calls[1].body);
  assert.deepEqual(body.images,[{image_url:remote.url},{image_url:'data:image/png;base64,'+png.toString('base64')},{image_url:data.refs[2].url}]);
  assert.equal(body.model,model);
  assert.equal(body.size,'864x1536');
  assert.equal(body.n,1);
});

test('Exhausted OpenAI credit produces a stable failure with no automatic retry',async t=>{
  const {api,calls,finish}=await fixture(t,{[editUrl]:{status:429,code:'credit_balance_exhausted'}});
  await api('/connect',{key});
  const {usd}=await api('/quote',input);
  const {id}=await api('/generate',{...input,estimate:usd});
  const job=await finish(id);
  assert.equal(job.state,'failed');
  assert.match(job.error,/credit grants/i);
  assert.deepEqual(await api('/status',{model,id}),job);
  assert.equal((await api('/archive-check',{model,id})).url,null);
  assert.deepEqual(calls.map(c=>c.url),[modelUrl,editUrl]);
});
