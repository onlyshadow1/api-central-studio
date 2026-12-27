'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compose,visibleInShot,shotSummary,targetShot}=require('./public/character-prompt.js');
const {parse}=require('./public/reference-order.js');
const {resolvePrompt}=require('./public/reference-labels.js');

const face={name:'Maya',faceCount:2,identity:'Keep the blue streak in her hair.'};
const outfit={mode:'image',count:2,text:'Keep the embroidered cuffs.'};
const scene={mode:'image',count:1,text:'Late afternoon in São Paulo.'};
const shot={...face,outfit,scene,notes:'Finish with a quick smile.'};
const framing={crop:'thigh',angle:'low',view:'three-quarter',camera:'handheld',footwear:false,changes:false,
  framing:'A slight upward pitch with little headroom.',action:'A shoulder turn leads into a wave.'};
test('the neutral camera pad keeps the original framing at the start and finish without changing legacy drafts',()=>{
  const original=compose({...shot,shot:framing});
  assert.equal(original,compose({...shot,shot:framing,cameraOverride:{height:0,distance:0,roll:0}}));
  assert.equal(original,compose({...shot,shot:framing,cameraOverride:{height:-.05,distance:.03,roll:.05}}));
  assert.match(original.split('\n').at(-1),/mid-thigh/);
  assert.match(original.split('\n').at(-1),/low viewpoint/);
  assert.match(original,/position in frame/);
  assert.equal(original.match(/mid-thigh/g).length,2);
  assert.equal(compose({...shot,cameraOverride:{}}),compose(shot));
  assert.equal(compose({...shot,sourceKind:'image',cameraOverride:{height:1}}),compose({...shot,sourceKind:'image'}));
});
test('height, roll and distance guide framing twice without reviving the original viewpoint',()=>{
  const cameraOverride={height:.5,roll:.5,distance:.7};
  const data={...shot,scene:{...scene,variation:'normal'},shot:framing,cameraOverride};
  const effective=targetShot(framing,cameraOverride);
  assert.equal(effective.crop,'waist');
  assert.equal(effective.angle,'high');
  assert.equal(effective.framing,'');
  assert.equal(effective.action,framing.action);
  assert.equal(framing.crop,'thigh');
  assert.equal(visibleInShot({name:'Short skirt'},effective),false);
  for(const limit of [1100,4000]){
    const text=compose({...data,limit});
    assert.ok(text.length<=limit);
    assert.ok(text.includes(framing.action));
    assert.doesNotMatch(text,/original framing|source crop|upward pitch|low camera|mid-thigh|setting type, perspective/i);
    assert.match(text,/handheld movement/);
    for(const part of ['high angle looking down 15°','10° clockwise roll','closer','crop at the waist'])
      assert.equal(text.split(part).length,3,part);
    assert.deepEqual(parse(text),parse(compose(shot)));
  }
  const fixed=compose({...data,camera:'locked'});
  assert.match(fixed,/Fixed shot/);
  assert.doesNotMatch(fixed,/handheld|camera movement|zoom/i);
});
test('manual-only crop and camera overrides work without analysis, and widening does not restore cropped footwear',()=>{
  const close=compose({...shot,shot:{crop:'chest'}});
  assert.equal(close.match(/crop at the chest/g).length,2);
  const cameraOverride={distance:-1,height:-1,roll:-1};
  const manual=compose({...shot,cameraOverride});
  assert.match(manual,/low angle looking up 30°.*20° counterclockwise roll.*farther back/);
  assert.doesNotMatch(manual,/undefined|unknown|ground contact|feet/);
  const wide=targetShot({...framing,crop:'knee'},cameraOverride);
  assert.equal(wide.crop,'full');
  assert.equal(visibleInShot({name:'Sneakers'},wide),false);
  assert.equal(targetShot({...framing,crop:'full',footwear:true},{distance:1}).footwear,false);
  assert.equal(targetShot({crop:'face'},{distance:1}).crop,'face');
  assert.equal(targetShot(null,cameraOverride).crop,'unknown')
});

test('video directions keep the measured crop, angle and action without suggesting a wider shot',()=>{
  const data={...shot,shot:framing,identity:'Blue streak. Small tattoo on the ankle.',
    outfit:{...outfit,text:'White tee, navy miniskirt and white sneakers if visible.'}};
  for(const limit of [1100,4000]){
    const text=compose({...data,limit});
    assert.ok(text.length<=limit);
    for(const detail of ['low camera angle','mid-thigh','handheld','three-quarter',framing.framing,framing.action,
      'Blue streak','White tee','navy miniskirt',shot.notes,'second take'])assert.ok(text.includes(detail),detail);
    assert.doesNotMatch(text,/feet|ankle|floor|ground contact|footwear|sneakers?|if visible|including the lower half/i);
    assert.deepEqual(parse(text),parse(compose(shot)));
  }
  const still={...data,sourceKind:'image'};
  assert.equal(compose(still),compose({...still,shot:null}));
  assert.match(compose({...data,notes:'Keep the green shoe-box logo.'}),/Keep the green shoe-box logo/);
});
test('locked framing suppresses camera changes but preserves the action and second-take settings',()=>{
  const moving={...framing,changes:true,camera:'zoom',framing:'Zoom out and tilt down.'};
  const results=['match','subtle','freer'].map(motion=>compose({...shot,shot:moving,camera:'locked',motion}));
  for(const text of results){
    assert.match(text,/Fixed shot.*static/);
    assert.match(text,/opening framing of @Video1/);
    assert.ok(text.includes(moving.action));
    assert.doesNotMatch(text,/zoom|tilt down|widening|mid-thigh|camera movement/i)
  }
  assert.equal(new Set(results).size,3);
  assert.match(shotSummary(moving),/changing crop.*mid-thigh.*Zoom out/);
  assert.equal(shotSummary(), '');
  assert.deepEqual(parse(shotSummary({...moving,framing:'@Image3',action:'Try #video4'})).map(r=>r.token),['@Video1']);
});
test('outfit and accessory visibility is per source and the scene takes the next real image number',()=>{
  const shoes={mode:'image',count:2,name:'Low-top sneakers',text:'Lace-up trainers, white rubber soles.'};
  const bag={mode:'image',count:1,name:'Bag',text:'Brown leather.'};
  const data={...shot,shot:framing,outfit:shoes,accessories:[shoes,bag]};
  const visible={...framing,crop:'full',footwear:true,changes:true};
  for(const item of [shoes,{name:'Tênis branco'},{name:'Zapatillas blancas'},{text:'Black heels.'}]){
    assert.equal(visibleInShot(item,framing),false);
    assert.equal(visibleInShot(item,visible),true);
    assert.equal(visibleInShot(item,{crop:'unknown',footwear:null}),true)
  }
  assert.equal(visibleInShot({name:'Bag with matching sandals'},framing),true);
  const filtered=compose(data);
  assert.doesNotMatch(filtered,/sneaker|trainer|sole|@Image[5-9]/i);
  assert.match(filtered,/accessory from @Image3/);
  assert.match(filtered,/setting from @Image4/);
  const wide=compose({...data,shot:visible});
  assert.match(wide,/Lace-up trainers/);
  assert.match(wide,/setting from @Image8/);
  assert.match(wide,/contact shadows/);
  assert.equal(compose(data),filtered)
});
test('selected clothing and the shot survive compact mode with a large card set',()=>{
  const data={...shot,faceCount:7,roles:['face','face','body','body','body','both','both'],
    shot:framing,identity:'Blue streak. '.repeat(35).trim(),scene:{...scene,variation:'normal',text:'Pale walls. '.repeat(14).trim()},
    outfit:{...outfit,text:'Blue crop top with a red crest and white edging, a navy skirt and white sneakers.'}};
  const compact=compose({...data,limit:1800});
  assert.ok(compact.length<=1800);
  assert.deepEqual(parse(compact),parse(compose({...data,limit:10000})));
  for(const detail of [data.identity,data.scene.text,framing.framing,framing.action,shot.notes,
    'Blue crop top with a red crest and white edging, a navy skirt'])assert.ok(compact.includes(detail),detail);
  assert.doesNotMatch(compact,/sneakers|feet|footwear/)
});
test('head and chest crops drop unrelated lower garments from multilingual gallery text',()=>{
  const close={...framing,crop:'chest'};
  for(const [text,keep] of [
    ['Blue shirt, black skirt, sneakers with white laces.','Blue shirt'],
    ['Camisa azul, saia preta e tênis branco se visível.','Camisa azul'],
    ['Zapatillas blancas con falda negra y blusa azul.','blusa azul']
  ]){
    const prompt=compose({...shot,outfit:{...outfit,text},shot:close});
    assert.ok(prompt.includes(keep),text);
    assert.doesNotMatch(prompt,/skirt|sneakers|laces|saia|tênis|falda|zapatillas|lower half|ground contact/i)
  }
  assert.equal(visibleInShot({name:'Calcinha lisa'},close),false);
  assert.equal(visibleInShot({name:'Calcinha lisa'},framing),true)
});

test('scene variation changes direction without renumbering references or importing scene people',()=>{
  for(const sourceKind of ['image','video']){
    const outputs=['exact','normal','free'].map(variation=>compose({...shot,sourceKind,scene:{...scene,variation}}));
    assert.match(outputs[0],/Recreate the same setting/);
    assert.match(outputs[1],/Vary the decor/);
    assert.match(outputs[2],/Design a different location/);
    for(const output of outputs){
      assert.deepEqual(parse(output),parse(outputs[0]));
      assert.ok(output.includes(scene.text));
      assert.match(output,/Ignore people and their reflections/);
      assert.match(output,/Ignore clothing in all other references/);
    }
    const keep=compose({...shot,sourceKind,scene:{...scene,variation:'free',mode:'keep'}});
    assert.match(keep,/Keep the original surroundings/);
    assert.doesNotMatch(keep,/Design a different location/);
  }
});

test('defaults to one take, camera follow and a small variation in the performance',()=>{
  const prompt=compose(shot);
  assert.ok(prompt.startsWith('One continuous shot.\nOnly the selected character cards define Maya'));
  assert.doesNotMatch(prompt,/camera static|fixed shot|[;:]/i);
  assert.match(prompt,/@Image1 for face and body, @Image2 for face and body/);
  assert.match(prompt,/outfit from @Image3, @Image4/);
  assert.match(prompt,/setting from @Image5/);
  assert.match(prompt,/camera movement.*@Video1/);
  assert.match(prompt,/slightly.*next accent/);
  assert.match(prompt,/horizon and floor/);
  assert.match(prompt,/contact shadows/);
  assert.ok(prompt.includes(shot.notes));
  assert.ok(prompt.length<2000);
  assert.equal(compose({...shot,camera:'follow',motion:'subtle'}),prompt);
});

test('locked camera never also directs camera movement and motion choices stay independent',()=>{
  for(const limit of [2000,1100]){
    const results=['match','subtle','freer'].map(motion=>compose({...shot,motion,camera:'locked',limit}));
    for(const prompt of results){
      assert.ok(prompt.startsWith('One continuous shot.\nFixed shot, camera static, position unchanged.\n'));
      assert.doesNotMatch(prompt,/camera movement/);
      assert.match(prompt,/new second take\. Never copy the motion exactly/);
      assert.ok(prompt.length<=limit);
    }
    assert.match(results[0],/same beats/);
    assert.match(results[1],/next (beat|accent)/);
    assert.match(results[2],/improvise/i);
  }
});

test('only enabled images receive tags, in file order, in every combination',()=>{
  const options=['keep','image','text'];
  for(const faceCount of [0,1,6])for(const clothes of options)for(const location of options){
    const prompt=compose({...shot,faceCount,outfit:{...outfit,mode:clothes},scene:{...scene,mode:location}});
    const total=faceCount+(clothes==='image'?outfit.count:0)+(location==='image'?scene.count:0);
    assert.deepEqual(parse(prompt).map(r=>r.token),['@Video1',...Array.from({length:total},(_,i)=>'@Image'+(i+1))]);
    assert.equal(prompt.includes(face.name),faceCount>0);
    assert.equal(prompt.includes(face.identity),faceCount>0);
    assert.equal(prompt.includes(outfit.text),clothes!=='keep');
    assert.equal(prompt.includes(scene.text),location!=='keep');
    if(location==='image')assert.ok(prompt.includes('setting from @Image'+total));
  }
});

test('no stale tags or hidden notes from an incomplete reference slot',()=>{
  const prompt=compose({...face,faceCount:0,outfit:{...outfit,count:0},scene:{mode:'text',text:'   '}});
  assert.equal(prompt,compose());
  assert.deepEqual(parse(prompt).map(r=>r.token),['@Video1']);
});

test('photo input occupies the first image slot and has no video directions',()=>{
  const photo={...shot,sourceKind:'image',notes:'Relaxed expression.'};
  for(const limit of [2000,1100]){
    const results=['match','subtle','freer'].map(motion=>compose({...photo,motion,camera:'locked',limit}));
    for(const prompt of results){
      assert.deepEqual(parse(prompt).map(r=>r.token),Array.from({length:6},(_,i)=>'@Image'+(i+1)));
      assert.match(prompt,/@Image2 for face and body, @Image3 for face and body/);
      assert.match(prompt,/outfit from @Image4, @Image5/);
      assert.match(prompt,/setting from @Image6/);
      assert.match(prompt,/Check .*face.*skin.*in reflections/);
      assert.doesNotMatch(prompt,/video|camera static|camera movement|shot|reframing|duration|seconds|frame|timing|beats|moves|sliding|performance|gesture/i);
      assert.ok(prompt.length<=limit);
    }
    assert.match(results[0],/exact pose/);
    assert.match(results[1],/Relax one shoulder/);
    assert.match(results[2],/same pose and crop/);
  }
  assert.equal(compose({...photo,camera:'locked'}),compose({...photo,camera:'follow'}));
  const noPerson=compose({...photo,faceCount:0,outfit:{...outfit,mode:'keep'}});
  assert.match(noPerson,/setting from @Image2/);
  assert.doesNotMatch(noPerson,/Maya|cuffs/);
});

test('all video takes vary naturally, while exact still poses stay fixed',()=>{
  for(const sourceKind of ['video','image'])for(const limit of [2000,1100]){
    const base={...shot,sourceKind,limit,notes:'Natural expression.'};
    for(const motion of ['subtle','freer','match']){
      const prompts=Array.from({length:6},(_,variation)=>compose({...base,motion,variation}));
      assert.equal(new Set(prompts).size,sourceKind==='image'&&motion==='match'?1:6);
      assert.equal(prompts[0],compose({...base,motion}));
      assert.equal(prompts[0],compose({...base,motion,variation:6}));
      for(const prompt of prompts){
        assert.deepEqual(parse(prompt),parse(prompts[0]));
        assert.ok(prompt.includes(base.notes));
        assert.ok(prompt.length<=limit);
      }
    }
  }
});

test('short prompt keeps all references and user text even when notes alone exceed the limit',()=>{
  const notes='Hold the opening pose. '.repeat(80).trim();
  const compact=compose({...shot,limit:1100});
  assert.ok(compact.length<1100);
  assert.equal(compose({...shot,notes,limit:200}),compact.replace(shot.notes,notes));
  for(const detail of [face.identity,outfit.text,scene.text,shot.notes])assert.ok(compact.includes(detail));
  assert.deepEqual(parse(compact),parse(compose(shot)));
});

test('character cards bind to their selected roles in order and override other people everywhere',()=>{
  for(const sourceKind of ['image','video'])for(const limit of [2000,1200]){
    for(const roles of [['body','face','both'],['face','both','body']]){
      const prompt=compose({...shot,sourceKind,roles,limit,faceCount:3});
      const start=sourceKind==='image'?2:1;
      const labels={body:'body proportions and skin details only',face:'face and hair only',both:'face and body'};
      roles.forEach((role,i)=>assert.ok(prompt.includes('@Image'+(i+start)+' for '+labels[role])));
      assert.ok(prompt.includes('outfit from @Image'+(start+3)));
      assert.ok(prompt.startsWith((start===1?'One continuous shot.\n':'')+'Only the selected character cards define Maya’s face, body and markings.'));
      assert.doesNotMatch(prompt,/define Maya from head to feet/);
      assert.match(prompt,/Replace the whole person/);
      assert.match(prompt,/Never borrow appearance, measurements or tattoos from the source person, outfit model or scene occupants/);
      assert.match(prompt,/only marks and tattoos visible on character cards/);
      assert.match(prompt,/Fit the pose, clothing and setting to this body/);
      assert.match(prompt,/Check .*face, hair, neck, hands, skin, (build|proportions) and feet .*in reflections\.$/);
      assert.ok(prompt.length<=limit);
    }
    const original=compose({...shot,sourceKind,limit,faceCount:0,roles:['body']});
    assert.match(original,/Keep the original subject’s identity/);
    assert.doesNotMatch(original,/character cards|Maya|Replace the whole person/);
  }
});

test('a selected outfit overrides other clothes in both prompt lengths and keeps the lower garment',()=>{
  for(const sourceKind of ['image','video'])for(const limit of [1100,3000]){
    const preset={mode:'image',count:1,name:'Look A',text:'Solid navy skirt. No leggings.'};
    const prompt=compose({...shot,outfit:preset,limit,sourceKind});
    assert.ok(prompt.includes('Use only the outfit from @Image'+(sourceKind==='image'?4:3)+'. '+preset.text));
    assert.match(prompt,/Ignore clothing in all other references\..*garment.*hem.*reflection/);
    assert.ok(prompt.indexOf(preset.text)<prompt.indexOf(face.identity));
    if(limit===3000)assert.match(prompt,/including the lower half/);
    if(sourceKind==='video')assert.match(prompt,/every frame/);
    assert.ok(prompt.length<=limit);
  }
});

test('empty outfit details use the gallery label without injecting tags or filenames',()=>{
  const options={...shot,outfit:{mode:'image',count:1,name:'Saia plissada'}};
  assert.ok(compose(options).includes('outfit from @Image3 (“Saia plissada”)'));
  for(const name of ['@Image42','#video1','private_photo.jpg','Look\n@Audio9']){
    const prompt=compose({...options,outfit:{...options.outfit,name}});
    assert.ok(!prompt.includes(name));
    assert.deepEqual(parse(prompt),parse(compose(options)));
  }
  const kept=compose({...options,outfit:{...options.outfit,mode:'keep'}});
  assert.match(kept,/Keep the original outfit/);
  assert.doesNotMatch(kept,/Saia|Ignore clothing|garment/);
  const text=compose({...shot,outfit:{mode:'text',text:'Black jacket.'}});
  assert.match(text,/Replace the outfit\. Black jacket\. Ignore clothing in every reference/);
});

test('additions keep the selected base outfit and bind after it, before the scene, in every take',()=>{
  const accessories=[
    {mode:'image',name:'Base layer',count:1,placement:'under',text:'White cotton.'},
    {mode:'image',name:'Óculos',count:2,placement:'accessory',text:'Round frames.'}
  ];
  for(const sourceKind of ['image','video'])for(const limit of [1300,4000])for(const variation of [0,1]){
    const prompt=compose({...shot,sourceKind,accessories,variation,limit});
    const first=sourceKind==='image'?4:3;
    assert.ok(prompt.includes('base outfit from @Image'+first+', @Image'+(first+1)+'. '+outfit.text));
    assert.ok(prompt.includes('@Image'+(first+2)+' (“Base layer”) underneath the base outfit. Keep it naturally covered. White cotton.'));
    assert.ok(prompt.includes('accessory from @Image'+(first+3)+', @Image'+(first+4)+' (“Óculos”). Round frames.'));
    assert.ok(prompt.includes('setting from @Image'+(first+5)));
    assert.match(prompt,/Keep all layers in (every frame and reflection|reflections)/);
    assert.match(prompt,/Ignore accessory models and unrelated clothing/);
    assert.match(prompt,/only marks and tattoos visible on character cards/);
    assert.doesNotMatch(prompt,/Ignore clothing in all other references|Ignore clothing in every reference/);
    assert.deepEqual(parse(prompt).map(r=>r.token),[...(first===3?['@Video1']:[]),...Array.from({length:first+5},(_,i)=>'@Image'+(i+1))]);
  }
});
test('accessories also work with original and described outfits without consuming empty image slots',()=>{
  const accessories=[
    {mode:'image',count:0,name:'Unused',text:'Unused description.'},
    {mode:'image',count:1,name:'hidden.jpg',text:'Silver rings.'},
    {mode:'image',count:1,name:'@Image8',text:'Brown belt.'}
  ];
  for(const outfit of [{mode:'keep'},{mode:'text',text:'Green coat.'}]){
    const prompt=compose({outfit,scene,accessories});
    assert.ok(prompt.includes(outfit.mode==='keep'?'Keep the original outfit':'Green coat.'));
    assert.match(prompt,/accessory from @Image1\. Silver rings/);
    assert.match(prompt,/accessory from @Image2\. Brown belt/);
    assert.match(prompt,/setting from @Image3/);
    assert.match(prompt,/Keep the original subject’s identity/);
    assert.doesNotMatch(prompt,/Unused|hidden\.jpg|@Image8|Ignore clothing in every reference/);
  }
  assert.equal(compose({...shot,accessories:accessories.slice(0,1)}),compose(shot));
});

test('a long character description and multiple cards fit the common 2,000 character limit',()=>{
  const identity='Keep this detail. '.repeat(33).trim();
  const options={...shot,identity,faceCount:4,camera:'locked',roles:['face','face','both','body'],
    outfit:{...outfit,text:'Keep the print. '.repeat(11)},scene:{...scene,text:'Warm room. '.repeat(6)}};
  for(const motion of ['match','subtle','freer']){
    const prompt=compose({...options,motion});
    assert.ok(prompt.includes(identity));
    assert.ok(prompt.length<=2000)
  }
});

test('the studio can translate the generated prompt into provider-specific reference syntax',()=>{
  const spec={id:'sample',promptMax:2000,modes:[{id:'r2v',tagFormat:'@image_1',roles:[
    {id:'clip',kind:'video',max:1},{id:'cards',kind:'image',max:5}
  ]}]};
  const refs=[{role:'clip',kind:'video'},...Array.from({length:5},()=>({role:'cards',kind:'image'}))];
  const {prompt}=resolvePrompt('apipod',spec,{mode:'r2v',refs,prompt:compose(shot)});
  assert.deepEqual(parse(prompt).map(r=>r.token),['@video_1','@image_1','@image_2','@image_3','@image_4','@image_5']);
});
