'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {list,prepare}=require('./public/character-models.js');
const {buildRequest}=require('./reference-bindings.cjs');
const {resolvePrompt}=require('./public/reference-labels.js');
const providers=['apipod','gengen','wanapi','sogni'].map(n=>require('./'+n+'.cjs')).concat(require('./openai.cjs').createOpenAI({}));
const file=(name,type='')=>new File(['Local fixture'],name,{type});
const images=['identity.png','profile.jpg','outfit.jpeg','scene.webp'].map(name=>file(name));
const source={file:file('source.mp4'),kind:'video',seconds:8.6,width:1080,height:1920};
const still={file:file('source.jpg'),kind:'image',width:1600,height:900};
const prompt='Use @Video1 for motion. Identity from @Image1 and @Image2. Wear @Image3 in @Image4.';
const video=list(providers),photo=list(providers,'image');
const wan=video[0],openai=photo.find(c=>c.provider.id==='openai');
const render=(entry,data={})=>prepare(entry,{source,images,prompt,...data});
function build(entry,draft){
 const {settings,prompt,refs}=draft;
 const linked=refs.map(r=>({...r,url:'https://fixture.invalid/'+r.name}));
 return buildRequest(entry.provider,entry.spec,{...settings,prompt,refs:linked});
}

test('local-file choices exclude missing required roles, URL-only services and incompatible model families',()=>{
 assert.equal(wan.spec.id,'wan3.0-pro-spicy-r2v');
 assert.equal(wan.mode.id,'reference_to_video');
 assert.ok(wan.spicy&&!wan.low);
 assert.ok(video.some(c=>c.spec.id==='wan3.0-r2v'&&!c.spicy));
 assert.ok(photo.some(c=>c.provider.id==='sogni'));
 const all=[...video,...photo];
 assert.equal(new Set(all.map(c=>c.id)).size,all.length);
 assert.equal(new Set(video.map(c=>c.label)).size,video.length);
 assert.equal(new Set(photo.map(c=>c.label)).size,photo.length);
 const duplicates=video.filter(c=>/^seedance-2\.5(-x)?-r2v$/.test(c.spec.id));
 assert.equal(duplicates.length,2);
 assert.ok(duplicates.every(c=>c.label.includes(c.spec.id)));
 assert.ok(!wan.label.includes(wan.spec.id));
 assert.ok(all.every(c=>c.provider.models.includes(c.spec)&&c.spec.modes.includes(c.mode)&&c.mode.roles.includes(c.imageRole)));
 assert.ok(!all.some(c=>c.provider.id==='wanapi'||c.spec.id.includes('extend')||c.spec.id.includes('avatar')));
 const blocked=[{...wan.mode,roles:[wan.videoRole,{...wan.imageRole,urlOnly:true}]},
   {...wan.mode,roles:[wan.videoRole,wan.imageRole,{id:'start',kind:'image',min:1,max:1}]}];
 assert.deepEqual(list([{...wan.provider,models:[{...wan.spec,modes:blocked}]}]),[]);
});

test('APIPod Wan Prime Pro Spicy R2V is searchable and sends the selected reference files with native labels',()=>{
 const {matchesSearch}=require('./public/catalog.js');
 const entry=video.find(x=>x.id==='apipod/wan3.0-prime-pro-spicy-r2v/reference_to_video');
 assert.ok(entry&&entry.spicy);
 for(const q of ['Wan Prime Pro Spicy reference video','Prime Pro R2V','wan3.0-prime-pro-spicy-r2v','vídeo referência Prime Pro']){
   assert.equal(matchesSearch(entry.spec,q,entry.label),true,q);
   assert.equal(matchesSearch(wan.spec,q,wan.label),false,q)
 }
 assert.deepEqual(entry.spec.resolutions,['1080P','2K','4K']);
 assert.equal(entry.imageRole.max,10);assert.equal(entry.videoRole.max,5);
 const body=build(entry,render(entry));
 assert.equal(body.model,'wan3.0-prime-pro-spicy-r2v');
 assert.equal(body.prompt,prompt);
 assert.equal(body.enable_safety_checker,true);
 assert.deepEqual(body.video_urls,['https://fixture.invalid/source.mp4']);
 assert.deepEqual(body.image_urls,images.map(f=>'https://fixture.invalid/'+f.name));
});

test('request builders honor explicit prompt and reference controls on supporting routes only',()=>{
 const byId=id=>video.find(c=>c.spec.id===id);
 const request=id=>build(byId(id),render(byId(id)));
 assert.equal(request('minimax-h3-max-r2v').prompt_expansion_mode,'disabled');
 assert.equal(request('minimax-h3-lite').context_ir_enabled,false);
 assert.equal(request('happywan').reference_task_type,'reference');
 assert.equal(request('happywan-prime').reference_task_type,'reference');
 assert.equal(request('happywan-edit').reference_task_type,undefined);
 assert.equal(request('wan3.0-pro-spicy-r2v').prompt_expansion_mode,undefined);
 const qwen=photo.find(c=>c.spec.id==='qwen-image-2.1-pro');
 const b=build(qwen,prepare(qwen,{source:still,images,prompt:'Keep @Image1 and use the person in @Image2.'}));
 assert.equal(b.prompt_extend,false);
 assert.equal(b.prompt_extend_mode,'direct');
 const h3=byId('minimax-h3-max-r2v');
 const options=h3.spec.options.map(o=>o.id==='pod_prompt_expansion_mode'?{...o,values:['balanced','quality']}:o);
 const [revised]=list([{...h3.provider,models:[{...h3.spec,options}]}]);
 assert.equal(render(revised).settings.options.pod_prompt_expansion_mode,'balanced');
});

test('draft preserves native Wan tags, original File objects, upload MIME and request order',()=>{
 const draft=render(wan,{low:true});
 assert.equal(draft.settings.lowModeration,undefined);
 assert.deepEqual(draft.refs.map(r=>r.mime),['video/mp4','image/png','image/jpeg','image/jpeg','image/webp']);
 assert.equal(draft.refs[0].seconds,8.6);
 assert.equal(draft.refs[0].file,source.file);
 assert.equal(draft.refs[3].file,images[2]);
 assert.ok(!draft.refs.some(r=>r.url||r.preview));
 const b=build(wan,draft);
 assert.equal(b.duration,9);assert.equal(b.resolution,'1080P');assert.equal(b.aspect_ratio,'9:16');
 assert.equal(b.prompt,prompt);assert.equal(b.generate_audio,false);assert.equal(b.prompt_extend,false);
 assert.deepEqual(b.video_urls,['https://fixture.invalid/source.mp4']);
 assert.deepEqual(b.image_urls,images.map(f=>'https://fixture.invalid/'+f.name));
});

test('clip length is validated independently of output duration',()=>{
 for(const seconds of [0.5,15.1])assert.throws(()=>render(wan,{source:{...source,seconds}}),/1–15/);
 for(const seconds of [NaN,0,undefined])assert.throws(()=>render(wan,{source:{...source,seconds}}),/length/);
 const short=render(wan,{source:{...source,seconds:1}});
 assert.equal(short.refs[0].seconds,1);assert.equal(short.settings.duration,2);
 assert.equal(render(wan,{source:{...source,seconds:15}}).settings.duration,15);
 const seedance=video.find(c=>c.spec.id==='seedance-2.5-r2v');
 const long=render(seedance,{source:{...source,seconds:20,width:1920,height:1080}});
 assert.equal(long.settings.duration,20);assert.equal(long.settings.ratio,'16:9');
 assert.equal(long.refs[0].seconds,20);assert.match(long.prompt,/@video_1/);
 assert.equal(build(seedance,long).video_urls.length,1);
});

test('photo edit places the source at @Image1, respects the horizontal ratio, and permits explicit supported controls',()=>{
 const options={source:still,images,prompt:'Preserve @Image1, use @Image2, @Image3, @Image4 and @Image5.'};
 const draft=prepare(openai,options);
 assert.equal(draft.refs[0].file,still.file);assert.equal(draft.refs[4].file,images[3]);
 assert.match(draft.prompt,/@image1/);assert.equal(draft.settings.ratio,'16:9');
 assert.equal(draft.settings.lowModeration,undefined);
 assert.equal(prepare(openai,{...options,low:true}).settings.lowModeration,true);
 assert.throws(()=>prepare(openai,{...options,prompt:'@Video1'}),/Missing reference/);
 assert.throws(()=>prepare(openai,{...options,source}),/compatible model/);
});

test('reject mismatches and stale model settings before opening any draft',()=>{
 assert.throws(()=>render(wan,{images:[]}),/Missing reference/);
 assert.throws(()=>render(wan,{prompt:'@Video2'}),/Missing reference/);
 assert.throws(()=>render(wan,{images:Array(11).fill(images[0])}),/up to 10/);
 assert.throws(()=>render(wan,{prompt:'x'.repeat(20001)}),/Shorten/);
 assert.throws(()=>render(wan,{source:{...source,file:file('not.mp4','image/png')}}),/MP4/);
 assert.throws(()=>render(wan,{images:[file('bad.svg')]}),/PNG/);
 assert.throws(()=>render(wan,{images:[new File([],'empty.png')]}),/nonempty/);
 const small={...wan.imageRole,maxBytes:4};
 const variant={...wan.spec,modes:[{...wan.mode,roles:[small,wan.videoRole]}]};
 const provider={...wan.provider,models:[variant]};
 const entry=list([provider])[0];
 assert.throws(()=>render(entry),/exceeds/);
 provider.models=[];
 assert.throws(()=>render(entry),/no longer available/);
});

test('every bundled Character Lab route sends the resolved prompt and the corresponding ordered files',()=>{
 for(const entry of [...video,...photo]){
   const clip=!!entry.videoRole;
   // Mention the second picture first, then repeat it. Neither case may
   // change the attachment order or duplicate an uploaded file.
   const prompt=clip?'@Image2 follows @Video1. Use @Image1 and @Image2.':'Use @Image2 in @Image1. Preserve @Image2.';
   const cards=images.slice(0,clip?2:1);
   const draft=prepare(entry,{source:clip?source:still,images:cards,prompt});
   assert.equal(draft.settings.outputs,1,entry.id);
   assert.equal(draft.settings.mode,entry.mode.id,entry.id);
   assert.equal(draft.refs.length,clip?3:2,entry.id);
   const result=resolvePrompt(entry.provider.id,entry.spec,{...draft,mode:entry.mode.id});
   assert.ok(result.prompt.length<=result.max,entry.id);
   const url=f=>'https://fixture.invalid/'+f.name;
   const refs=draft.refs.map(({file,...ref})=>({...ref,url:url(file)}));
   const request=buildRequest(entry.provider,entry.spec,{...draft.settings,prompt:draft.prompt,refs});
   const body=request.body??request;
   assert.equal(body.prompt??body.positivePrompt??body.params?.prompt,result.prompt,entry.id);
   const expected=(clip?cards:[still.file,...cards]).map(url);
   const attached=body.image_urls??body.assets?.referenceImages??body.contextImages??body.images;
   assert.deepEqual(attached,expected,entry.id);
   if(entry.videoRole?.id==='sourceVideo')assert.equal(body.assets.sourceVideo,url(source.file),entry.id);
   else if(clip)assert.deepEqual(body.video_urls??body.assets?.referenceVideos,[url(source.file)],entry.id);
   assert.throws(()=>buildRequest(entry.provider,entry.spec,{...draft.settings,prompt:draft.prompt,refs:refs.slice(0,-1)}),/missing reference/i,entry.id);
 }
});

test('the default Character Lab transport attaches the exact bytes for each source, character, outfit and scene tag',async t=>{
 const {provider,spec}=wan;
 const uploads=new Map(),posts=[],key='sk-offline-only';
 t.mock.method(global,'fetch',async(url,{body})=>{
   if(url.endsWith('/uploads')){
     const file=body.get('file'),link='https://fixture.invalid/'+uploads.size;
     uploads.set(link,{type:file.type,bytes:await file.text()});
     return Response.json({data:{url:link}});
   }
   posts.push(JSON.parse(body));
   return Response.json({data:{task_id:'offline',status:'pending'}});
 });
 const cards=['face','body','wardrobe','room'].map(bytes=>new File([bytes],'card.png'));
 const draft=render(wan,{images:cards});
 const refs=[];
 for(const {file,mime,name,kind,role,seconds} of draft.refs){
   const url=await provider.upload(key,Buffer.from(await file.arrayBuffer()),name,mime);
   refs.push({url,role,kind,seconds});
 }
 const request=buildRequest(provider,spec,{...draft.settings,prompt:draft.prompt,refs});
 await provider.generate(spec.id,request,key);
 assert.equal(posts.length,1);
 assert.equal(posts[0].prompt,prompt);
 assert.deepEqual(posts[0].video_urls.map(link=>uploads.get(link)),[{type:'video/mp4',bytes:'Local fixture'}]);
 assert.deepEqual(posts[0].image_urls.map(link=>uploads.get(link)),
   ['face','body','wardrobe','room'].map(bytes=>({type:'image/png',bytes})));
});
