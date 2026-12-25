'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createMediaAdapter,parseForm,maxFormBytes}=require('./custom-media.cjs');
const {ResultArchive}=require('./results.cjs');

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const mp4=Buffer.from('000000206674797069736f6d00000200','hex');
const base='https://provider.invalid/api/v1',key='offline-fixture-only';
const local={kind:'image',role:'referenceImages'},remote={...local,url:'https://input.invalid/image.png'};
const models=[
  {id:'example/still',output:'image',modes:[{id:'generate',roles:[]},{id:'edit',roles:[{...local,id:local.role,min:1,max:16}]}],
    options:[{id:'quality',values:['auto','low','medium','high'],default:'auto'}],
    resolutions:['1024x1024','1024x1536'],lowModeration:true,promptMax:90},
  {id:'clip',output:'video',modes:[{id:'generate',roles:[{...local,id:local.role,min:0,max:1}]}],
    resolutions:['720x1280'],durations:[4,8,12]},
  {id:'basic',output:'image',modes:[{id:'generate',roles:[]}],resolutions:[],durations:[],options:[]}
];
const image={model:models[0].id,prompt:'a painting',mode:'generate',outputs:3};
const video={model:'clip',prompt:'a landscape',mode:'generate',duration:8};

function fixture(t,send=()=>assert.fail('Unexpected network request')){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'custom-media-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const results=new ResultArchive(temp);
  const calls=[];
  const config={id:'custom-test',name:'Fixture',baseUrl:base+'/',auth:'x-api-key',models,results,
    request:async(url,opts)=>{calls.push({url,...opts});return send(url,opts)}};
  return {...createMediaAdapter(config),calls,results,reload:()=>createMediaAdapter(config)};
}
async function form(input,files){
  const body=new FormData();
  body.append('input',JSON.stringify(input));
  for(const [i,bytes] of Object.entries(files))body.append('image'+i,new Blob([bytes]),'input.jpg');
  const data=new Response(body);
  return parseForm(await data.arrayBuffer(),data.headers.get('content-type'));
}
async function settled(provider,model,id){
  for(let i=0;i<200;i++){
    const result=await provider.poll(model,id,key);
    if(result.state!=='running')return result;
    await delay(10);
  }
  assert.fail('Image request remained pending.');
}

test('only declared parameters reach each request, with moderation opt-in',t=>{
  const {build}=fixture(t);
  assert.deepEqual(build({...image,model:'basic',lowModeration:true,options:{quality:'high'}}).params,
    {model:'basic',prompt:image.prompt,n:1});
  assert.deepEqual(build(image).params,{model:image.model,prompt:image.prompt,n:1,size:'1024x1024',quality:'auto'});
  assert.deepEqual(build({...image,lowModeration:true,resolution:'1024x1536',options:{quality:'high'}}).params,
    {model:image.model,prompt:image.prompt,n:1,size:'1024x1536',quality:'high',moderation:'low'});
  assert.deepEqual(build({...video,lowModeration:true}).params,
    {model:video.model,prompt:video.prompt,size:'720x1280',seconds:'8'});
  for(const input of [
    {...image,mode:'edit'}, {...image,refs:[remote]}, {...image,prompt:'Missing @image_1'},
    {...image,prompt:'x'.repeat(91)}, {...image,prompt:'  '}, {...image,resolution:'x'},
    {...image,outputs:5}, {...image,options:{quality:'max'}}, {...video,duration:99},
    {...video,refs:[remote,remote]}, {...video,refs:[{...local,url:'http://localhost/test'}]},
    {...video,refs:[{...local,url:'https://name:pass@host.invalid/'}]}
  ])assert.throws(()=>build(input));
});

test('a single generation archives inline image data and survives a provider reload',async t=>{
  const p=fixture(t,()=>({data:[{b64_json:png.toString('base64')}]}));
  const start=await p.generate(image.model,p.build(image),key);
  assert.equal(start.state,'running');
  const saved=await settled(p,image.model,start.id);
  assert.equal(saved.state,'succeeded');
  assert.match(saved.url,/^\/results\/[a-f0-9]{64}\.png$/);
  assert.equal(saved.localUrl,saved.url);
  assert.deepEqual(await p.reload().poll(image.model,start.id,key),saved);
  assert.equal((await p.results.check(['custom-test',image.model],start.id)).bytes,png.length);
  assert.equal(p.calls.length,1);
  const post=p.calls[0];
  assert.equal(post.method,'POST');
  assert.equal(post.url,base+'/images/generations');
  assert.equal(post.auth,'x-api-key');
  assert.equal(post.key,key);
  assert.equal(post.base,base);
  assert.equal(post.body.n,1);
});

test('mixed edit keeps upload index and prompt spacing. Download never receives credentials',async t=>{
  const output='https://cdn.invalid/asset.png?signature=temporary';
  const p=fixture(t,(url)=>url===output?new Response(png):{data:[{url:output}]});
  const source={...image,mode:'edit',prompt:'Use #image2,  then @Image1.',refs:[remote,local]};
  const parsed=await form(source,{1:png});
  const {id}=await p.generate(image.model,p.build(parsed),key);
  assert.equal((await settled(p,image.model,id)).state,'succeeded');
  const [post,download]=p.calls;
  assert.equal(post.url,base+'/images/edits');
  assert.equal(post.body.prompt,'Use Image 2,  then Image 1.');
  assert.deepEqual(post.body.images,[{image_url:remote.url},{image_url:'data:image/png;base64,'+png.toString('base64')}]);
  assert.equal(download.url,output);
  assert.equal(download.format,'media');
  for(const field of ['auth','key','base'])assert.equal(field in download,false);
});

test('edit with files only uses multipart image[] and checks file signatures',async t=>{
  const p=fixture(t,()=>({data:[{b64_json:png.toString('base64')}]}));
  const source={...image,mode:'edit',refs:[local,local]};
  assert.equal(p.maxFormBytes,maxFormBytes);
  await assert.rejects(form(source,{0:Buffer.from('fake')}),/PNG/);
  await assert.rejects(form(source,{0:png}),/image/i);
  const {id}=await p.generate(image.model,p.build(await form(source,{0:png,1:png})),key);
  assert.equal((await settled(p,image.model,id)).state,'succeeded');
  const [edit]=p.calls;
  assert.equal(edit.body.get('prompt'),image.prompt);
  assert.equal(edit.body.get('n'),'1');
  assert.equal(edit.body.getAll('image[]').length,2);
  assert.equal(edit.body.get('image[]').type,'image/png');
});

test('failed image calls stay failed without revealing upstream text or replaying charges',async t=>{
  const p=fixture(t,()=>{throw Object.assign(Error(key),{status:429})});
  const {id}=await p.generate(image.model,p.build(image),key);
  const job=await settled(p,image.model,id);
  assert.equal(job.state,'failed');
  assert.match(job.error,/429/);
  assert.ok(!job.error.includes(key));
  assert.deepEqual(await p.poll(image.model,id,key),job);
  assert.equal(p.calls.length,1);
});

test('video first frame as upload, content-only retry, archive reuse and safe task IDs',async t=>{
  const id='video_x-01',endpoint=base+'/videos/'+id;
  let attempts=0;
  const p=fixture(t,(url)=>{
    if(url===base+'/videos')return {id,status:'queued'};
    if(url===endpoint)return {id,status:'completed'};
    if(url===endpoint+'/content'){
      if(++attempts===1)throw Error('network issue');
      return new Response(mp4);
    }
    assert.fail('Unexpected route');
  });
  const input=await form({...video,refs:[local]},{0:png});
  assert.deepEqual(await p.generate(video.model,p.build(input),key),{id,state:'running'});
  const [{body}]=p.calls;
  assert.equal(body.get('input_reference').type,'image/png');
  assert.equal(body.get('seconds'),'8');
  assert.equal(body.get('size'),'720x1280');
  assert.equal(body.has('image[]'),false);
  await assert.rejects(p.poll(video.model,id,key),/download/);
  const saved=await p.reload().poll(video.model,id,key);
  assert.equal(saved.state,'succeeded');
  assert.match(saved.url,/^\/results\/[a-f0-9]{64}\.mp4$/);
  assert.deepEqual(await p.poll(video.model,id,key),saved);
  assert.equal(attempts,2);
  assert.equal(p.calls.filter(c=>c.method==='POST').length,1);
  assert.equal(p.calls.at(-1).format,'media');
  assert.equal(p.calls.at(-1).key,key);
  for(const task of ['../users','..','%2f','bad#id','?query','x/y',''])
    assert.throws(()=>p.validateTask(video.model,task));
  assert.throws(()=>p.validateTask(image.model,id));
});

test('video links use JSON, polling reports failed jobs and rejects mismatched task IDs',async t=>{
  const id='clip-2';
  const replies=[{id,status:'queued'},{id,status:'in_progress'},{id:'other',status:'completed'},{id,status:'failed'}];
  const p=fixture(t,()=>replies.shift());
  await p.generate(video.model,p.build({...video,refs:[remote]}),key);
  assert.deepEqual(p.calls[0].body.input_reference,{image_url:remote.url});
  assert.equal((await p.poll(video.model,id,key)).state,'running');
  await assert.rejects(p.poll(video.model,id,key),/different/);
  assert.equal((await p.poll(video.model,id,key)).state,'failed');
  assert.equal(p.calls.length,4);
});

test('rejects insecure or credentialed provider image links before fetching',async t=>{
  for(const url of ['http://cdn.invalid/one','https://admin:pass@cdn.invalid/two','https://cdn.invalid/out?key='+key]){
    const p=fixture(t,()=>({data:[{url}]}));
    const start=await p.generate(image.model,p.build(image),key);
    const job=await settled(p,image.model,start.id);
    assert.equal(job.state,'failed');
    assert.ok(!job.error.includes(key));
    assert.equal(p.calls.length,1);
  }
});

test('manual catalog tags preserve file positions, punctuation and whitespace on the wire',()=>{
  const {compatibleModels}=require('./compatible-models.cjs');
  for(const style of ['@image_1','@Image1','@image1']){
    const models=compatibleModels([], [{id:image.model,tagFormat:style,kind:'edit'}]);
    const {build}=createMediaAdapter({id:'custom-test',baseUrl:base,models});
    const input={...image,mode:'edit',prompt:'@Image2,  @image_1!\n#image2',refs:[remote,remote]};
    const prepared=build(input);
    const second=style.replace('1','2');
    assert.equal(prepared.params.prompt,second+',  '+style+'!\n'+second);
    assert.equal(input.prompt,'@Image2,  @image_1!\n#image2');
  }
});
