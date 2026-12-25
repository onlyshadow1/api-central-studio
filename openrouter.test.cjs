'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {discover,createOpenRouter}=require('./openrouter.cjs');

const base='https://openrouter.ai/api/v1',key='sk-or-v1-synthetic-only';
const enumOf=(...values)=>({type:'enum',values});
const image={id:'openai/example',name:'Example',architecture:{input_modalities:['text','image']},
  supported_parameters:{aspect_ratio:enumOf('9:16','16:9'),resolution:enumOf('1K','2K'),
    output_format:enumOf('png','jpeg','gif'),background:enumOf('opaque','transparent'),
    quality:enumOf('high','medium'),input_references:{min:0,max:2},seed:{type:'boolean'}}};
const video={id:'example/movie',supported_frame_images:['first_frame','last_frame'],
  input_modalities:[{type:'text'},{type:'image'},{type:'video'},{type:'audio'}],
  output_modalities:[{type:'video',supported_parameters:{duration:enumOf(4,8),resolution:enumOf('720p','4K'),
    aspect_ratio:enumOf('16:9','9:16'),generate_audio:{type:'boolean'}}}],
  required_input_modalities:['text'],generate_audio:true,seed:true,
  pricing_skus:{duration_seconds_with_audio:'0.4',duration_seconds_without_audio:'0.2',duration_seconds_with_audio_4k:'0.6'}};
const ref=(role='referenceImages',kind='image')=>({role,kind,url:'https://example.org/'+kind});
const input={model:image.id,prompt:'Use @Image1, then #image_2.',refs:[ref(),{kind:'image',role:'referenceImages',file:new Blob(['x'],{type:'image/png'})}]};
const clip={model:video.id,mode:'frames',prompt:'Move from @Image1 to @Image2.',refs:[ref('firstFrame'),ref('lastFrame')],duration:8};
async function fixture({images=[image],videos=[video],credits,reply}={}){
  const calls=[],files=new Map();
  const request=async(url,opts)=>{
    calls.push({url,...opts});
    if(opts.key)assert.ok(url.startsWith(base+'/')&&opts.auth==='bearer'&&opts.key===key&&opts.base===base);
    switch(url.slice(base.length)){
      case '/key':return {data:{limit_remaining:4}};
      case '/credits':if(!credits)throw Error('Denied');return {data:credits};
      case '/images/models':return {data:images};
      case '/videos/models':return {data:videos};
      case '/images/models/openai/example/endpoints':
        return {id:image.id,endpoints:[{provider_slug:'openai',allowed_passthrough_parameters:['moderation'],
          pricing:[{unit:'image',billable:'output_image',cost_usd:0.02},{unit:'image',billable:'input_reference',cost_usd:0.01}]}]};
      default:if(reply)return reply(url,opts);throw Error('Unexpected mock request');
    }
  };
  const lookup=(scope,id)=>JSON.stringify([scope,id]);
  const results={
    check:async(scope,id)=>files.get(lookup(scope,id))??{},
    save:async(scope,id,fn,output)=>{
      const content=await (await fn()).text();
      const saved={url:'/results/mock',scope,output,content};
      files.set(lookup(scope,id),saved);
      return saved;
    }
  };
  const models=await discover(key,request);
  const api=createOpenRouter({id:'custom-test',models,results,request});
  return {api,models,calls,files};
}

test('OpenRouter respects prompt character caps in typed models and ignores token budgets',async()=>{
  const movie=structuredClone(video);
  movie.output_modalities[0].supported_parameters.prompt={type:'string',maxLength:25};
  const {models,api}=await fixture({images:[{...image,max_prompt_tokens:18,context_length:32}],videos:[movie]});
  assert.equal(models[0].promptMax,20000);
  assert.equal(models[1].promptMax,25);
  const data={...clip,prompt:'@Image1 to @Image2'};
  assert.equal(api.build(data).params.prompt,'First frame to Last frame');
  assert.throws(()=>api.build({...data,prompt:data.prompt+'!'}),/26 characters/);
});
test('Discovery verifies credentials, imports typed capabilities and excludes unsafe model IDs',async()=>{
  const {models,api,calls}=await fixture({images:[image,{id:'../private'},{id:'https://untrusted.example/x'},{id:'v/vector',
    supported_parameters:{output_format:enumOf('svg')}}],credits:{total_credits:12,total_usage:5}});
  assert.equal(calls[0].url,base+'/key');
  assert.equal(calls[0].key,key);
  assert.deepEqual(models.map(m=>m.id),[image.id,'v/vector',video.id]);
  assert.equal(models[1].unavailable,true);
  assert.equal(JSON.stringify(models).includes(key),false);
  assert.deepEqual(models[0].options.find(o=>o.id==='routerFormat').values,['png','jpeg']);
  assert.deepEqual(models[2].durations,[4,8]);
  assert.ok(models[0].lowModeration);
  assert.deepEqual(await api.balance(key),{usd:7,availableUsd:4,keyRemainingUsd:4});
  await assert.rejects(discover('invalid',async()=>assert.fail()),/OpenRouter API key/);
  await assert.rejects(discover(key,async()=>({data:{}})),/verify/);
});

test('Optional credit access and unsupported options do not block otherwise supported requests',async()=>{
  const {api,models,calls}=await fixture({videos:[{...video,output_modalities:[{type:'video',supported_parameters:{}}]}]});
  assert.deepEqual(await api.balance(key),{verified:true});
  assert.ok(!models[1].options.some(o=>o.id==='generateAudio'));
  assert.throws(()=>api.build({...input,refs:[ref(),ref(),ref()]}),/Too many/);
  assert.throws(()=>api.build({...input,refs:[ref()]}),/Missing reference/);
  assert.throws(()=>api.build({...input,options:{routerFormat:'gif'}}),/File format/);
  assert.throws(()=>api.build({...input,options:{routerBackground:'transparent',routerFormat:'jpeg'}}),/transparency/);
  assert.throws(()=>api.build({...clip,refs:[ref('lastFrame')],prompt:'animate'}),/First frame/);
  assert.throws(()=>api.validateTask(video.id,'../x'),/task/);
  assert.ok(!calls.some(c=>c.method==='POST'));
});

test('Image generation sends one approved request, preserves mixed references and archives locally',async()=>{
  const {api,calls,files}=await fixture({reply:async()=>({data:[{b64_json:'YWJj'}],usage:{cost:0.023}})});
  assert.equal((await api.quote({...input,outputs:2})).usd,0.08);
  assert.equal(api.build(input).params.provider,undefined);
  const job=await api.generate(image.id,api.build({...input,lowModeration:true}),key);
  await new Promise(resolve=>setImmediate(resolve));
  const done=await api.poll(image.id,job.id,key);
  assert.equal(done.state,'succeeded');
  assert.equal(done.usageUsd,0.023);
  assert.equal(done.url,done.localUrl);
  assert.deepEqual([...files.values()][0],{scope:['custom-test',image.id],url:'/results/mock',output:'image',content:'abc'});
  const posts=calls.filter(c=>c.method==='POST');
  assert.equal(posts.length,1);
  assert.equal(posts[0].url,base+'/images');
  assert.deepEqual(posts[0].body.provider,{options:{openai:{moderation:'low'}}});
  assert.equal(posts[0].body.prompt,'Use Image 1, then Image 2.');
  assert.deepEqual(posts[0].body.input_references.map(r=>r.image_url.url),[ref().url,'data:image/png;base64,eA==']);
});

test('Video frame mapping, audio choice, resolution price, status and authenticated download use one task',async()=>{
  const path=base+'/videos/job-1/content?index=0';
  let polls=0;
  const {api,calls,files}=await fixture({reply:async(url,opts)=>{
    if(opts.method==='POST')return {id:'job-1',status:'pending'};
    if(url===path)return new Response('video');
    return {id:'job-1',status:polls++?'completed':'pending',unsigned_urls:[path],usage:{cost:0.42}};
  }});
  assert.equal((await api.quote({...clip,options:{generateAudio:false}})).usd,1.6);
  assert.equal((await api.quote({...clip,resolution:'4K',outputs:2})).usd,9.6);
  assert.throws(()=>api.build({...clip,options:{generateAudio:'false'}}),/Generate Audio/);
  assert.throws(()=>api.build({...clip,duration:10}),/duration/);
  const job=await api.generate(clip.model,api.build(clip),key);
  assert.equal((await api.poll(clip.model,job.id,key)).state,'running');
  assert.equal((await api.poll(clip.model,job.id,key)).usageUsd,0.42);
  assert.equal((await api.poll(clip.model,job.id,key)).state,'succeeded');
  assert.deepEqual([...files.values()][0].scope,['custom-test',video.id]);
  assert.equal(calls.at(-1).url,path);
  assert.equal(calls.at(-1).key,key);
  assert.equal(calls.filter(c=>c.method==='POST').length,1);
  const {body}=calls.find(c=>c.method==='POST');
  assert.deepEqual(body.frame_images.map(r=>r.frame_type),['first_frame','last_frame']);
  assert.equal(body.prompt,'Move from First frame to Last frame.');
  assert.equal(body.input_references,undefined);
});

test('Reject cross-origin authenticated video downloads and never guess token-based prices',async()=>{
  const {api,calls}=await fixture({videos:[{...video,pricing_skus:{video_tokens:'0.03'}}],
    reply:()=>({id:'job',status:'completed',unsigned_urls:['https://untrusted.example/file']})});
  assert.equal((await api.quote(clip)).unknown,true);
  await assert.rejects(api.poll(video.id,'job',key),/invalid video download URL/);
  assert.ok(calls.every(c=>c.url.startsWith(base+'/')));
});

test('Video edits preserve source links and omit unsupported xAI fields',async()=>{
  const model='x-ai/example';
  const {api,calls}=await fixture({videos:[{...video,id:model,supported_tasks:['generate','edit','extend']}],
    reply:()=>({id:'job',status:'pending'})});
  const edit={...clip,model,mode:'edit',prompt:'Change @Video1.',refs:[ref('sourceVideo','video')]};
  const prepared=api.build(edit);
  assert.deepEqual(prepared.params,{model,prompt:'Change Source video.',task:'edit'});
  await api.generate(model,prepared,key);
  assert.deepEqual(calls.at(-1).body.input_references,[{type:'video_url',video_url:{url:ref('sourceVideo','video').url}}]);
  assert.throws(()=>api.build({...edit,refs:[{...edit.refs[0],url:'file:///invalid'}]}),/HTTPS/);
});

test('Image tools require sources and can work without a prompt. Typed reference counts take precedence',async()=>{
  const erase={id:'tool/erase',input_modalities:[{type:'image',supported_inputs:{references:{type:'integer',min:1,max:1}}}]};
  const {api,models}=await fixture({images:[erase]});
  assert.equal(models[0].promptMax,0);
  assert.throws(()=>api.build({model:erase.id}),/required reference/);
  const request=api.build({model:erase.id,refs:[ref()]});
  assert.deepEqual(request.params,{model:erase.id});
  assert.throws(()=>api.build({model:erase.id,refs:[ref(),ref()]}),/Too many/);
});

test('Seedance 2.0 only estimates unambiguous sizes without video or audio references',async()=>{
  const model='bytedance/seedance-2.0';
  const {api,models}=await fixture({videos:[{...video,id:model,supported_sizes:['1280x720','720x1280'],
    pricing_skus:{video_tokens:'0.000007'}}]});
  const request={model,mode:'generate',duration:4,ratio:'9:16',resolution:'720p',outputs:2};
  assert.ok(models[1].modes[0].roles.find(r=>r.kind==='audio').urlOnly);
  assert.equal((await api.quote(request)).usd,1.2096);
  assert.equal((await api.quote({...request,resolution:'4K'})).unknown,true);
  assert.equal((await api.quote({...request,refs:[ref('referenceVideos','video')]})).unknown,true);
});

test('A signed image URL is fetched with no credentials and cached locally',async()=>{
  const media='https://media.example.org/temporary.png?signature=sample';
  const {api,calls}=await fixture({reply:async url=>url===media?new Response('image'):{data:[{url:media}]}});
  const job=await api.generate(image.id,api.build(input),key);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await api.poll(image.id,job.id,key)).state,'succeeded');
  assert.equal(calls.at(-1).url,media);
  assert.equal(calls.at(-1).key,undefined);
  assert.equal(calls.at(-1).format,'media');
});
