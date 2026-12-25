'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/public/character-lab.js','utf8');

// Run the real Character Lab hook with a local library and simulated media
// metadata. No account, provider, clipboard or user file access.
async function lab(who='keep',reduced=true){
  const nodes={},calls=[],scrolls=[];
  const player={isConnected:true,pause(){},plays:0,async play(){this.plays++}};
  const state={inLab:false,prefs:{kind:'image',who,scene:'room',outfit:'dress',rotate:true,motion:'freer'}};
  const item=id=>({id,name:id,files:[]});
  const data={people:[item('first')],outfit:[item('dress')],scene:[item('room'),item('garden')]};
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
    URL:{createObjectURL:()=> 'blob:fixture',revokeObjectURL(){}},setTimeout,clearTimeout,
    requestAnimationFrame:fn=>fn(),notify:s=>calls.push(s),busy:false,labSource:null,
    localStorage:{getItem:()=>JSON.stringify(state.prefs),setItem:(_,v)=>{state.prefs=JSON.parse(v)}},
    CharacterModels:{list:()=>[]},providers:[],CharacterPrompt:{compose:()=>''},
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
  return {state,hooks:state.hooks,add,calls,scrolls,$,player};
}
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

test('explicit legacy import retains its optional Reference AI path',async()=>{
  const {state,add,calls}=await lab();
  assert.equal(await add('one',{stageOnly:false}),true);
  assert.equal(state.prefs.who,'first');
  assert.deepEqual(calls,['analyze']);
});
