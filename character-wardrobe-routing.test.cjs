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

function request(provider,model,kind,accessories=[]){
  const choice=list([provider],kind).find(c=>c.spec.id===model);
  assert.ok(choice,'Missing Character Lab model '+model);
  const source={kind,width:1080,height:1920,file:file(kind==='video'?'motion.mp4':'still.png')};
  if(kind==='video')source.seconds=6;
  const prompt=compose({
    sourceKind:kind,faceCount:4,roles:['face','face','face','body'],
    outfit:{mode:'image',name:'Uniform',text:'Plain navy miniskirt.',count:1},
    accessories,
    scene:{mode:'image',count:2}
  });
  const images=cards.slice();
  images.splice(5,0,...accessories.flatMap(a=>a.files));
  const draft=prepare(choice,{source,images:images.map(file),prompt});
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

test('the provider receives each extra item as an attachment in order, with the base and scene intact',()=>{
  const extras=[
    {mode:'image',placement:'under',count:1,files:['thermal.png']},
    {mode:'image',placement:'accessory',count:2,files:['bag-front.png','bag-back.png']}
  ];
  const expected=[...cards.slice(0,5),'thermal.png','bag-front.png','bag-back.png',...cards.slice(5)];
  const video=request(apipod,'wan3.0-prime-pro-spicy-r2v','video',extras);
  assert.deepEqual(video.image_urls,expected.map(link));
  assert.deepEqual(video.video_urls,[link('motion.mp4')]);
  checkOutfit(video.prompt,'@Image5');
  assert.match(video.prompt,/@Image6 underneath the base outfit/);
  assert.match(video.prompt,/accessory from @Image7, @Image8/);
  assert.match(video.prompt,/setting from @Image9, @Image10/);
  const {params,images}=request(openai,'gpt-image-2.6-sunburst','image',extras);
  assert.deepEqual(images.map(f=>f.name),['still.png',...expected]);
  checkOutfit(params.prompt,'Image 6');
  assert.match(params.prompt,/Image 7 underneath the base outfit/);
  assert.match(params.prompt,/accessory from Image 8, Image 9/);
  assert.match(params.prompt,/setting from Image 10, Image 11/);
  assert.throws(()=>request(apipod,'wan3.0-prime-pro-spicy-r2v','video',
    [...extras,{mode:'image',count:1,files:['extra.png']}]),/accepts up to 10 images/);
});
