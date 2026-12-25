'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compatibleModels,normalizeManual,advertisedPromptMax}=require('./compatible-models.cjs');
const actions=model=>model.modes.map(m=>m.id);
const firstRole=model=>model.modes.at(-1).roles[0];

test('ID-only catalogs select advertised GPT Image and Sora compatibility profiles without inventing a rate',()=>{
  const [image,video,pro,...other]=compatibleModels({data:[{id:'openai/gpt-image-1.5'},'sora-2','sora-2-pro-2025-10-06',
    'sora-2-audio','openai/gpt-image-1.5','gpt-image-caption','gpt-vision','chat-model','dall-e-3']});
  assert.deepEqual(other,[]);
  assert.equal(image.id,'openai/gpt-image-1.5');assert.deepEqual(actions(image),['generate','edit']);
  assert.equal(image.modes[0].roles.length,0);
  assert.deepEqual(firstRole(image),{id:'referenceImages',kind:'image',name:'Images',min:1,max:16,maxBytes:49*1024**2});
  assert.deepEqual(image.options[0].values,['auto','low','medium','high']);
  assert.deepEqual(image.resolutions,['1024x1024','1024x1536','1536x1024']);
  assert.equal(video.output,'video');assert.equal(firstRole(video).min,0);assert.equal(firstRole(video).max,1);
  assert.deepEqual(video.durations,[4,8,12]);assert.deepEqual(video.resolutions,['720x1280','1280x720']);
  assert.ok(pro.resolutions.includes('1024x1792'));
  for(const m of [image,video,pro]){assert.equal(m.rate,undefined);assert.equal(m.lowModeration,undefined)}
});
test('output metadata and capabilities determine the media type, input-only and disabled models are skipped',()=>{
  const models=compatibleModels([
    {id:'vision',architecture:{input_modalities:['text','image'],output_modalities:['text']}},
    {id:'voice',output_modalities:['audio']},{id:'chat',type:'chat',input_modalities:['image']},
    {id:'disabled',type:'image',enabled:false},{id:'retired',type:'video',status:'retired'},
    {id:'helper',input_modalities:['image']},{id:'gpt-image-1',output_modalities:['text']},
    {id:'vendor/a:v3',architecture:{modality:'text+image->image'}},
    {id:'vendor/b',output_modalities:['video'],input_modalities:['text']},
    {id:'motion',capabilities:['image-to-video']},{id:'gen',capabilities:{image_generation:true}},
    {id:'edits',type:'image_editing'},{id:'gen2',capabilities:{input_modalities:['text'],output_modalities:['image']}}
  ]);
  assert.deepEqual(models.map(m=>m.id),['vendor/a:v3','vendor/b','motion','gen','edits','gen2']);
  assert.deepEqual(actions(models[0]),['generate','edit']);assert.equal(firstRole(models[1]),undefined);
  assert.equal(firstRole(models[2]).max,1);assert.deepEqual(actions(models[3]),['generate']);
  assert.deepEqual(actions(models[4]),['edit']);assert.deepEqual(models[5].resolutions,[])
});
test('explicit endpoints restrict the advertised modes and never inject provider routes',()=>{
  const out=compatibleModels([
    {id:'gpt-image-1',endpoints:['/v1/images/edits']},
    {id:'image',supported_endpoints:['POST /images/generations','images/edits/']},
    {id:'v',endpoint:{path:'/videos'}},
    {id:'video',endpoints:[{path:'/videos'}]},
    {id:'chat',endpoints:['/chat/completions'],output_modalities:['image','text']},
    {id:'blocked',type:'image',endpoint:'https://example.test/images/generations'}
  ]);
  assert.deepEqual(actions(out[0]),['edit']);assert.deepEqual(actions(out[1]),['generate','edit']);
  assert.deepEqual(out.map(m=>m.id),['gpt-image-1','image','v','video'])
});
test('catalog options come only from allowlisted values, never executable text or prices',()=>{
  const [model,video]=compatibleModels([
    {id:'pic',name:'<script>',type:'image',rate:1,options:[{}],moderation:['auto','low'],
      sizes:['1024x1024','1024X1024','1024x0','large','<script>'],tagFormat:'@image_1'},
    {id:'motion',type:'video',durations:[4,'8',8,-1,0,0.1,'<script>'],tagFormat:'<script>',lowModeration:'true'}
  ]);
  assert.equal(model.name,'pic');assert.deepEqual(model.options,[]);assert.equal(model.lowModeration,true);
  assert.deepEqual(model.resolutions,['1024x1024']);assert.equal(model.tagFormat,'@image_1');
  assert.equal(model.rate,undefined);assert.deepEqual(video.durations,[4,8]);
  assert.equal(video.tagFormat,undefined);assert.equal(video.lowModeration,undefined)
});
test('unsafe IDs are skipped on discovery and rejected in manual settings',()=>{
  const bad=['','__proto__','prototype','constructor','url?value','123#foo','bad slug','a/../b','a%2fb','a/b/','/abc',
    'a//b','a\\b','x:<b>','"id"',"un'quoted",'\u200Bbad','a'.repeat(257)];
  assert.deepEqual(compatibleModels(bad.map(id=>({id,type:'image'}))),[]);
  for(const id of bad)assert.throws(()=>normalizeManual([{id,kind:'image'}]),/model ID/)
});
test('manual declarations override discovered routes, retain only safe fields and use the requested units',()=>{
  const manual=[{id:' org/model:1 ',kind:'video-ref',durations:[6,6,9],sizes:[' 720X1280 ','720x1280'],
    rate:0.035,tagFormat:'@Image1',key:'must never escape',options:[{}]},
    {id:'another',kind:'edit',rate:0.2,sizes:undefined,tagFormat:'@image1'}];
  const normalized=normalizeManual(manual);
  assert.deepEqual(normalized,[{id:'org/model:1',kind:'video-ref',durations:[6,9],sizes:['720x1280'],
    tagFormat:'@Image1',rate:0.035},{id:'another',kind:'edit',rate:0.2,tagFormat:'@image1'}]);
  const [video,image,...other]=compatibleModels([{id:'org/model:1',type:'image'}],manual);
  assert.deepEqual(other,[]);assert.equal(video.output,'video');assert.equal(firstRole(video).max,1);
  assert.equal(video.rate,0.035);assert.equal(image.rate,0.2);assert.deepEqual(actions(image),['edit']);
  assert.deepEqual(compatibleModels(null,manual),[video,image]);assert.deepEqual(normalizeManual(),[])
});
test('invalid manual fields and duplicate IDs produce actionable validation errors',()=>{
  const entry={id:'model',kind:'image'};
  for(const change of [{kind:'chat'},{rate:-1},{rate:0},{rate:Infinity},{rate:'1'},{sizes:['small']},
    {sizes:'1024x1024'},{durations:[4]},{kind:'video',durations:['3']},{kind:'video',durations:[1.2]},
    {tagFormat:'@other'}])assert.throws(()=>normalizeManual([{...entry,...change}]));
  assert.throws(()=>normalizeManual([entry,entry]),/once/);assert.throws(()=>normalizeManual(null),/list/)
});
test('local pricing retains compatible catalog choices and moderation remains opt-in',()=>{
  const [image]=compatibleModels([{id:'pic',type:'image',capabilities:{lowModeration:true},sizes:['123x456']}],
    [{id:'pic',kind:'both',rate:0.1}]);
  assert.equal(image.rate,0.1);assert.ok(image.lowModeration);
  assert.deepEqual(actions(image),['generate','edit']);assert.deepEqual(image.resolutions,['123x456'])
});
test('catalog discovery reads explicit prompt character limits and prompt schemas for images and videos',()=>{
  const rows=[
    {max_prompt_length:'512'},{promptMaxLength:513},{capabilities:{maxPromptCharacters:514}},
    {limits:{prompt_max_chars:'515'}},{capabilities:{limits:{promptMax:516}}},
    {input_schema:{properties:{prompt:{type:'string',maxLength:517}}}},
    {inputSchema:{properties:{prompt:{maxLength:518}}}},
    {parameters:{properties:{prompt:{maxLength:519}}}},
    {supported_parameters:{prompt:{max_length:'520'}}},
    {supportedParameters:{prompt:{maxLength:521}}},
    {max_prompt_chars:-1,capabilities:{prompt:{maxLength:522}}}
  ];
  const models=compatibleModels(rows.map((row,i)=>({id:'model-'+i,type:i%2?'video':'image',...row})));
  assert.deepEqual(models.map(m=>m.promptMax),rows.map((_,i)=>512+i))
});
test('token limits, unrelated schema fields and invalid limits do not replace the character fallback',()=>{
  const unrelated={context_length:256,max_prompt_tokens:40,maxInputTokens:70,maxLength:42,
    capabilities:{max_tokens:1024},parameters:{prompt:{maxTokens:33},negative_prompt:{maxLength:12}}};
  for(const value of [null,undefined,false,true,0,-5,1.5,'1e3','200 tokens',[],[1],{},Infinity,2**53]){
    assert.equal(advertisedPromptMax({...unrelated,promptMax:value}),undefined);
  }
  const [model]=compatibleModels([{...unrelated,id:'pic',type:'image'}]);
  assert.equal(model.promptMax,32000)
});
test('automatic limits follow refreshed catalogs even when the task, price or tags are manual',()=>{
  const manual=[{id:'v',kind:'video-ref',rate:0.05,tagFormat:'@Image1'},{id:'img',kind:'both'}];
  for(const limit of [1234,88000]){
    const [video,image]=compatibleModels([{id:'v',type:'video',durations:[3],maxPromptLength:limit},
      {id:'img',prompt_max_length:limit+1}],manual);
    assert.equal(video.promptMax,limit);assert.equal(image.promptMax,limit+1);
    assert.equal(video.rate,0.05);assert.equal(video.tagFormat,'@Image1');assert.deepEqual(video.durations,[3]);
    assert.ok(manual.every(m=>!Object.hasOwn(m,'promptMax')))
  }
  assert.equal(compatibleModels([],manual)[0].promptMax,32000)
});
test('manual limits persist as positive whole numbers and override discovered limits without changing pricing',()=>{
  const entry={id:'img',kind:'both',promptMax:1500};
  const saved=JSON.parse(JSON.stringify(normalizeManual([entry])));
  assert.deepEqual(saved,[entry]);
  const [image]=compatibleModels([{id:'img',type:'image',max_prompt_length:600,usd_per_image:0.1}],saved);
  assert.equal(image.promptMax,1500);assert.equal(image.rate,0.1);
  assert.equal(compatibleModels([],saved)[0].promptMax,1500);
  for(const promptMax of [0,-1,null,true,0.5,'100',NaN,Infinity,2**53]){
    assert.throws(()=>normalizeManual([{...entry,promptMax}]),/positive whole number of characters/)
  }
});
