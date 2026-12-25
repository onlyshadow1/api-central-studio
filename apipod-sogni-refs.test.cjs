'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const pod=require('./apipod.cjs'),sogni=require('./sogni.cjs');
const {move}=require('./public/reference-order.js');
const {resolve}=require('./public/model-preferences.js');

// Exercise the provider-facing payloads with distinct files, without network access or accounts.
const ref=(kind,file,role='reference'+kind[0].toUpperCase()+kind.slice(1)+'s')=>
  ({kind,role,url:'https://example.org/'+file,seconds:3});
const image=(file,role)=>ref('image',file,role);
function request(provider,id,prompt,refs,options={}){
  const model=provider.models.find(m=>m.id===id);
  const input={...resolve({options},model),provider:provider.id,model:id,prompt,refs};
  const before=structuredClone(input);
  const body=provider.build(input);
  assert.deepEqual(input,before,'Binding must not change the draft');
  return body;
}

test('APIPod Wan numbers interleaved media by kind independently of mention order',()=>{
  const a=image('a.jpg'),b=image('b.jpg'),v=ref('video','clip.mp4'),s=ref('audio','song.wav');
  const body=request(pod,'wan3.0-spicy-r2v','Move #Image2 like @ video one. Match @image1 to #audio_1. Repeat @IMAGE_2.',[a,v,s,b]);
  assert.equal(body.prompt,'Move @Image2 like @Video1. Match @Image1 to @Audio1. Repeat @Image2.');
  assert.deepEqual(body.image_urls,[a.url,b.url]);
  assert.deepEqual(body.video_urls,[v.url]);
  assert.deepEqual(body.audio_urls,[s.url]);
});

test('APIPod preserves the file bytes behind a mention after moving two identically named images',async t=>{
  const uploads=new Map(),key='sk-offline-only';
  let posted;
  t.mock.method(global,'fetch',async(url,{body})=>{
    if(url.endsWith('/uploads')){
      const link='https://example.org/'+uploads.size+'.jpg';
      uploads.set(link,Buffer.from(await body.get('file').arrayBuffer()));
      return Response.json({data:{url:link}});
    }
    posted=JSON.parse(body);
    return Response.json({data:{task_id:'offline',status:'pending'}});
  });
  const files=[Buffer.from('sky'),Buffer.from('trees')],refs=[];
  for(const bytes of files){
    const url=await pod.upload(key,bytes,'same.jpg','image/jpeg');
    refs.push({...image('same.jpg'),url});
  }
  const moved=move(refs,'#image1 behind @image two',0,1,true);
  const model='wan3.0-r2v';
  await pod.generate(model,request(pod,model,moved.prompt,moved.refs),key);
  assert.equal(posted.prompt,'@Image2 behind @Image1');
  assert.deepEqual(posted.image_urls.map(url=>uploads.get(url)),[files[1],files[0]]);
});

test('APIPod maps numbered image mentions to the actual first and last frame fields',()=>{
  const start=image('start.jpg','firstFrame'),end=image('end.jpg','lastFrame');
  const body=request(pod,'happywan-i2v','Use #Image2 then @image1.',[end,start]);
  assert.equal(body.first_frame_image,start.url);
  assert.equal(body.last_frame_image,end.url);
  assert.match(body.prompt,/first[ _]frame.*last[ _]frame/i);
});

test('Kling keeps the keyframe number local to keyframe_urls',()=>{
  const a=image('a.jpg'),b=image('b.jpg');
  const mid1=image('detail.jpg','pod_keyframe_urls'),mid2=image('wide.jpg','pod_keyframe_urls');
  const body=request(pod,'kling-4.0-i2v','#image1, @image3, @image4, #Image2',[a,b,mid1,mid2]);
  assert.deepEqual(body.image_urls,[a.url,b.url]);
  assert.deepEqual(body.keyframe_urls,[mid1.url,mid2.url]);
  assert.equal(body.prompt,'@first_frame, @keyframe_1, @keyframe_2, @last_frame');
});

test('MiniMax keeps the target audio separate from numbered reference audio',()=>{
  const target=ref('audio','voice.wav','pod_target_audio_url'),music=ref('audio','music.wav');
  const body=request(pod,'minimax-h3-max-r2v','#audio2 with @ audio one',[target,music]);
  assert.equal(body.prompt,'Audio 1 with Target audio');
  assert.deepEqual(body.audio_urls,[music.url]);
  assert.equal(body.target_audio_url,target.url);
});

test('APIPod blocks options that would discard the tagged prompt or reference',()=>{
  const refs=[image('subject.jpg')];
  for(const [id,options] of [
    ['seedance-2.5-draft',{pod_draft_task_id:'existing'}],
    ['gpt-image-2.6-flare',{pod_output_format:'svg'}],
    ['kling-3.0-i2v',{pod_multi_shot:true}]
  ])assert.throws(()=>request(pod,id,'Use #image1',refs,options),/reference|shot|draft|raster/i,id);
});

test('Sogni uses attachment order for both local and linked context images',()=>{
  const a={...image('a.png'),url:'sogni-local:77e828d2-2662-4476-8840-05e352ef31e0'},b=image('b.png');
  for(const model of ['seedream-5-5','gpt-image-2']){
    const body=request(sogni,model,'#Image2 in @ image one',[a,b],{sogniStyle:'Palette from #image_2'});
    assert.deepEqual(body.contextImages,[a.url,b.url]);
    assert.equal(body.positivePrompt,'Image 2 in Image 1');
    if(model==='seedream-5-5')assert.equal(body.stylePrompt,'Palette from Image 2');
  }
});

test('Sogni SAM3 binds the single starting image in its segmentation prompt',()=>{
  const a=image('a.jpg');
  const body=request(sogni,'sam3_image_segment_bf16','Tree in #image1',[a]);
  assert.equal(body.startingImage,a.url);
  assert.equal(body.sam3Prompt.text,'Tree in Image 1');
  assert.equal(body.positivePrompt,'');
});

test('Neither provider silently sends a missing reference as literal text',()=>{
  for(const [provider,id] of [[pod,'wan3.0-spicy-r2v'],[pod,'gpt-image-2'],[sogni,'seedream-5-5'],[sogni,'gpt-image-2']]){
    const refs=[image('only.jpg')];
    for(const prompt of ['#Image2','@ video one','#Audio1','#image0','@image_removed'])
      assert.throws(()=>request(provider,id,prompt,refs),/missing|reference|attach|support/i,id+' '+prompt);
  }
});
