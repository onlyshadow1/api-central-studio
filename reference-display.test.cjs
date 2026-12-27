'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {attachmentName,uploadRoles,previewURL}=require('./public/reference-display.js');
const order=require('./public/reference-order.js');

function display(){
  const element=tagName=>({
    tagName,children:[],
    setAttribute(name,value){this[name]=value},
    append(...parts){this.children.push(...parts)},
    replaceChildren(...parts){this.children=parts}
  });
  const document={createElement:element,createDocumentFragment:()=>element('fragment')};
  const context=vm.createContext({document,ReferenceOrder:order});
  const source=fs.readFileSync(__dirname+'/public/reference-display.js','utf8');
  const view=vm.runInContext(source+'\nReferenceDisplay',context);
  return {view,host:element('div')}
}

test('preview tags target the matching thumbnail with repeated, aliased and missing slots',()=>{
  const {host,view}=display();
  const clicks=[];
  const cards=['@Video1','@Image1','@Image2'].map(refTag=>({
    dataset:{refTag},title:'same filename',disabled:refTag==='@Video1',click:()=>clicks.push(refTag)
  }));
  const text='Use # image two, @Image1 and @image_2.\n@Video1 @Audio1 <img onerror="test"> a@image1.com';
  view.labPreview(host,text,{querySelectorAll:()=>cards});
  const parts=host.children[0].children;
  assert.equal(parts.map(p=>typeof p==='string'?p:p.textContent).join(''),text);
  assert.equal(host.translate,false);
  assert.equal(parts.filter(p=>p.className==='refToken missing').length,2);
  for(const part of parts)if(part.tagName==='button')part.onclick();
  assert.deepEqual(clicks,['@Image2','@Image1','@Image2']);
  assert.ok(parts.every(part=>!part.tagName||['button','mark'].includes(part.tagName)));
});

test('a batch preview uses that take’s ordered files and ignores stale tags',()=>{
  const {host,view}=display();
  const text='@Video1 @image_2 @Audio1 @Image1';
  view.batchPreview(host,text,[{kind:'image',name:'first'},{kind:'audio',name:'sound'},{kind:'video',name:'clip'},{kind:'image',name:'second'}]);
  assert.deepEqual(host.children[0].children.filter(p=>p.tagName).map(p=>p.title),['clip','second','sound','first']);
  view.batchPreview(host,text,[{kind:'image',name:'new'}]);
  assert.equal(host.children[0].children.filter(p=>p.className==='refToken missing').length,3);
});

test('picker offers only available local upload roles, keeps specialized slots clear and preserves provider order',()=>{
  const audio={id:'referenceAudios',kind:'audio',max:2};
  const video={id:'referenceVideos',kind:'video',max:4};
  const image={id:'referenceImages',kind:'image',max:1};
  const web={id:'linkOnly',kind:'image',max:2,urlOnly:true};
  const roles=[audio,video,image,web];
  const selected=uploadRoles({roles},[{role:image.id,empty:true}]);
  assert.deepEqual(selected,[image,video,audio]);
  assert.deepEqual(roles,[audio,video,image,web]);
  assert.deepEqual(selected.map(t=>attachmentName(t,selected)),['Add image','Add video','Add audio']);
  assert.deepEqual(uploadRoles({roles},[{role:image.id}]),[video,audio]);
  const source={id:'sourceVideo',name:'Source video',kind:'video',max:1};
  assert.equal(attachmentName(source,[source]),'Source video');
  assert.equal(attachmentName({...video,name:'Extra clips'},[source,video]),'Extra clips');
});

test('local video thumbnails request the first frame without changing the link sent to the provider',()=>{
  const r={kind:'video',preview:'blob:test',url:'https://example.invalid/file.mp4'};
  assert.equal(previewURL(r),'blob:test#t=0.01');
  assert.equal(r.preview,'blob:test');
  assert.equal(previewURL({...r,preview:r.url}),r.url);
  assert.equal(previewURL({...r,kind:'image'}),'blob:test');
});
