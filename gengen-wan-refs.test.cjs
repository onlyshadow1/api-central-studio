'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const gengen=require('./gengen.cjs'),wanapi=require('./wanapi.cjs');
const order=require('./public/reference-order.js');

const image=(name,role='referenceImages')=>({kind:'image',role,url:'https://cdn.example.org/'+name+'.png'});
const video=(name,role='referenceVideos')=>({kind:'video',role,seconds:4,url:'https://cdn.example.org/'+name+'.mov'});
const a=image('subject'),b=image('background'),motion=video('motion');
const sound={kind:'audio',role:'referenceAudios',seconds:4,url:'https://cdn.example.org/theme.wav'};
const mixed=[a,motion,sound,b];
const prompt='@Image2 follows @ video one with #image1 and @audio_1. Repeat @image_2.';
const expected='Image 2 follows Video 1 with Image 1 and Audio 1. Repeat Image 2.';

function build(provider,model,mode,refs,prompt){
  return provider.build({model,mode,refs,prompt});
}

test('GenGen references follow uploaded bytes after a drag, including files with identical names',async t=>{
  const uploads=new Map();
  let body;
  t.mock.method(global,'fetch',async(url,options)=>{
    if(url==='https://gengen.farm/v1/uploads'){
      return Response.json({uploadUrl:'https://upload.example.org/'+uploads.size});
    }
    if(options.method==='PUT'){
      const hosted='https://cdn.example.org'+new URL(url).pathname+'.png';
      uploads.set(hosted,options.body);
      return Response.json({metadata:{url:hosted}});
    }
    body=JSON.parse(options.body);
    return Response.json({id:'offline:one',status:'pending'});
  });
  const files=[Buffer.from('portrait'),Buffer.from('backdrop')],refs=[];
  for(const bytes of files){
    const url=await gengen.upload('offline-only',bytes,'photo.png','image/png');
    refs.push({...a,url});
  }
  const moved=order.move(refs,'@Image1 on #image2',0,1,true);
  const request=build(gengen,'wan-3.0','reference_to_video',moved.refs,moved.prompt);
  await gengen.generate('wan-3.0',request,'offline-only');
  assert.equal(body.prompt,'Image 2 on Image 1');
  assert.deepEqual(body.assets.referenceImages.map(url=>uploads.get(url)),[files[1],files[0]]);
});

// Capture the exact JSON posted by the real adapters, with no accounts or network.
for(const [provider,model] of [
  [gengen,'wan-3.0'],[gengen,'happywan'],[wanapi,'wan3.0-video'],[wanapi,'happywan'],[wanapi,'seedance-2-5']
])test(provider.id+' '+model+' binds repeated aliases to submitted media in file order',async t=>{
  const calls=[];
  t.mock.method(global,'fetch',async(url,options)=>{
    calls.push(JSON.parse(options.body));
    const task={id:'offline_task',status:'pending'};
    return Response.json(model==='wan3.0-video'?{task_info:task}:task);
  });
  const request=build(provider,model,'reference_to_video',mixed,prompt);
  await provider.generate(model,request,'offline-only');
  assert.equal(calls.length,1);
  const [body]=calls;
  assert.equal(body.prompt,expected);
  if(provider===gengen){
    assert.deepEqual(body.assets,{referenceImages:[a.url,b.url],referenceVideos:[motion.url],referenceAudios:[sound.url]});
  }else if(model==='seedance-2-5'){
    assert.deepEqual(body.inputReferences,[
      {type:'url',url:a.url,mediaType:'image/png'},
      {type:'url',url:motion.url,mediaType:'video/quicktime'},
      {type:'url',url:b.url,mediaType:'image/png'}
    ]);
    assert.deepEqual(body.providerOptions.bytedance.referenceAudio,[sound.url]);
  }else{
    assert.deepEqual(body.reference_images,[a.url,b.url]);
    assert.deepEqual(body.reference_videos,[motion.url]);
    assert.deepEqual(body.reference_audios,[sound.url]);
  }
});

test('Kling 4.0 uses the native IDs of each role even with interleaved frames and references',()=>{
  const first=image('start','firstFrameImage'),last=image('end','lastFrameImage');
  const mid1=image('turn','middleFrameImages'),mid2=image('stop','middleFrameImages');
  const source=video('source','sourceVideo');
  const {body}=build(gengen,'kling-4.0','omni_video',[first,a,source,mid1,mid2,last,motion],
    '@Image1 #image2 @video1 @image_3 @image4 @image5 #video2');
  assert.equal(body.prompt,'@firstFrame1 @image1 @sourceVideo1 @middleFrame1 @middleFrame2 @lastFrame1 @video1');
  assert.deepEqual(body.assets,{
    firstFrameImage:first.url,lastFrameImage:last.url,middleFrameImages:[mid1.url,mid2.url],
    referenceImages:[a.url],referenceVideos:[motion.url],sourceVideo:source.url
  });
});

test('GenGen Seedance distinguishes the edit source from the first video reference',()=>{
  const source=video('source','sourceVideo');
  const {body}=build(gengen,'dreamina-seedance-2-5-260628','video_modify',[source,motion],'Edit @video1 using #video2.');
  assert.match(body.prompt,/^Edit source video using Video 1\.$/i);
  assert.deepEqual(body.assets,{sourceVideo:source.url,referenceVideos:[motion.url]});
});

test('First and last frame mentions match the actual keyframe fields',()=>{
  const first=image('start','firstFrameImage'),last=image('end','lastFrameImage');
  for(const [provider,model] of [[gengen,'wan-3.0'],[wanapi,'wan3.0-video'],[wanapi,'seedance-2-5']]){
    const req=build(provider,model,'image_to_video',[first,last],'From @Image1 to #image2.');
    const body=req.body||req;
    assert.match(body.prompt,/^From first frame to last frame\.$/i);
    if(provider===gengen)assert.deepEqual(body.assets,{firstFrameImage:first.url,lastFrameImage:last.url});
    else if(model==='seedance-2-5')assert.deepEqual(body.frameImages,[
      {frameType:'first_frame',image:first.url},{frameType:'last_frame',image:last.url}
    ]);
    else assert.deepEqual([body.first_frame,body.last_frame],[first.url,last.url]);
  }
});

test('Image edits and image-guided videos keep uploaded order independently of mention order',()=>{
  for(const [provider,model,mode] of [
    [gengen,'gpt-image-2','image_edit'],[gengen,'happyhorse-1.1','reference_to_video'],
    [wanapi,'seedream-5-0-pro','reference_to_image'],[wanapi,'muse-video','reference_to_video']
  ]){
    const req=build(provider,model,mode,[b,a],'@image2 on #image1');
    const body=req.body||req;
    assert.equal(body.prompt,model==='happyhorse-1.1'?'[Image 2] on [Image 1]':'Image 2 on Image 1');
    assert.deepEqual(body.assets?.referenceImages||body.image||body.image_urls,[b.url,a.url]);
  }
});

test('Provider formatting leaves email addresses and reference-looking URLs untouched',()=>{
  const text='See team@image_4.example or https://example.org/@video_7 for ';
  for(const [provider,model] of [
    [gengen,'wan-3.0'],[gengen,'happywan'],[wanapi,'wan3.0-video'],[wanapi,'happywan']
  ]){
    const req=build(provider,model,'reference_to_video',[a],text+'@image_1');
    assert.equal((req.body||req).prompt,text+'Image 1');
  }
});

test('Missing, unsupported and discarded references cannot reach submission',()=>{
  for(const [provider,model] of [[gengen,'wan-3.0'],[wanapi,'wan3.0-video']]){
    for(const tag of ['#image2','@ video one','@image_removed','@image0']){
      assert.throws(()=>build(provider,model,'reference_to_video',[a],tag));
    }
    assert.throws(()=>build(provider,model,'text_to_video',[],'Animate @Image1'));
  }
  assert.throws(()=>build(gengen,'wan-face-swap','face_swap',[image('target','targetImage'),image('face','faceImage')],'Use @Image1'));
});
