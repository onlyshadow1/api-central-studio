'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/public/character-lab.js','utf8');

// Run the real Character Lab hook with a local library and simulated media
// metadata. No account, provider, clipboard or user file access.
async function lab(who='keep',reduced=true,setup){
  const nodes={},calls=[],scrolls=[];
  const player={isConnected:true,pause(){},plays:0,async play(){this.plays++}};
  const state={inLab:false,prefs:{kind:'image',who,scene:'room',outfit:'dress',rotate:true,motion:'freer'}};
  const item=id=>({id,name:id,files:[]});
  const data={people:[item('first')],outfit:[item('dress')],scene:[item('room'),item('garden')]};
  setup?.(data,state.prefs);
  const element=id=>({
    value:id==='labCount'?'3':'',firstChild:{},querySelectorAll:()=>[],replaceChildren(){},
    querySelector(q){return q==='button'?{}:q==='video'&&this.innerHTML?.includes('<video ')?player:null},insertAdjacentHTML(){},remove(){},setAttribute(){},
    showModal(){this.open=true},close(){this.open=false},scrollIntoView(){scrolls.push(id)}
  });
  const $=id=>nodes[id]??=element(id);
  const document={body:{classList:{
    contains:()=>state.inLab,toggle:(_,on)=>{state.inLab=on}
  }},createElement:()=>({
    videoWidth:720,videoHeight:1280,duration:8,removeAttribute(){},
    set src(_){queueMicrotask(()=>this.onloadedmetadata())}
  })};
  const window={characterLabReady:true,addEventListener(){},scrollTo(){},matchMedia:q=>({matches:!q.includes('reduced-motion')||reduced}),
    StudioShare:{attach:hooks=>{state.hooks=hooks},showSource:s=>{state.preview=s}}};
  const ctx={window,document,$,icon:()=>'',esc:String,URLSearchParams,location:{search:''},
    URL:{createObjectURL:file=>'blob:'+(file?.name||'fixture'),revokeObjectURL(){}},setTimeout,clearTimeout,
    requestAnimationFrame:fn=>fn(),notify:s=>calls.push(s),busy:false,labSource:null,
    localStorage:{getItem:()=>JSON.stringify(state.prefs),setItem:(_,v)=>{state.prefs=JSON.parse(v)}},
    CharacterModels:{list:()=>[]},providers:[],CharacterPrompt:{compose:plan=>{state.plan=plan;return 'Example'}},
    ReferenceDisplay:{labPreview(){},modelLabels(){}},
    CharacterLibrary:{open:async()=>({data})},
    draft:{fromLab:()=>calls.push('draft')},fetch:()=>calls.push('network'),
    StudioVision:{paint(){},source(){},analyze:async()=>{calls.push('analyze')}}
  };
  vm.runInNewContext(app,ctx);
  await new Promise(done=>setImmediate(done));
  const add=(id,details={},signal)=>state.hooks.add(
    new File(['fake'],id+'.mp4',{type:'video/mp4'}),
    {id,stageOnly:true,visual:true,...details},signal
  );
  return {state,hooks:state.hooks,add,calls,scrolls,$,player,ctx};
}
test('shared video analysis gates preview, filters offscreen attachments and updates the outgoing draft with no extra analysis',async()=>{
  const png=name=>new File([name],name+'.png',{type:'image/png'});
  const {state,$,ctx,add,calls}=await lab('first',true,(data,prefs)=>{
    data.people[0].files=[png('portrait')];
    data.outfit[0].files=[png('dress')];
    data.outfit[0].text='White dress and sneakers if visible.';
    data.outfit.push({id:'accessory_shoes',name:'white sneakers',files:[png('shoes')]});
    for(const x of data.scene)x.files=[png(x.id)];
    prefs.layers={first:[{id:'accessory_shoes',placement:'accessory'}]};
  });
  ctx.CharacterPrompt=require('./public/character-prompt.js');
  ctx.CharacterModels={list:()=>[{id:'mock',label:'Mock',imageRole:{max:4},provider:{id:'fixture'},spec:{id:'fixture'}}],
    prepare:(_,input)=>({...input,settings:{},refs:[]})};
  ctx.ReferenceLabels={promptLimit:()=>5000,resolvePrompt:()=>({prompt:'Example'}),referenceSlots:()=>({labels:[]})};
  let finish,runs=0,edit,records;
  ctx.window.StudioShots={panel(){},analyze(entry,valid,done){
    runs++;entry.analyzing=true;
    finish=()=>{
      assert.ok(valid());
      entry.shot={crop:'thigh',angle:'eye-level',camera:'static',footwear:false};
      entry.analyzing=false;done()
    }
  }};
  ctx.window.CameraPad={mount(_,entry,changed){edit=override=>{entry.cameraOverride=override;changed()}}};
  ctx.draft.fromLab=rows=>{records=rows;return true};
  await add('shared');
  assert.ok($('labPrompt').disabled);assert.ok($('labBuild').disabled);
  finish();assert.equal($('labPrompt').disabled,false);
  assert.equal($('labBuild').disabled,false);
  $('labPrompt').onclick();
  assert.match($('labBindings').innerHTML,/@Image3<\/strong><small>Scene/);
  assert.doesNotMatch($('labBindings').innerHTML,/shoes.png/);
  $('labModal').close();
  edit({height:-.5,distance:.7,roll:.5});
  $('labPrompt').onclick();
  await $('singleLab').onclick();
  assert.equal(records.length,3);
  for(const {values} of records){
    assert.equal(values.images.length,3);
    assert.equal(values.images.some(f=>f.name==='shoes.png'),false);
    assert.match(values.prompt,/low angle.*waist[\s\S]*low angle.*waist/);
    assert.doesNotMatch(values.prompt,/sneakers|eye-level|thigh/i)
  }
  assert.equal(runs,1);assert.equal(calls.some(x=>x==='analyze'||x==='network'),false)
});
test('accessories and reused outfits keep their order through staging, preview and each draft',async()=>{
  const png=name=>new File([name],name+'.png',{type:'image/png'});
  const {state,$,ctx,add,hooks}=await lab('first',true,(data,prefs)=>{
    data.people[0].files=[png('portrait')];
    data.outfit[0].files=[png('dress')];
    data.outfit.push({id:'accessory_hat',name:'hat',files:[png('hat')]},
      {id:'shirt',name:'shirt',files:[png('front'),png('back')]});
    for(const x of data.scene)x.files=[png(x.id)];
    prefs.layers={first:[{id:'shirt',placement:'under'},{id:'accessory_hat',placement:'accessory'}]};
  });
  assert.doesNotMatch($('outfitCards').innerHTML,/accessory_hat/);
  assert.doesNotMatch($('accessoryCards').innerHTML,/data-id="dress"/);
  assert.match($('accessoryCards').innerHTML,/data-id="shirt" aria-pressed="true"/);
  assert.match($('accessorySelection').innerHTML,/value="under" selected/);
  assert.equal(state.plan.outfit.id,'dress');
  assert.equal(state.plan.accessories[0].count,2);
  assert.equal(state.plan.accessories[0].placement,'under');
  const preview=()=>Array.from($('labBindings').innerHTML.matchAll(/src="blob:([^"#]+)/g),m=>m[1]);
  const clothes=['portrait.png','dress.png','front.png','back.png','hat.png'];
  $('labPrompt').onclick();
  assert.deepEqual(preview(),[...clothes,'room.png']);
  assert.match($('labBindings').innerHTML,/@Image7<\/strong><small>Scene/);
  $('labModal').close();
  const spec={id:'fixture'},model={id:'mock',label:'Mock',imageRole:{max:6},provider:{id:'fixture'},spec};
  ctx.CharacterModels={list:()=>[model],prepare:(_,input)=>({...input,settings:{},refs:[]})};
  ctx.ReferenceLabels={promptLimit:()=>2000,resolvePrompt:()=>({prompt:'Example'}),referenceSlots:()=>({labels:[]})};
  ctx.StudioVision.result=()=>({busy:false});
  let records;
  ctx.draft.fromLab=rows=>{records=rows;return true};
  await add('clip');
  assert.equal($('accessorySlots').textContent,'6 / 6 images');
  const mediaKind=key=>$('labKinds').onclick({target:{closest:()=>({dataset:{key}})}});
  mediaKind('image');
  assert.equal($('accessorySlots').textContent,'7 / 6 images');
  assert.equal($('accessorySlots').className,'overLimit');
  mediaKind('video');
  assert.equal($('accessorySlots').className,'');
  assert.equal(state.prefs.outfit,'dress');
  $('labPrompt').onclick();
  assert.deepEqual(preview(),['clip.mp4',...clothes,'room.png']);
  assert.match($('labBindings').innerHTML,/@Image6<\/strong><small>Scene/);
  await $('singleLab').onclick();
  assert.equal(records.length,3);
  records.forEach(({outfitId,values,layerKey},i)=>{
    assert.equal(outfitId,'dress');
    assert.deepEqual(JSON.parse(layerKey),state.prefs.layers.first);
    assert.deepEqual(Array.from(values.images,f=>f.name),[...clothes,i===1?'garden.png':'room.png']);
  });
  ctx.labSource={batch:records[0],ref:{kind:'video'}};
  $('labTab').onclick();
  $('studioTab').onclick();
  assert.equal(state.inLab,false);
  $('labTab').onclick();
  ctx.labSource.batch={...records[0],layerKey:records[0].layerKey.replace('under','accessory')};
  $('studioTab').onclick();
  assert.match($('labModal').innerHTML,/Which draft do you want/);
  assert.equal(state.inLab,true);
  $('labModal').close();
  hooks.keep();
  assert.equal(state.prefs.outfit,'keep');
  assert.deepEqual(state.prefs.layers.first,[]);
});
test('a missing accessory blocks drafting and preview until the selection is corrected',async()=>{
  const {$,add,hooks}=await lab('first',true,(_,prefs)=>{
    prefs.layers={first:[{id:'removed',placement:'accessory'}]};
  });
  await add('clip');
  assert.match($('accessorySelection').innerHTML,/Accessory unavailable/);
  assert.equal($('labPrompt').disabled,true);
  assert.equal($('labBuild').disabled,true);
  hooks.keep();
  assert.equal($('labPrompt').disabled,false);
});
test('identity and prompt previews use every enabled card, correct source numbering and the current take',async()=>{
  const png=name=>new File([name],name+'.png',{type:'image/png'});
  const {add,$,calls}=await lab('first',true,data=>{
    Object.assign(data.people[0],{
      files:['portrait','excluded','body','side','other','full'].map(png),
      roles:['face','both','body','face','face','both'],excluded:[1]
    });
    data.outfit[0].files=[png('front'),png('back')];
    for(const item of data.scene)item.files=[png(item.id)];
  });
  const tags=id=>Array.from($(id).innerHTML.matchAll(/data-ref-tag="([^"]+)"/g),m=>m[1]);
  const previews=id=>Array.from($(id).innerHTML.matchAll(/src="blob:([^"#]+)/g),m=>m[1]);
  const selected=['portrait.png','body.png','side.png','other.png','full.png'];
  assert.deepEqual(previews('labIdentityRefs'),selected);
  assert.deepEqual(tags('labIdentityRefs'),['@Image2','@Image3','@Image4','@Image5','@Image6']);
  $('labPrompt').onclick();
  assert.match($('labBindings').innerHTML,/data-ref-tag="@Image1" disabled/);
  assert.deepEqual(previews('labBindings'),[...selected,'front.png','back.png','room.png']);
  $('labModal').close();
  await add('clip');
  assert.deepEqual(tags('labIdentityRefs'),['@Image1','@Image2','@Image3','@Image4','@Image5']);
  $('labPrompt').onclick();
  assert.deepEqual(tags('labBindings'),['@Video1','@Image1','@Image2','@Image3','@Image4','@Image5','@Image6','@Image7','@Image8']);
  assert.deepEqual(previews('labBindings'),['clip.mp4',...selected,'front.png','back.png','room.png']);
  assert.match($('labBindings').innerHTML,/<video[^>]+playsinline/);
  assert.match($('labBindings').innerHTML,/@Image2<\/strong><small>Body<\/small>/);
  $('labWhich').onchange({target:{value:'1'}});
  assert.equal(previews('labBindings').at(-1),'garden.png');
  assert.deepEqual(calls,[]);
});
test('a newly staged video tries muted inline playback once unless reduced motion is selected',async()=>{
  for(const reduced of [false,true]){
    const {add,hooks,player,scrolls,calls}=await lab('keep',reduced);
    await add('one');await add('one');
    assert.equal(player.muted,true);
    assert.equal(player.playsInline,true);
    assert.equal(player.plays,reduced?0:1);
    hooks.outfit();
    assert.equal(scrolls.at(-1),'outfitGroup');
    assert.deepEqual(calls,[]);
  }
});

test('a prepared link shows a video without choosing the sole character, paying for analysis or creating a draft',async()=>{
  const {state,hooks,add,calls,scrolls,$}=await lab();
  assert.equal(hooks.active(),false);
  assert.equal(await add('one'),true);
  assert.equal(hooks.active(),true);
  assert.equal(hooks.contains('one'),true);
  assert.equal(hooks.contains('missing'),false);
  assert.equal(state.prefs.kind,'video');
  assert.equal(state.preview.shared.visual,false);
  assert.equal(state.prefs.who,'keep');
  assert.equal(state.prefs.scene,'room');
  assert.equal(state.prefs.outfit,'dress');
  assert.equal(state.prefs.rotate,true);
  assert.equal(state.prefs.motion,'freer');
  assert.equal($('labCount').value,'3');
  assert.match($('labSourceArea').innerHTML,/<video controls muted playsinline/);
  assert.deepEqual(scrolls,['labSourceArea']);
  hooks.background();
  assert.equal(scrolls.at(-1),'sceneGroup');
  hooks.choose();
  assert.match($('labModal').innerHTML,/Choose a character/);
  assert.deepEqual(calls,[]);
});

test('staging preserves prior picks, batches and edits and focuses an existing video only once',async()=>{
  const {state,hooks,add,calls}=await lab('first');
  assert.equal(await add('one'),true);
  state.preview.notes='My motion notes';
  assert.equal(await add('two'),true);
  assert.equal(state.preview.shared.id,'two');
  assert.equal(await add('one'),true);
  assert.equal(state.preview.notes,'My motion notes');
  assert.equal(await add('three',{},AbortSignal.abort()),false);
  assert.equal(hooks.queued(),2);
  assert.equal(state.prefs.who,'first');
  assert.equal(state.prefs.scene,'room');
  assert.deepEqual(calls,[]);
});

test('legacy import preferences cannot opt an uploaded clip into a paid API call',async()=>{
  const {state,add,calls}=await lab();
  assert.equal(await add('one',{stageOnly:false}),true);
  assert.equal(state.prefs.who,'first');
  assert.equal(state.preview.shared.visual,false);
  assert.deepEqual(calls,[]);
});
