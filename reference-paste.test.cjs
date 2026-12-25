'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const paste=require('./public/reference-paste.js');
const {referenceSlots,bindReferences}=require('./reference-bindings.cjs');
test('a future adapter can declare the same numbered tags for review and submission across different image roles',()=>{
  const roles=['firstFrame','lastFrame'].map(id=>({id,kind:'image',max:1}));
  const spec={id:'new-model',tagFormat:'@Image1',modes:[{id:'frames',roles}]};
  const input={mode:'frames',prompt:'From @image_1  to @image_2.',refs:roles.map(r=>({kind:r.kind,role:r.id}))};
  assert.deepEqual(referenceSlots('new-provider',spec,input).labels,['@Image1','@Image2']);
  spec.modes[0].tagFormat='@image1';
  assert.equal(bindReferences('new-provider',spec,input).prompt,'From @image1  to @image2.');
  spec.modes[0].tagFormat='@image_1';
  assert.equal(bindReferences('new-provider',spec,input).prompt,input.prompt);
});
const link='https://example.test/image?key=abc%2Fdef&v=1';
const png=new File(['bytes'],'first.png',{type:'image/png'});
const jpeg=new File(['bytes'],'second.JPEG',{type:'image/jpeg'});
const text=new File(['text'],'note.txt',{type:'text/plain'});

// Synthetic DataTransfer and ClipboardItem objects keep tests off the system clipboard.
function event({files=[],items=[],plain='',uri='',target}={}){
  return {target,clipboardData:{files,items,getData(type){
    return type==='text/plain'?plain:type==='text/uri-list'?uri:''
  }}};
}
function clipboard(...entries){
  return {read:async()=>entries.map(entry=>({
    types:Object.keys(entry),getType:async type=>entry[type]
  }))};
}

test('Copy image prefers files over duplicate URLs and preserves image order',()=>{
  const files=[png,text,jpeg];
  const selected=paste.fromEvent(event({files,plain:link,uri:link}));
  files.length=0;
  assert.deepEqual(selected,{files:[png,jpeg]});
  const items=[{kind:'string'},{kind:'file',getAsFile:()=>null},{kind:'file',getAsFile:()=>png}];
  assert.deepEqual(paste.fromEvent(event({items})),{files:[png]});
  assert.equal(paste.fromEvent(event({files:[text]})),null);
});

test('normal text, editable fields, dialogs and already handled pastes stay native',()=>{
  for(const plain of ['A prompt with '+link,link+'\n'+link,'@Image1','']){
    assert.equal(paste.fromEvent(event({plain})),null);
  }
  assert.equal(paste.fromEvent({}),null);
  assert.equal(paste.fromEvent({...event({files:[png]}),defaultPrevented:true}),null);
  for(const selector of ['input','select','dialog','[role="textbox"]','textarea']){
    const target={id:'other',closest(s){return s.split(',').includes(selector)?this:null}};
    assert.equal(paste.fromEvent(event({files:[png],target})),null,selector);
  }
  assert.equal(paste.fromEvent(event({files:[png],target:{isContentEditable:true}})),null);
  const target={id:'prompt',closest(s){return s==='textarea'?this:null}};
  assert.equal(paste.fromEvent(event({plain:link,target})),null);
  assert.equal(paste.fromEvent(event({files:[png],plain:'caption',target})),null);
  assert.deepEqual(paste.fromEvent(event({files:[png],target})),{files:[png]});
});

test('direct links preserve signed query strings and reject unsafe schemes and credentials',()=>{
  assert.deepEqual(paste.fromEvent(event({plain:'  '+link+'\n'})),{url:link});
  assert.deepEqual(paste.fromEvent(event({uri:'# source\r\n'+link+'\r\n',plain:'caption'})),{url:link});
  assert.equal(paste.publicURL(link).href,link);
  for(const value of ['http://example.test/photo','https://user:pass@example.test/photo','file:///photo','data:image/png,abc','invalid']){
    assert.throws(()=>paste.publicURL(value),/HTTPS/);
  }
});

test('image slots respect mode limits, multiple roles and placeholders on future models',()=>{
  const first={id:'start',kind:'image',max:1},last={id:'end',kind:'image',max:1};
  const mode={roles:[first,last,{id:'extra',kind:'image',max:0},{id:'clip',kind:'video',max:1}]};
  assert.deepEqual(paste.roles({roles:[]},[]),[]);
  assert.deepEqual(paste.roles(mode,[]),[first,last]);
  const refs=[{role:'start'},{role:'end',empty:true}];
  assert.deepEqual(paste.roles(mode,refs),[last]);
  refs[1].empty=false;
  assert.deepEqual(paste.roles(mode,refs),[]);
});

test('Paste button takes only one format per image, preserving bytes and filenames',async()=>{
  const blob=new Blob(['screenshot'],{type:'image/png'});
  const result=await paste.read(clipboard({'image/png':blob,'image/jpeg':jpeg,'text/plain':new Blob([link])},{'image/jpeg':jpeg}));
  assert.deepEqual(result.files,[blob,jpeg]);
  const [first,second]=result.files.map(paste.imageFile);
  assert.equal(first.name,'Clipboard-1.png');
  assert.equal(first.type,blob.type);
  assert.equal(await first.text(),'screenshot');
  assert.equal(second,jpeg);
  assert.throws(()=>paste.imageFile(new Blob([],{type:'image/svg+xml'}),0),/PNG/);
});

test('Paste button accepts links and reports how to paste when reads are unavailable',async()=>{
  assert.deepEqual(await paste.read(clipboard({'text/plain':new Blob([link])})),{url:link});
  assert.equal(await paste.read(clipboard({'text/plain':new Blob(['ordinary text'])})),null);
  await assert.rejects(paste.read(undefined),/Ctrl\+V/);
  await assert.rejects(paste.read({async read(){throw Error('denied')}}),/Ctrl\+V/);
});
