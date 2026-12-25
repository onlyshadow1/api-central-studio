'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {createServer}=require('./server.cjs');
const host='127.0.0.1:43917';
const calls=[];
function mock(id){
  return {
    id,name:id,docs:'https://example.invalid/',keyPlaceholder:'demo',keyHelp:'https://example.invalid/',
    models:[{id:'shared'},{id:'alternate',safetyFlags:['enable_safety_checker','nsfw_checker']}],
    secretInternalField:'private',
    validateKey(key){assert.equal(key,id+'-test')},
    balance(key){assert.equal(key,id+'-test');return {credits:10}},
    quote(input,key){calls.push({id,key,stage:'quote',input});return {usd:1}},
    build(input){calls.push({id,stage:'build',input});return input.options},
    generate(model,request,key){calls.push({id,key,stage:'generate',request});return {id:'123',state:'running'}},
    validateTask(){},
    poll(model,task,key){assert.equal(key,id+'-test');return {id:task,state:'succeeded',url:'https://example.invalid/clip.mp4'}}
  };
}
async function fixture(t,providers=[mock('gengen'),mock('other')]){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'api-central-provider-'));
  const server=createServer({directory,providers});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    for(const file of ['account.bin','account-other.bin'])fs.rmSync(path.join(directory,file),{force:true});
    fs.rmdirSync(directory);
  });
  return function request(route,provider,input={}){
    return new Promise((resolve,reject)=>{
      const req=http.request({host:'127.0.0.1',port:server.address().port,path:route,
        method:route==='/providers.json'?'GET':'POST',
        headers:{Host:host,Origin:'http://'+host,'X-Studio':'1',...(provider?{'X-Provider':provider}:{})}},res=>{
        let raw='';res.on('data',chunk=>raw+=chunk);
        res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(raw)}));
      });
      req.on('error',reject);req.end(route==='/providers.json'?undefined:JSON.stringify(input));
    });
  };
}
test('a new adapter and a model added after startup inherit the same quote, review and generation rules',async t=>{
  const fresh=mock('future');
  const request=await fixture(t,[fresh]);
  const role={id:'referenceImages',kind:'image',max:6};
  const spec={id:'new-media',output:'video',promptMax:1400,modes:[
    {id:'edit',promptMax:2000,roles:[role]},
    {id:'native',tagFormat:'@image_1',roles:[role]},
    {id:'frames',promptMax:12,roles:[{...role,id:'firstFrame',max:1}]}
  ]};
  fresh.models.push(spec);
  const posted=[],quoted=[];
  fresh.quote=input=>{
    quoted.push(input);
    if(input.prompt)throw Error('Draft text reached the pricing adapter');
    return {usd:1}
  };
  fresh.build=input=>{posted.push(input);return input};
  let sent=0;
  fresh.generate=(model,body)=>{sent++;return {prompt:body.prompt}};
  assert.equal((await request('/connect','future',{key:'future-test'})).status,200);
  const prompt='@image_1  and @image_2\n@image_3 @image_4 @image_5 @image_6 @image_2 @image_1.'.padEnd(2001,'x');
  const data={provider:'future',model:spec.id,mode:'edit',prompt,estimate:1,outputs:1,duration:10,
    options:{negativePrompt:'Exclude @Image1',quality:'high'},
    refs:Array.from({length:6},(_,i)=>({role:role.id,kind:'image',url:'https://example.org/'+i,width:512,height:768}))};
  const run=(route,changes)=>request('/'+route,'future',{...data,...changes});
  const final=prompt.replaceAll('@image_','Image ');
  assert.equal(final.length,1993);
  assert.equal((await run('quote')).status,200);
  assert.deepEqual((await run('validate',{showReferences:true})).data.labels,['Image 1','Image 2','Image 3','Image 4','Image 5','Image 6']);
  assert.equal((await run('generate')).data.prompt,final);
  assert.equal(posted[0].prompt,final);
  assert.equal(posted[1].prompt,final);
  assert.equal(posted[0].refs[1].url,data.refs[1].url);
  assert.deepEqual(quoted[0],quoted[1]);
  assert.equal(quoted[0].duration,10);
  assert.deepEqual(quoted[0].options,{quality:'high'});
  assert.equal(quoted[0].refs.length,6);
  assert.equal(quoted[0].refs[0].height,768);
  assert.doesNotMatch(JSON.stringify(quoted[0]),/@image|example\.org|Exclude/);
  assert.equal((await run('validate',{prompt:prompt+'1234567'})).status,200);
  for(const [changes,over] of [[{prompt:prompt+'12345678'},2001],[{mode:'native'},2001],
    [{mode:'frames',prompt:'@Image1 hi',refs:[{...data.refs[0],role:'firstFrame'}]},14]]){
    assert.equal((await run('quote',changes)).status,200);
    for(const route of ['validate','generate']){
      const result=await run(route,changes);
      assert.equal(result.status,400);
      assert.match(result.data.error,new RegExp(over+' characters'));
    }
  }
  assert.equal((await run('quote',{prompt:'@Image9'})).status,200);
  assert.match((await run('validate',{prompt:'@Image9'})).data.error,/Missing reference/);
  assert.equal(sent,1)
});
test('public catalog omits private adapter data and rejects unknown or conflicting providers',async t=>{
  const request=await fixture(t);
  const {data}=await request('/providers.json');
  assert.deepEqual(data.map(p=>p.id),['gengen','other']);
  assert.equal(data[0].secretInternalField,undefined);
  assert.equal((await request('/info','unknown')).status,400);
  assert.equal((await request('/quote','other',{provider:'gengen',model:'shared'})).status,400);
  assert.equal((await request('/quote','other',{model:'missing'})).status,400);
});
test('each provider has its own connection and can use identical model and task IDs',async t=>{
  const request=await fixture(t);
  const save=process.platform==='win32';
  assert.equal((await request('/connect',undefined,{key:'gengen-test',save})).status,200);
  assert.deepEqual((await request('/info','other')).data,{connected:false,saved:false});
  assert.equal((await request('/connect','other',{key:'other-test',save})).status,200);
  for(const provider of ['gengen','other']){
    assert.deepEqual((await request('/info',provider)).data,{connected:true,saved:save});
    assert.equal((await request('/status',provider,{model:'shared',id:'123'})).status,200);
  }
  await request('/disconnect','other');
  assert.deepEqual((await request('/info')).data,{connected:true,saved:save});
  assert.equal((await request('/balance','other')).status,400);
  assert.equal((await request('/balance')).status,200);
});
test('model-declared switches require deliberate opt-in across quote, validation and generation',async t=>{
  const request=await fixture(t);
  await request('/connect','other',{key:'other-test'});
  for(const lowModeration of [true,undefined,false,'true']){
  calls.length=0;
  const input={model:'alternate',estimate:1,lowModeration,options:{seed:4,enable_safety_checker:false}};
  for(const route of ['/quote','/validate','/generate'])assert.equal((await request(route,'other',input)).status,200);
  assert.deepEqual(calls.map(c=>c.stage),['quote','build','build','quote','generate']);
  for(const c of calls){
    assert.equal(c.id,'other');
    assert.deepEqual(c.input?.options||c.request,{seed:4,enable_safety_checker:lowModeration!==true,nsfw_checker:lowModeration!==true});
  }
  }
  assert.equal((await request('/quote','other',{model:'shared',lowModeration:true})).status,400);
  await request('/quote','other',{model:'shared',options:{seed:8}});
  assert.deepEqual(calls.at(-1).input.options,{seed:8});
});
