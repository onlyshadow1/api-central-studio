'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {models,build}=require('./wanapi-models.cjs');
const base={model:'w3.0-video-prime-pro',mode:'reference_to_video',prompt:'Pan slowly.'};
const image={role:'referenceImages',kind:'image',url:'https://cdn.example.org/frame.jpg'};
const video={role:'referenceVideos',kind:'video',url:'https://cdn.example.org/action.mp4',seconds:5.5};
const audio={role:'referenceAudios',kind:'audio',url:'https://cdn.example.org/music.wav'};
test('WanAPI exposes only the two native models with a configurable checker',()=>{
  assert.deepEqual(models.map(m=>m.id),['w3.0-video-prime-pro','w3.0-video-pro','wan3.0-video-prime','wan3.0-video']);
  for(const model of models){
    const pro=model.id.endsWith('-pro');
    assert.deepEqual(model.safetyFlags,pro?[]:['nsfw_checker']);
    for(const resolution of model.resolutions){
      const input={...base,model:model.id,mode:'text_to_video',resolution,options:{nsfw_checker:false}};
      assert.deepEqual(build(input),{resolution,ratio:'adaptive',duration:5,audio:true,prompt_extend:true,...(pro?{}:{nsfw_checker:true}),prompt:'Pan slowly.'});
      assert.equal(build({...input,lowModeration:true}).nsfw_checker,pro?undefined:false);
      assert.equal(build({...input,lowModeration:'true'}).nsfw_checker,pro?undefined:true);
    }
    assert.throws(()=>build({...base,model:model.id,resolution:model.id.endsWith('pro')?'720p':'4k'}),/resolution/);
  }
});
test('Standard filtering rejects documents and pages before billing but accepts image URLs',()=>{
  const api=require('./wanapi.cjs');
  for(const model of ['wan3.0-video','wan3.0-video-prime']){
    const input={...base,model,refs:[image]};
    assert.deepEqual(build(input).reference_images,[image.url]);
    for(const field of ['pageUrl','documentUrl']){
      const withLink={...input,[field]:'https://example.org/external'};
      assert.throws(()=>build(withLink),/standard filtering/);
      assert.throws(()=>api.quote(withLink),/standard filtering/);
      assert.equal(build({...withLink,lowModeration:true}).nsfw_checker,false);
    }
  }
});
test('WanAPI keeps multimodal references in tag order and maps editor settings to native fields',()=>{
  const second={...image,url:'https://cdn.example.org/second.jpg'};
  const body=build({...base,refs:[video,second,audio,image],duration:-1,ratio:'9:16',resolution:'4K',
    prompt:'@image_2 with @video_1 and @audio_1. @image_1 again.',options:{seed:'0',generateAudio:false,promptExtend:false},
    documentUrl:'https://example.org/story.pdf'});
  assert.deepEqual(body,{resolution:'4k',duration:-1,ratio:'9:16',audio:false,prompt_extend:false,seed:0,
    reference_images:[second.url,image.url],reference_videos:[video.url],reference_audios:[audio.url],
    file:'https://example.org/story.pdf',prompt:'Image 2 with Video 1 and Audio 1. Image 1 again.'});
  assert.equal(build({...base,prompt:'',pageUrl:'https://example.org'}).link,'https://example.org');
});
test('WanAPI accepts keyframes without text, prevents mixing input modes and unresolved mentions',()=>{
  const first={...image,role:'firstFrameImage'},last={...image,role:'lastFrameImage'};
  const input={...base,mode:'image_to_video',prompt:'',refs:[first,last]};
  assert.equal(build(input).first_frame,image.url);
  assert.equal(build(input).last_frame,image.url);
  for(const refs of [[first,first],[video],[]])assert.throws(()=>build({...input,refs}));
  assert.throws(()=>build({...input,pageUrl:'https://example.org'}));
  assert.throws(()=>build({...base,documentUrl:image.url,pageUrl:image.url}));
  for(const prompt of ['@image_removed','@video_2','@audio_1','@image_0']){
    assert.throws(()=>build({...base,prompt,refs:[video,image]}),/missing reference/);
  }
});
test('WanAPI checks clip and combined durations, media caps, public links and settings before submission',()=>{
  assert.equal(build({...base,refs:[{...video,seconds:15}],duration:15}).duration,15);
  for(const refs of [[video,video,video],[{...video,seconds:0.5}],[{...video,seconds:16}],
    Array(11).fill(image),Array(6).fill(audio),Array(6).fill({...video,seconds:1})]){
    assert.throws(()=>build({...base,refs}));
  }
  assert.throws(()=>build({...base,refs:[video],duration:25}),/combined/);
  for(const url of ['http://127.0.0.1','http://[::1]','http://192.168.1.1','https://user:pass@host.com','data:image/jpeg;base64,xxx']){
    assert.throws(()=>build({...base,refs:[{...image,url}]}),/public/);
  }
  for(const patch of [{duration:31},{duration:1},{prompt:''},{prompt:'a'.repeat(20001)},{ratio:'5:1'},
    {options:{seed:2147483648}},{options:{generateAudio:'false'}},{model:'unknown'}]){
    assert.throws(()=>build({...base,...patch}));
  }
});
