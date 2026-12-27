'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const CharacterPrompt=require('./public/character-prompt.js');
const {position,nudge,normalized}=require('./public/camera-pad.js');
const area={left:40,top:10,width:220,height:140};
const original={height:0,roll:0,distance:0};

test('pointer axes are relative to the center of the pad, bounded even outside the pad',()=>{
  assert.deepEqual(position(area,150,80),{height:0,roll:0});
  assert.deepEqual(position(area,151,83),{height:0,roll:0});
  assert.deepEqual(position(area,40,10),{height:1,roll:-1});
  assert.deepEqual(position(area,500,600),{height:-1,roll:1});
  assert.deepEqual(position(area,205,115),{height:-.5,roll:.5});
  assert.deepEqual(normalized({height:Infinity,roll:NaN,distance:2}),{height:0,roll:0,distance:1});
});

test('keyboard nudges preserve independent axes, and Home leaves distance alone',()=>{
  let controls={...original,distance:-.3};
  for(const key of ['ArrowLeft','ArrowUp','ArrowUp'])controls={...controls,...nudge(controls,key)};
  assert.deepEqual(controls,{height:.2,roll:-.1,distance:-.3});
  assert.deepEqual({...controls,...nudge(controls,'Home')},{...original,distance:-.3});
  assert.equal(nudge(controls,'Tab'),undefined);
});

// Minimal DOM for exercising the callback contract with the real prompt code.
function editor(){
  const fields=new Map();
  const root={
    classList:{toggle(){}},
    querySelector(key){
      if(!fields.has(key))fields.set(key,{
        style:{},parentElement:{style:{setProperty(){}}},dataset:{},
        focus(){},setAttribute(){},setPointerCapture(){},getBoundingClientRect:()=>area
      });
      return fields.get(key)
    }
  };
  const window={};
  vm.runInNewContext(fs.readFileSync(require.resolve('./public/camera-pad.js'),'utf8'),{
    window,document:{createElement:()=>root},CharacterPrompt
  });
  const entry={},edits=[];
  const refresh=window.CameraPad.mount({replaceChildren(){}},entry,()=>edits.push({...entry.cameraOverride}));
  return {entry,edits,refresh,get:key=>fields.get(key)}
}

test('changing the camera before analysis, then refreshing the source, preserves the adjustment',()=>{
  const {entry,edits,refresh,get}=editor();
  assert.equal(edits.length,0);
  get('.cpToggle').onclick();
  assert.equal(get('.cpEditor').hidden,false);
  assert.equal(get('.cpTo').textContent,'Follow source');
  const range=get('input');
  range.valueAsNumber=100;
  range.oninput();
  assert.equal(get('.cpTo').textContent,'Follow source');
  entry.shot=Object.freeze({crop:'thigh',angle:'eye-level'});
  refresh();
  assert.equal(get('.cpFrom').textContent,'Mid-thigh up');
  assert.equal(get('.cpTo').textContent,'Chest up');
  assert.equal(edits.length,1);
  get('.cpReset').onclick();
  assert.equal(get('.cpTo').textContent,'Mid-thigh up');
  assert.deepEqual(edits,[{...original,distance:1},original]);
  assert.equal(CharacterPrompt.targetShot(entry.shot,entry.cameraOverride),entry.shot);
});

test('one active pointer updates the correct clip and a canceled touch stops the drag',()=>{
  const {get,edits}=editor(),pad=get('.cpPad');
  const start={pointerId:1,clientX:150,clientY:80,button:0};
  pad.onpointerdown(start);
  pad.onpointermove({...start,pointerId:2,clientX:200});
  assert.equal(edits.length,0);
  pad.onpointermove({...start,clientX:205,clientY:115});
  pad.onpointercancel(start);
  pad.onpointermove(start);
  assert.deepEqual(edits,[{height:-.5,roll:.5,distance:0}]);
  assert.equal(get('.cpAngle').textContent,'Low angle');
  assert.equal(get('.cpHeight').textContent,'15°');
  assert.equal(get('.cpRoll').textContent,'10°');
});
