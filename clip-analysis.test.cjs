'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {scan,frame,summarize,empty,poster}=require('./public/clip-analysis.js');

// Artificial frames only. No media, stored accounts or network required.
function photo({position=0,lift=0,cut=false}={}){
  const pixels=new Uint8ClampedArray(16*16*4);
  for(let i=0;i<256;i++){
    const x=i%16,y=i>>4;
    const level=(x<8?48:176)+lift;
    const rgb=cut?(y<8?[3,243,230]:[215,1,16]):[level,level,level];
    if(y<4&&x>=position&&x<position+3)rgb[0]=rgb[1]=rgb[2]=240;
    pixels.set([...rgb,255],i*4)
  }
  return pixels
}
function analyze(changes=()=>({}),n=20,step=.25){
  const samples=Array.from({length:n},(_,i)=>frame((i+.5)*step,photo(changes(i))));
  return summarize(samples,empty(n*step,1080,1920))
}
test('a still clip with a lighting change has no invented beats',()=>{
  const a=analyze(i=>({lift:i>10?21:0}));
  assert.equal(a.activity,'low');
  assert.deepEqual(a.peaks,[]);
  assert.deepEqual(a.cuts,[]);
  assert.equal(a.direction,'');
  assert.ok(Math.abs(a.representativeTime-2.5)<.5)
});
test('transient subject movement yields spaced timing cues only',()=>{
  const a=analyze(i=>({position:i>=4&&i<14?4:0}));
  assert.deepEqual(a.peaks,[1,3.5]);
  assert.equal(a.confidence,'high');
  assert.equal(a.direction,'Use 1.0s, 3.5s as loose timing cues. Vary the lead-in and release on the second take.');
  assert.deepEqual(a.cuts,[])
});
test('isolated scene changes and brief flashes do not produce motion cues',()=>{
  const transition=analyze(i=>({cut:i>=10}));
  assert.deepEqual(transition.cuts,[2.5]);
  assert.deepEqual(transition.peaks,[]);
  const flash=analyze(i=>({cut:i===10}));
  assert.deepEqual(flash.peaks,[]);
  assert.deepEqual(flash.cuts,[]);
  assert.equal(flash.direction,'')
});
test('sparse samples do not dictate timing',()=>{
  const a=analyze(i=>({position:i>=4&&i<14?4:0}),20,2);
  assert.equal(a.confidence,'low');
  assert.deepEqual(a.peaks,[]);
  assert.equal(a.direction,'')
});

function decoder(t,scenario={}){
  const data={releases:0,paused:false,detached:false,frames:0,loads:0};
  const video=Object.assign(new EventTarget(),{
    videoWidth:720,videoHeight:1280,duration:scenario.duration||6,readyState:2,
    pause(){data.paused=true},removeAttribute(name){data.detached=name==='src'},load(){data.loads++}
  });
  Object.defineProperties(video,{
    src:{set(){queueMicrotask(()=>video.dispatchEvent(new Event('loadedmetadata')))}},
    currentTime:{set(){queueMicrotask(()=>{
      if(scenario.abort)return scenario.abort.abort();
      video.dispatchEvent(new Event(scenario.decodeError?'error':'seeked'))
    })}}
  });
  const canvas={getContext(){return {drawImage(){data.frames++},getImageData(){return {data:photo()}}}}};
  const original=global.document;
  let primary=true;
  global.document={createElement(tag){
    if(tag==='video')return video;
    if(!primary&&scenario.poster)return scenario.poster;
    primary=false;return canvas
  }};
  t.mock.method(URL,'createObjectURL',()=> 'blob:local');
  t.mock.method(URL,'revokeObjectURL',()=>{data.releases++});
  t.after(()=>{if(original===undefined)delete global.document;else global.document=original});
  return {data,video,canvas}
}
const clip=new Blob(['fixture'],{type:'video/mp4'});
test('the browser scan bounds frame decoding and cleans up local resources',async t=>{
  const {data,canvas,video}=decoder(t,{duration:12});
  const info=await scan(clip);
  assert.equal(info.width,720);assert.equal(info.height,1280);
  assert.equal(info.duration,12);assert.equal(info.sampleCount,28);
  assert.equal(info.activity,'low');
  assert.equal(data.frames,28);assert.equal(canvas.width,0);
  assert.ok(video.muted&&video.playsInline);
  assert.ok(data.paused&&data.detached&&data.loads===1&&data.releases===1)
});
test('the local poster reuses the first sample and is kept separate from timing metadata',async t=>{
  const file=new Blob(['poster-test'],{type:'video/mp4'});
  const image=new Blob(['thumbnail'],{type:'image/jpeg'});
  let captures=0,dimensions;
  const preview={
    getContext(){return {drawImage(){captures++}}},
    toBlob(done,type){dimensions=[this.width,this.height,type];queueMicrotask(()=>done(image))}
  };
  const {data}=decoder(t,{poster:preview});
  const result=await scan(file);
  assert.equal(await poster(file),image);
  assert.equal(poster(clip),undefined);
  assert.deepEqual(dimensions,[405,720,'image/jpeg']);
  assert.equal(captures,1);
  assert.equal(data.frames,result.sampleCount);
  assert.equal(preview.width,0);
  assert.equal(Object.hasOwn(result,'poster'),false)
});
test('cancelling while seeking stops analysis and frees the video URL',async t=>{
  const abort=new AbortController();
  const {data}=decoder(t,{abort});
  assert.deepEqual(await scan(clip,{signal:abort.signal}),empty(6,720,1280));
  assert.deepEqual(await scan(clip,{signal:abort.signal}),empty());
  assert.equal(data.releases,1);assert.equal(data.frames,0)
});
test('decoder failures return just metadata and no unsupported instructions',async t=>{
  const {data}=decoder(t,{decodeError:true});
  assert.deepEqual(await scan(clip),empty(6,720,1280));
  assert.equal(data.releases,1)
});
test('URLs, empty files and overly long clips are not sampled',async t=>{
  const {data}=decoder(t,{duration:500});
  assert.deepEqual(await scan('https://example.invalid/a.mp4'),empty());
  assert.deepEqual(await scan(new Blob()),empty());
  assert.deepEqual(await scan(clip),empty(500,720,1280));
  assert.equal(data.releases,1);assert.equal(data.frames,0)
});
