'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compose}=require('./public/character-prompt.js');
const {list,prepare}=require('./public/character-models.js');
const {buildRequest}=require('./reference-bindings.cjs');
const openai=require('./openai.cjs').createOpenAI({});
const apipod=require('./apipod.cjs');

const file=name=>new File([name],name,{type:name.endsWith('.mp4')?'video/mp4':'image/png'});
const cards=['front.png','left.png','right.png','body.png','uniform.png','room.png','floor.png'];
const link=name=>'https://fixture.invalid/'+name;

function request(provider,model,kind){
  const choice=list([provider],kind).find(c=>c.spec.id===model);
  assert.ok(choice,'Missing Character Lab model '+model);
  const source={kind,width:1080,height:1920,file:file(kind==='video'?'motion.mp4':'still.png')};
  if(kind==='video')source.seconds=6;
  const prompt=compose({
    sourceKind:kind,faceCount:4,roles:['face','face','face','body'],
    outfit:{mode:'image',name:'Uniform',text:'Plain navy miniskirt.',count:1},
    scene:{mode:'image',count:2}
  });
  const draft=prepare(choice,{source,images:cards.map(file),prompt});
  // Sunburst receives local files. Stand in for APIPod uploads with inert URLs.
  const refs=provider===openai?draft.refs:draft.refs.map(({file,...ref})=>({...ref,url:link(file.name)}));
  return buildRequest(provider,choice.spec,{...draft.settings,prompt:draft.prompt,refs});
}

function checkOutfit(prompt,tag){
  const line=prompt.split('\n').find(s=>s.includes('Plain navy miniskirt.'));
  assert.ok(line,'Saved wardrobe details are missing from the outgoing prompt');
  assert.deepEqual(line.match(/@Image\d+|Image \d+/g),[tag],'Wardrobe details must identify the outfit card alone');
}

test('Sunburst counts the source still as Image 1 and binds the outfit to Image 6',()=>{
  const {params,images}=request(openai,'gpt-image-2.6-sunburst','image');
  assert.deepEqual(images.map(f=>f.name),['still.png',...cards]);
  checkOutfit(params.prompt,'Image 6');
});

test('APIPod Wan keeps the source video separate and binds the outfit to @Image5',()=>{
  const body=request(apipod,'wan3.0-r2v','video');
  assert.deepEqual(body.video_urls,[link('motion.mp4')]);
  assert.deepEqual(body.image_urls,cards.map(link));
  checkOutfit(body.prompt,'@Image5');
});
