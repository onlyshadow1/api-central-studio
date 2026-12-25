'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ReferenceOrder=require('./public/reference-order.js');
const ReferenceLabels=require('./public/reference-labels.js');
const src=fs.readFileSync(__dirname+'/public/studio.js','utf8');

function editor(value,caret){
  let writes=0;
  const counter={};
  const p={get value(){return value},set value(v){writes++;value=v},
    setCustomValidity(message){this.validationMessage=message},
    selectionStart:caret,selectionEnd:caret,selectionDirection:'none',scrollTop:183,
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end}};
  const mode={urls:true,id:'example',roles:[]};
  const ctx=vm.createContext({ReferenceOrder,ReferenceLabels,provider:{id:'gengen'},model:{promptMax:20000,modes:[mode]},
    mode,$:id=>id==='prompt'?p:id==='counter'?counter:{},draft:{save(){}},mentions:{paint(){}},repairControls(){},
    draftRefs:[],refs:[],settings:()=>({prompt:p.value})});
  vm.runInContext(src.slice(src.indexOf('function tagsEnabled('),src.indexOf('function settings()'))+
    src.slice(src.indexOf('function input()'),src.indexOf('async function estimate()')),ctx);
  return {p,ctx,writes:()=>writes};
}
test('Seedream pricing and submission agree with the counter for repeated reference tags',async t=>{
  const pod=require('./apipod.cjs');
  const model=pod.models.find(m=>m.id==='seedream-5.5-spicy-edit');
  const refs=Array.from({length:6},(_,i)=>({kind:'image',role:'referenceImages',url:'https://example.org/'+i+'.jpg'}));
  const raw='@Image1 @Image2 @Image3 @Image4 @Image5 @Image6 @Image1 @Image6.'.padEnd(1993,'x');
  const {p,ctx,writes}=editor(raw,0);
  Object.assign(ctx,{provider:{id:'apipod'},model,mode:model.modes[0],refs,draftRefs:refs});
  const request=()=>({...ctx.input(),model:model.id,mode:ctx.mode.id,ratio:'16:9',resolution:'2K',outputs:1});
  const counter=ctx.$('counter');
  ctx.count();
  assert.equal(writes(),0);
  assert.equal(counter.textContent,'1,993 / 2,000');
  assert.equal(p.validationMessage,'');
  assert.equal(request().prompt.length,2001);
  assert.equal(pod.build(request()).prompt,raw.replaceAll('@Image','Image '));
  assert.equal(pod.build(request(),true).prompt,undefined);
  const fetch=t.mock.method(global,'fetch',async()=>Response.json({code:200,data:{currency:'USD',price:0.119}}));
  assert.equal((await pod.quote(request())).usd,0.119);
  assert.doesNotMatch(fetch.mock.calls[0].arguments[1].body,/prompt|example\.org/);
  p.value=raw.padEnd(2000,'x').replaceAll('@Image','@image_');
  p.oninput({inputType:'insertFromPaste'});
  assert.equal(p.value.length,2008);
  assert.equal(counter.textContent,'2,000 / 2,000');
  assert.equal(p.validationMessage,'');
  assert.equal(pod.build(request()).prompt.length,2000);
  p.value+='x';ctx.count();
  assert.equal(counter.textContent,'2,001 / 2,000 · 1 over');
  assert.match(p.validationMessage,/1 character /);
  assert.throws(()=>pod.build(request()),/2001 characters/);
  assert.equal((await pod.quote(request())).usd,0.119);
  p.value=raw;ctx.count();
  assert.equal(p.validationMessage,'');
});
test('switching to a promptless tool clears hidden length errors and preserves the draft',()=>{
  const raw='x'.repeat(20001);
  const {ctx,p}=editor(raw,0);
  ctx.count();
  assert.match(p.validationMessage,/1 character /);
  ctx.provider.id='sogni';
  ctx.model.tool=true;
  ctx.count();
  assert.equal(p.validationMessage,'');
  assert.equal(ctx.input().prompt,'');
  assert.equal(p.value,raw);
  ctx.model.tool=false;
  ctx.count();
  assert.match(p.validationMessage,/1 character /);
});
test('a longer provider label can put an otherwise short prompt over the limit',()=>{
  const {ctx,p}=editor('Use @Image1',0);
  const refs=[{kind:'image',role:'firstFrame'}];
  const mode={id:'test',roles:[{id:'firstFrame',kind:'image',max:1}]};
  const model={id:'test',promptMax:11,modes:[mode]};
  Object.assign(ctx,{model,mode,refs,draftRefs:refs});
  ctx.count();
  assert.equal(ctx.$('counter').textContent,'15 / 11 · 4 over');
  assert.match(p.validationMessage,/4 characters/);
  mode.tagFormat='@Image1';ctx.count();
  assert.equal(ctx.$('counter').textContent,'11 / 11');
  assert.equal(p.validationMessage,'');
  assert.equal(p.value,'Use @Image1');
});
test('a refreshed model limit and reference format take effect without replacing the active draft',()=>{
  const {p,ctx,writes}=editor('Use @Image1',0);
  const mode={id:'test',roles:[{id:'referenceImages',kind:'image',max:1}]};
  const refs=[{kind:'image',role:'referenceImages'}];
  const model={id:'shared',promptMax:11,modes:[mode]};
  const fresh={...model,modes:[{...mode,tagFormat:'@image_1',promptMax:10}]};
  let refreshes=0;
  Object.assign(ctx,{mode,model,refs,draftRefs:refs,MediaCatalog:require('./public/catalog.js'),
    provider:{id:'new',models:[fresh]},renderRefs(){ctx.count();refreshes++}});
  vm.runInContext(src.slice(src.indexOf('function refreshPromptLimit('),src.indexOf('function tagsEnabled(')),ctx);
  ctx.count();assert.equal(p.validationMessage,'');
  ctx.refreshPromptLimit();
  assert.equal(ctx.$('counter').textContent,'12 / 10 · 2 over');
  assert.equal(ctx.input().prompt,'Use @image_1');
  ctx.refreshPromptLimit();
  assert.equal(refreshes,1);
  fresh.modes[0].promptMax=12;
  ctx.refreshPromptLimit();
  assert.equal(ctx.$('counter').textContent,'12 / 12');
  assert.equal(p.validationMessage,'');
  assert.equal(writes(),0);
  assert.equal(p.value,'Use @Image1');
  assert.equal(ctx.draftRefs[0],refs[0]);
});
test('the meter and server handle outer whitespace like the selected model while preserving internal spaces',()=>{
  const {bindReferences}=require('./reference-bindings.cjs');
  const draft='  A  B\n';
  const {p,ctx,writes}=editor(draft,0);
  ctx.model.promptMax=4;
  for(const [id,seedream,trims] of [['gengen',false,true],['wanapi',false,true],['sogni',false,true],
    ['sogni',true,false],['apipod',false,false],['openai',false,false],['another',false,false]]){
    ctx.provider.id=id;ctx.model.seedream=seedream;
    ctx.count();
    assert.equal(ctx.$('counter').textContent,trims?'4 / 4':'7 / 4 · 3 over',id);
    if(trims)assert.equal(bindReferences(id,ctx.model,ctx.input()).prompt,'A  B');
    else assert.throws(()=>bindReferences(id,ctx.model,ctx.input()),/7 characters/);
  }
  assert.equal(writes(),0);
  assert.equal(p.value,draft);
});
for(const inputType of ['deleteContentBackward','deleteContentForward','deleteByCut','insertText','historyUndo','historyRedo','insertFromPaste']){
  test(inputType+' keeps native text, scroll and selection in a long repeated prompt',()=>{
    const block='A wide shot of @image_1, with @image_2 at the left. '.repeat(16);
    const edited=block+'\nKeep @image1 near the water.\n'+block;
    const caret=edited.indexOf('near')-2;
    const {p,ctx,writes}=editor(edited,caret);
    p.oninput({inputType});
    assert.equal(writes(),0);
    assert.equal(p.value,edited);assert.equal(p.selectionStart,caret);assert.equal(p.selectionEnd,caret);
    assert.equal(p.scrollTop,183);
    assert.equal(ctx.input().prompt,edited.replace('@image1','@image_1'));
    assert.equal(writes(),0);
  });
}
test('switching tag formats explicitly still converts aliases and keeps caret on the same word',()=>{
  const {p,ctx}=editor('@image_1 then @image_2',9);
  ctx.provider.id='sogni';ctx.convertPromptTags();
  assert.equal(p.value,'@image1 then @image2');assert.equal(p.selectionStart,p.value.indexOf('then'));
});

// Exercise the same model changes as a live draft without touching any browser storage.
function switching(value,roles){
  const {p,ctx}=editor(value,value.length);
  const fields={prompt:p,counter:ctx.$('counter'),mode:{value:'test'},keptMedia:{},refBlock:{},insert:{},advanced:{},followFiles:{},
    lowModeration:{checked:false,disabled:true}};
  const originals=roles.map((role,i)=>({role,kind:'image',file:{id:i},url:'https://example.org/'+i}));
  Object.assign(ctx,{draftRefs:originals,$:id=>fields[id],preferred:{},providerMemory:{},
    renderRefs(){},imageFields(){},syncDurations(){},sogniAccess(){},meter(){},wallet:null,formats:{image:true}});
  const between=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
  vm.runInContext(between('function setMode(','function customPixels(')+
    between('function tagNumber(','const mentions=')+between('function updateOrder(','function repairControls(')+
    between('function captureEditor(','const draft='),ctx);
  function select(provider,max,ids=['referenceImages']){
    ctx.provider={id:provider};
    ctx.model={id:'test',nativeTags:provider==='apipod',promptMax:20000,modes:[{id:'test',roles:ids.map(id=>({id,kind:'image',max}))}]};
    ctx.setMode(true);
  }
  return {p,ctx,select,originals};
}
test('future providers use model tag syntax with mode overrides without changing reference order or spacing',()=>{
  const text='Use @image_2.  Then\n@image_1.';
  const {p,ctx,select,originals}=switching(text,['referenceImages','referenceImages']);
  select('future',2);
  ctx.model.tagFormat='@image1';
  for(const [format,prefix] of [[undefined,'@image'],['@Image1','@Image'],['@image_1','@image_'],[undefined,'@image']]){
    ctx.mode.tagFormat=format;
    ctx.convertPromptTags();
    assert.equal(p.value,text.replaceAll('@image_',prefix));
    assert.equal(p.selectionStart,p.value.length);
    assert.equal(ctx.tag(originals[1]),prefix+'2');
    assert.equal(ctx.input().prompt,p.value);
    assert.deepEqual([...ctx.input().refs].map(r=>r.url),originals.map(r=>r.url));
  }
});
test('switching through smaller and incompatible modes never removes a prompt tag or loses a draft file',()=>{
  const text='Sky @Image1.  Door @Image2.\nFloor @Image3.\tLamp @Image4.';
  const {p,ctx,select,originals}=switching(text,Array(4).fill('referenceImages'));
  select('apipod',10);select('sogni',2);
  assert.equal(p.value,text.replaceAll('@Image','@image'));
  assert.deepEqual([...ctx.refs],originals.slice(0,2));
  assert.equal(ctx.mentionSlots()[2].held,true);
  assert.equal(ctx.input().refs.length,2);
  const saved=ctx.captureEditor();
  assert.deepEqual([...saved.refs],originals);
  ctx.draftRefs=saved.refs;
  select('gengen',1,['firstFrameImage']);assert.equal(ctx.refs.length,0);
  assert.equal(p.value,text.replaceAll('@Image','@image_'));
  select('apipod',10);
  assert.equal(p.value,text);assert.equal(p.selectionStart,text.length);
  assert.deepEqual([...ctx.refs],originals);
  assert.deepEqual([...ctx.input().refs].map(r=>r.url),originals.map(r=>r.url));
});
test('mixed-role gaps reserve numbers and only the model payload is renumbered',()=>{
  const {p,ctx,select,originals}=switching('Left @Image2 and right @Image4',['firstFrame','referenceImages','lastFrame','referenceImages']);
  select('apipod',10);
  assert.equal(ctx.tag(originals[1]),'@Image2');assert.equal(ctx.tag(originals[3]),'@Image4');
  assert.equal(ctx.input().prompt,'Left @Image1 and right @Image2');
  assert.deepEqual([...ctx.input().refs].map(r=>r.url),[originals[1].url,originals[3].url]);
  const extra={role:'referenceImages',kind:'image',url:'https://example.org/extra'};
  ctx.addMedia(extra);
  assert.equal(ctx.tag(extra),'@Image5');
  select('apipod',10,['referenceImages','firstFrame','lastFrame']);
  assert.equal(p.value,'Left @Image2 and right @Image4');
  assert.deepEqual([...ctx.refs],[...originals,extra]);
});
