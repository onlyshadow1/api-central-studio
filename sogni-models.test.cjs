'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {models:[model],build,quote}=require('./sogni-models.cjs');
const image=n=>({role:'referenceImages',kind:'image',url:'https://example.org/'+n+'.png'});
const input={model:model.id,mode:'create',prompt:'A moonlit cabin',refs:[]};

test('Sogni creates only images and ignores raw policy overrides in model options',()=>{
  const b=build({...input,options:{disableNSFWFilter:true,lowModeration:true,seed:0,negativePrompt:'ignored'}});
  assert.equal(b.modelId,'seedream-5-5-uncensored');
  assert.equal(b.type,'image');assert.equal(b.tokenType,'spark');
  assert.equal(b.disableNSFWFilter,false);assert.equal(b.outputFormat,'png');
  assert.equal(b.width,1536);assert.equal(b.height,1536);
  assert.equal(b.seed,undefined);assert.equal(b.negativePrompt,undefined);assert.equal(b.contextImages,undefined);
  assert.throws(()=>build({...input,prompt:'  '}),/Describe/);
  assert.throws(()=>build({...input,refs:[{...image(1),kind:'video'}]}),/only/);
  assert.throws(()=>build({...input,refs:Array.from({length:11},(_,i)=>image(i))}),/ten/);
  assert.throws(()=>build({...input,refs:[{...image(1),url:'file:///private.png'}]}),/HTTPS/);
});
test('Seedream gets numbered Image references in source order and draft text stays unchanged',()=>{
  const local='sogni-local:77e828d2-2662-4476-8840-05e352ef31e0';
  const entry={...input,prompt:'@image2 in @Image1. Keep @image_2.',refs:[{...image(1),url:local},image(2)],options:{sogniStyle:'Watercolor'}};
  const b=build(entry);
  assert.equal(b.positivePrompt,'Image 2 in Image 1. Keep Image 2.');
  assert.equal(b.stylePrompt,'Watercolor');
  assert.equal(entry.prompt,'@image2 in @Image1. Keep @image_2.');
  assert.deepEqual(b.contextImages,[local,image(2).url]);
  for(const prompt of ['@Image0','@Image3','@image_removed','@Video1','@Audio1'])
    assert.throws(()=>build({...entry,prompt}),/Missing reference/);
});
test('All 32 presets, custom dimensions and transparent output follow the Seedream contract',()=>{
  const dims=new Set();
  for(const resolution of model.resolutions)for(const ratio of model.ratios){
    const {width,height}=build({...input,resolution,ratio});
    dims.add(width+'x'+height);assert.ok(width*height>=921600&&width*height<=8294400);
  }
  assert.equal(dims.size,32);assert.ok(dims.has('2160x3840'));
  const options={sogniWidth:'11520',sogniHeight:'720',sogniFormat:'WebP',sogniBackground:'Transparent'};
  const b=build({...input,options});
  assert.equal(b.outputFormat,'webp');assert.equal(b.seedreamBackground,'transparent');assert.equal(b.width,11520);
  for(const bad of [{sogniFormat:'JPG'},{sogniWidth:11521},{sogniWidth:200},{sogniWidth:'1.5'},{sogniWidth:''}])
    assert.throws(()=>build({...input,options:{...options,...bad}}));
});
test('Layer extraction uses one source, a base plus 1–99 layers, optional OCR and no canvas settings',async()=>{
  const entry={...input,mode:'layers',prompt:'',refs:[image(1)],options:{sogniRecognizeText:true,sogniMaxLayers:'99',sogniLayerSize:'2K',sogniBackground:'Transparent',sogniFormat:'JPG'}};
  const b=build(entry);
  assert.equal(b.seedreamLayerMaxImages,100);assert.equal(b.seedreamLayerTextRecognition,true);
  assert.equal(b.seedreamBackground,undefined);assert.equal(b.width,undefined);
  assert.equal(b.numberOfMedia,1);assert.equal(b.outputFormat,'png');
  for(const refs of [[],[image(1),image(2)]])assert.throws(()=>build({...entry,refs}),/exactly one/);
  assert.throws(()=>build({...entry,outputs:2}),/one output/);
  await assert.rejects(quote({...entry,outputs:2}),/one output/);
  for(const value of [0,1.5,100])assert.throws(()=>build({...entry,options:{sogniMaxLayers:value}}));
  const q=await quote({...entry,options:{}});
  assert.equal(q.smart,true);assert.equal(q.credits,180.9);assert.equal(q.usd,.9045);
});
test('List price includes every reference per output with decimal Spark precision',async()=>{
  for(const [sogniWidth,sogniHeight,credits] of [[480,5419,6],[453,5742,10.5]]){
    assert.equal((await quote({...input,options:{sogniWidth,sogniHeight}})).credits,credits);
  }
  for(const [resolution,count,usd] of [['1k',0,.03],['1.5k',10,.15],['2k',1,.0645],['4k',0,.1185]]){
    const q=await quote({...input,resolution,refs:Array.from({length:count},(_,i)=>image(i)),outputs:2});
    assert.equal(q.usd,usd*2);assert.equal(q.live,false);
  }
});
test('Live pricing receives only settings and the reference count, with no content or files',async()=>{
  const d={...input,refs:[image(1)],options:{sogniStyle:'secret'},outputs:3};
  const q=await quote(d,'fixture',async(b,key)=>{
    assert.equal(key,'fixture');assert.equal(b.positivePrompt,'');assert.equal(b.stylePrompt,undefined);
    assert.deepEqual(b.contextImages,['placeholder']);
    return {spark:'7.56',usd:'0.0378'};
  });
  assert.equal(q.live,true);assert.equal(q.credits,22.68);assert.equal(q.usd,.1134);
  const fallback=await quote(d,'fixture',async()=>{throw Error('unavailable')});
  assert.equal(fallback.live,false);assert.equal(fallback.usd,.126);
});

test('Sogni format, ordered references and 16-image estimates survive settings restoration',async()=>{
 const order=require('./public/reference-order.js'),prefs=require('./public/model-preferences.js');
 const settings=prefs.resolve({outputs:16},model);
 assert.equal(settings.outputs,16);assert.equal(settings.resolution,'1.5k');assert.equal(settings.ratio,'1:1');
 const prompt=order.convert('@image_1 next to @Image2','sogni').prompt;
 assert.equal(prompt,'@image1 next to @image2');
 const moved=order.move([image(1),image(2)],prompt,1,0,true);
 const req={...input,...settings,...moved};
 assert.equal(build(req).positivePrompt,'Image 2 next to Image 1');
 assert.deepEqual(build(req).contextImages,[image(2).url,image(1).url]);
 assert.equal((await quote(req)).credits,172.8);
 await assert.rejects(quote({...req,outputs:17}),/sixteen/);
});
