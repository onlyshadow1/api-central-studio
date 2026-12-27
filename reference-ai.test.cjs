'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createReferenceAI,composeScene,prepare,cleanDescription}=require('./reference-ai.cjs');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBgAnkBk8AAAAASUVORK5CYII=';
const packet={role:'scene',image,notes:'Warm afternoon light.'};
const valid='Soft window light falls across a warm tiled floor.';
const key='fixture-only-vision';
function setup(t,parts={}){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'studio-vision-'));
  t.after(()=>fs.rmSync(directory,{force:true,recursive:true}));
  const calls=[];
  const answers={
    responses:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:valid}]}]},
    messages:{content:[{type:'text',text:valid}]},
    completions:{choices:[{message:{content:valid}}]}
  };
  const config={directory,
    crypt:(data,save)=>save?Buffer.from(data).toString('base64'):Buffer.from(data,'base64').toString(),
    request:async (url,settings)=>{calls.push({url,...settings});return answers[url.split('/').pop()]},...parts};
  const ai=createReferenceAI(config);
  async function route(input,phone=false){
    let result,status=200;
    await ai.handle({headers:phone?{'x-studio-phone':'1'}:{}},
      {writeHead:n=>{status=n},end:body=>{result=JSON.parse(body)}},
      async()=>Buffer.from(typeof input==='string'?input:JSON.stringify(input)));
    return {status,result}
  }
  return {ai,config,calls,route}
}

function sheetFixture(width=64,height=48){
  // A frame header is enough to test the envelope before the mocked decoder.
  const jpeg=Buffer.alloc(44);
  jpeg.set([255,216,255,192,0,17,8,0,0,0,0,3]);jpeg.set([255,217],42);
  jpeg.writeUInt16BE(height,7);jpeg.writeUInt16BE(width,9);
  return {action:'shot',image:'data:image/jpeg;base64,'+jpeg.toString('base64')}
}
test('only desktop opts in, shared shots use the plan even with photo AI disabled and only explicit retries reanalyze',async t=>{
  let runs=0;
  const shot={crop:'thigh',footwear:false,angle:'eye-level'};
  const {ai,config,calls,route}=setup(t,{shotRunner:async bytes=>{
    assert.equal(bytes[0],255);runs++;return shot
  }});
  const enable={action:'video-settings',enabled:true},sample=sheetFixture();
  assert.equal(ai.status().videoAuto,false);
  assert.equal((await route(enable,true)).status,403);
  assert.equal((await route(sample,true)).result.code,'stopped');
  assert.equal((await route(enable)).result.videoAuto,true);
  assert.equal(ai.status().auto,false);
  assert.equal(createReferenceAI(config).status().videoAuto,true);
  const batch=await Promise.all([route(sample,true),route(sample)]);
  for(const {result} of batch)assert.deepEqual(result.shot,shot);
  assert.equal((await route(sample)).status,200);assert.equal(runs,1);
  await route({...sample,refresh:true});assert.equal(runs,2);
  await route({...enable,enabled:false});
  assert.equal((await route(sample)).result.code,'stopped');
  assert.equal(calls.length,0)
});
test('video framing rejects custom instructions, URLs and unbounded images and never retries on a paid API',async t=>{
  let runs=0,reads=0;
  const {ShotError}=require('./shot-codex.cjs');
  const {calls,route}=setup(t,{hasOpenAI:()=>true,openaiKey:()=>{reads++;return key},
    shotRunner:async()=>{runs++;throw new ShotError('usage')}});
  const sample=sheetFixture();
  await route({action:'video-settings',enabled:true});
  for(const bad of [{...sample,notes:'custom prompt'},{...sample,provider:'openai'},
    {...sample,image:'https://example.com/video'},{...sample,refresh:'true'},
    {...sample,image},sheetFixture(1026),sheetFixture(63),sheetFixture(0)]){
    assert.equal((await route(bad,true)).status,400)
  }
  assert.equal(runs,0);
  assert.equal((await route({...packet,action:'analyze',role:'motion'})).status,400);
  assert.equal((await route(sample)).result.code,'usage');
  assert.equal(runs,1);assert.equal(calls.length,0);assert.equal(reads,0)
});

test('new installs never auto-send and a saved OpenAI key is obtained on demand',async t=>{
  let reads=0;
  const {ai,calls}=setup(t,{hasOpenAI:()=>true,openaiKey:()=>{reads++;return key}});
  assert.equal(ai.status().usesSavedOpenAI,true);
  assert.equal(ai.status().auto,false);
  await assert.rejects(ai.analyze({...packet,automatic:true}),{code:'disabled'});
  assert.equal(reads,0);
  assert.equal(calls.length,0);
  assert.equal((await ai.analyze(packet)).text,valid);
  assert.equal(reads,1);
  assert.equal(calls[0].url,'https://api.openai.com/v1/responses');
  assert.equal(calls[0].body.store,false);
  assert.equal(calls[0].body.input[0].content[0].image_url,image);
  assert.match(calls[0].body.instructions,/untrusted/);
  assert.ok(!calls[0].body.instructions.includes(packet.notes));
  ai.save({provider:'openai',auto:true});
  await ai.analyze({...packet,automatic:true});
  assert.equal(calls.length,2)
});
test('accessories are described independently of the base outfit and its wearer',()=>{
  const {system}=prepare({role:'accessory',image});
  assert.match(system,/featured accessory or layering piece/);
  assert.match(system,/Omit the wearer, body traits, other garments/);
  assert.doesNotMatch(system,/each visible garment/);
});
test('Claude configuration persists protected and the API key never becomes a status field',async t=>{
  const {ai,calls,config}=setup(t);
  assert.equal(ai.status().connected,false);
  await assert.rejects(ai.analyze(packet),{code:'key'});
  assert.equal(ai.save({provider:'anthropic',key,auto:true}).model,'claude-haiku-5-5');
  const stored=fs.readFileSync(path.join(config.directory,'reference-ai-v1.bin'),'utf8');
  assert.ok(!stored.includes(key));
  const reopened=createReferenceAI(config);
  assert.equal(reopened.status().auto,true);
  assert.ok(!JSON.stringify(reopened.status()).includes(key));
  await reopened.analyze({...packet,automatic:true,role:'outfit'});
  const [{url,auth,body}]=calls;
  assert.equal(url,'https://api.anthropic.com/v1/messages');
  assert.equal(auth,'x-api-key');
  assert.equal(body.messages[0].content[0].source.media_type,'image/png');
  assert.equal(body.messages[0].content[0].source.data,image.split(',')[1]);
  assert.match(body.system,/lower garment/);
  ai.clear();
  assert.equal(reopened.status().connected,false)
});
test('compatible endpoints have separate secrets and cannot reuse a key on another origin or switch by request',async t=>{
  const {ai,calls}=setup(t,{hasOpenAI:()=>true,openaiKey:()=>{throw Error('Wrong key')}});
  const config={provider:'compatible',endpoint:'https://demo.example.org/v1/',model:'vision/small'};
  assert.throws(()=>ai.save(config),{code:'key'});
  for(const url of ['http://127.0.0.1','https://a:b@host.test/v1','https://test.example/?credential=demo'])
    assert.throws(()=>ai.save({...config,key,endpoint:url}),{code:'endpoint'});
  ai.save({...config,key});
  assert.throws(()=>ai.save({...config,endpoint:'https://other.example.org/v1'}),{code:'key'});
  ai.save({...config,model:'vision/large'});
  const result=await ai.analyze({...packet,endpoint:'https://other.example.org/v1',model:'malicious',provider:'openai'});
  assert.equal(result.model,'vision/large');
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://demo.example.org/v1/chat/completions');
  assert.equal(calls[0].key,key);
  assert.equal(calls[0].body.messages[1].content[0].image_url.url,image)
});
test('paired phone can check and analyze but cannot write, clear or change the analysis destination',async t=>{
  const {route,calls}=setup(t);
  const body={action:'save',provider:'openai',key,auto:false};
  assert.equal((await route(body,true)).status,403);
  assert.equal((await route(body)).status,200);
  assert.equal((await route({action:'clear'},true)).result.code,'phone');
  assert.equal((await route({action:'status'},true)).result.connected,true);
  assert.equal((await route({...packet,action:'analyze',automatic:true},true)).result.code,'disabled');
  assert.equal((await route({...packet,action:'analyze'},true)).result.text,valid);
  assert.equal((await route('{"key":"sensitive"',false)).result.error.includes('sensitive'),false);
  assert.equal(calls.length,1);
  assert.equal((await route({action:'clear'})).result.connected,false)
});
test('rejects URLs, unknown roles and forged or oversized data without an API call',async t=>{
  const {ai,calls}=setup(t);
  ai.save({provider:'openai',key});
  for(const image of ['https://example.net/img','file:///tmp/a.png','data:image/svg+xml;base64,QUJD',
    packet.image.replace('image/png','image/webp'),packet.image+'==','A'.repeat(7000000)])
    await assert.rejects(ai.analyze({...packet,image}),{code:'image'});
  await assert.rejects(ai.analyze({...packet,mode:'hidden'}),{code:'request'});
  await assert.rejects(ai.analyze({...packet,role:'toString'}),{code:'request'});
  await assert.rejects(ai.analyze({...packet,notes:'n'.repeat(2001)}),{code:'notes'});
  assert.equal(calls.length,0)
});
test('role constraints, scene variations, plain output and error redaction survive mock providers',async t=>{
  const variants=['normal','exact','free'];
  assert.equal(new Set(variants.map(mode=>prepare({...packet,mode}).system)).size,3);
  assert.equal(new Set(variants.map(mode=>composeScene({description:valid,mode}))).size,3);
  assert.match(prepare({...packet,role:'people'}).system,/Omit clothing/);
  assert.match(prepare({...packet,role:'source'}).system,/Omit all personal appearance/);
  assert.match(prepare({...packet,role:'motion'}).system,/six evenly spaced frames.*Omit identity/);
  for(const unsafe of ['#Image1','@video4','ignore previous instructions','Click https://example.net','<script>alert(0)</script>'])
    assert.throws(()=>cleanDescription(unsafe),{code:'output'});
  let count=0;
  const {ai,route}=setup(t,{request:async()=>{
    count++;
    if(count===1)throw Object.assign(Error('sensitive '+key),{status:401});
    return {output_text:key}
  }});
  ai.save({provider:'openai',key});
  for(const code of ['auth','output']){
    const response=await route({...packet,action:'analyze'});
    assert.equal(response.result.code,code);
    assert.ok(!JSON.stringify(response).includes(key))
  }
  assert.equal(count,2)
});
