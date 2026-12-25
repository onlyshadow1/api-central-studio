'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {models,installMedia,build,quote}=require('./sogni-models.cjs');
const rows=require('./sogni-catalog.json');
const image={kind:'image',role:'referenceImages',url:'https://example.org/input.png',width:1024,height:768};
const input=(id,count=0)=>({model:id,prompt:'A moonlit cabin',refs:Array(count).fill(image)});

test('every Sogni image mode advertises low moderation and requires an explicit opt-in',()=>{
  for(const model of models){
    assert.equal(model.lowModeration,true,model.id);
    for(const mode of model.modes){
      const request={...input(model.id,mode.roles[0]?.min||0),mode:mode.id};
      const label=model.id+' / '+mode.id;
      assert.equal(build(request).disableNSFWFilter,false,label);
      assert.equal(build({...request,lowModeration:'true'}).disableNSFWFilter,false,label);
      assert.equal(build({...request,lowModeration:true}).disableNSFWFilter,true,label);
      assert.equal(build({...request,lowModeration:false}).disableNSFWFilter,false,label);
    }
  }
});

test('all catalog entries build image-only requests and use anonymous pricing inputs',async()=>{
  assert.equal(models[0].id,'seedream-5-5-uncensored');
  assert.equal(models.length,rows.length);
  for(const row of rows){
    const m=models.find(m=>m.id===row.id);
    assert.equal(m.output,'image');
    assert.equal(m.legacyCoreML,row.id.startsWith('coreml-'));
    assert.deepEqual(m.tags,row.tags);
    assert.deepEqual(m.availableNetworks,row.availableNetworks);
    const x=input(row.id,row.maxRefs);
    const b=build(x);
    assert.equal(b.modelId,row.id);
    assert.equal(b.network,row.network);
    assert.equal(b.numberOfMedia,1);
    if(row.minRefs)assert.throws(()=>build(input(row.id)),/source/);
    if(row.referenceKind==='startingImage')assert.equal(b.startingImage,image.url);
    if(row.referenceKind==='contextImages')assert.equal(b.contextImages.length,row.maxRefs);
    let estimate;
    const result=await quote(x,'test',async request=>{estimate=request;return {spark:1,usd:0.005}});
    assert.equal(result.live,true);
    assert.equal(result.credits,1);
    assert.doesNotMatch(JSON.stringify(estimate),/moonlit|example\.org/);
  }
});
test('catalog refresh preserves the shared options array and the default',()=>{
  const ref=models;
  try{
    const one={...rows[0],id:'new-image',name:'New image'};
    installMedia([one]);
    assert.equal(models,ref);
    assert.equal(ref[1].id,one.id);
    assert.equal(ref[1].lowModeration,true);
    assert.equal(build(input(one.id,one.maxRefs)).disableNSFWFilter,false);
    assert.equal(build({...input(one.id,one.maxRefs),lowModeration:true}).disableNSFWFilter,true);
    assert.equal(ref[0].id,'seedream-5-5-uncensored');
    assert.throws(()=>installMedia([one,one]),/Duplicate/);
    assert.equal(ref.length,2);
  }finally{installMedia(rows)}
});
test('Core ML sends SDK aliases and supports a source strength and seed of zero',()=>{
  const m=models.find(m=>m.legacyCoreML&&m.options.some(o=>o.id==='sogniSampler'&&o.values.includes('Euler a')));
  const b=build({...input(m.id,1),options:{sogniSampler:'Euler a',sogniScheduler:'SGM Uniform',sogniSeed:0,sogniStrength:0}});
  assert.equal(b.sampler,'euler_a');assert.equal(b.scheduler,'sgm_uniform');
  assert.equal(b.seed,0);assert.equal(b.startingImageStrength,0);
});
test('GPT pricing uses the selected dimensions, count, quality, and complexity with no fallback',async()=>{
  const x={...input('gpt-image-2.6-flare',2),outputs:3,resolution:'3840x2160',
    options:{sogniQuality:'high',sogniComplexity:'low'}};
  const q=await quote(x,'test',async b=>{
    assert.equal(b.width,3840);assert.equal(b.height,2160);
    assert.equal(b.gptImageQuality,'high');assert.equal(b.gptImageComplexity,'low');
    assert.deepEqual(b.contextImages,['placeholder','placeholder']);
    return {spark:2,usd:0.01};
  });
  assert.equal(q.credits,6);assert.equal(q.usd,0.03);
  await assert.rejects(quote(x,''),/Connect/);
  await assert.rejects(quote(x,'test',async()=>({spark:0,usd:0})),/valid live price/);
  assert.throws(()=>build({...x,resolution:'9999x9999'}),/resolution/);
  assert.throws(()=>build({...x,prompt:'@image3'}),/Missing reference/);
});
test('utilities use the correct source dimensions, mask, and layer settings',()=>{
  const b=build(input('kandinsky_imagesr2_int8_convrot',1));
  assert.equal(b.width,1024);assert.equal(b.height,768);assert.equal(b.templateVariant,'x2');
  const r=build(input('rtx_vsr_pro',1));
  assert.equal(r.width,2048);assert.equal(r.height,1536);
  const s=build(input('sam3_image_segment_bf16',1));
  assert.equal(s.sam3Prompt.text,'A moonlit cabin');assert.equal(s.positivePrompt,'');
  const m=build(input('ming_image_02_design_layer_int8_convrot',1));
  assert.deepEqual(m.mingLayers,{bucket:1024,mode:'general',layerCount:6});
  assert.equal(m.positivePrompt,'');
  assert.equal(build(input('birefnet_image_background_removal_fp16',1)).applyMask,true);
});
test('Seedream 5.0 respects its own smaller size limit and fixed layer settings',()=>{
  const x=input('seedream-5-0-pro-uncensored',1);
  assert.equal(build({...x,ratio:'16:9',resolution:'2k'}).width,2560);
  assert.throws(()=>build({...x,options:{sogniWidth:3000,sogniHeight:3000}}),/pixels/);
  assert.equal(build({...x,mode:'layers'}).seedreamLayerMaxImages,undefined);
});
