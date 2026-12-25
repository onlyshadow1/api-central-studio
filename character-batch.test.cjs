'use strict';
const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const DraftLibrary=require('./public/draft-store.js');
let fake;
try{fake=require('fake-indexeddb')}catch(error){
  if(error.code!=='MODULE_NOT_FOUND')throw error;
  test.skip('Expose fake-indexeddb@6 via NODE_PATH to check batch drafts',()=>{});
  return
}
beforeEach(()=>{
  globalThis.indexedDB=new fake.IDBFactory();
  globalThis.IDBKeyRange=fake.IDBKeyRange;
});
function batch(){
  const face=new File(['face'],'asset.jpg',{type:'image/jpeg'});
  return ['A','B','C'].map((name,i)=>({name,values:{
    settings:{provider:'apipod',model:'video',lowModeration:i===1},
    prompt:name+' @Video1 @Image1',refs:[
      {kind:'video',file:new File([name],'motion.mp4',{type:'video/mp4'})},
      {kind:'image',file:face}
    ]
  }}))
}
async function studio(){
  const nodes={},events=[],ctx=vm.createContext({
    DraftLibrary,busy:false,providers:[{id:'gengen',models:[{id:'video'}]}],crypto,Event,
    window:{addEventListener(){},dispatchEvent(e){events.push(e.type)}},
    $:id=>nodes[id]??={dataset:{},addEventListener(){},inert:false},
    switchTab(){},example(){},close(){},scene:0
  });
  const create=vm.runInContext(fs.readFileSync(__dirname+'/public/draft.js','utf8')+'\ncreateDraftStore',ctx);
  let displayed;
  const draft=create({form:ctx.$('editor'),indicator:ctx.$('status'),
    capture:()=>displayed,restore:data=>{displayed=data}});
  await draft.init();
  return {draft,ctx,nodes,events,editor:()=>displayed}
}
test('atomic import preserves edits, opens the first and advances in order after edits without a generation',async()=>{
  const {draft,editor,nodes,events}=await studio(),lib=draft.library;
  const old=await lib.active();
  editor().prompt='keep my work';
  assert.equal(await draft.fromLab(batch()),true);
  assert.equal((await lib.load(old)).values.prompt,'keep my work');
  const items=await lib.list();
  assert.deepEqual(items.map(i=>i.name),['A','B','C','Draft 1']);
  assert.equal(new Set(items.map(i=>i.id)).size,4);
  assert.equal(await lib.active(),items[0].id);
  assert.equal(nodes.draftName.textContent,'A');
  assert.equal(await editor().refs[0].file.text(),'A');
  assert.ok(events.includes('labdraftchange'));
  assert.equal(draft.labNext().name,'B');
  assert.equal(draft.labNext().index,2);
  assert.equal(draft.labNext().total,3);
  assert.ok(await draft.openLabNext());
  assert.equal(editor().settings.lowModeration,true);
  assert.equal(await editor().refs[0].file.text(),'B');
  editor().prompt='edit B';
  assert.ok(await draft.openLabNext());
  assert.equal((await lib.load(items[1].id)).values.prompt,'edit B');
  assert.equal(draft.labNext(),null);
  assert.equal(await draft.openLabNext(),false);
  assert.deepEqual((await lib.list()).map(i=>i.name),['A','B','C','Draft 1']);
});
test('reopening, renaming, deleting, and duplicating preserve batch membership and file ownership',async()=>{
  const {draft}=await studio(),lib=draft.library;
  await draft.fromLab(batch());
  const [a,b,c]=await lib.list();
  const reopened=await studio();
  assert.equal(reopened.draft.labNext().name,'B');
  await lib.rename(c.id,'Third');await lib.remove(b.id,b.version);
  assert.ok(await reopened.draft.openLabNext());
  assert.equal(reopened.nodes.draftName.textContent,'Third');
  const duplicate=await lib.duplicate(a.id,'Copy');
  assert.equal((await lib.load(duplicate.id)).labBatch,undefined);
  await lib.remove(a.id,a.version);
  assert.equal(await (await lib.load(c.id)).values.refs[1].file.text(),'face');
  assert.equal(await (await lib.load(duplicate.id)).values.refs[1].file.text(),'face');
});
test('a bad record aborts all files, metadata and active ID changes',async()=>{
  const {draft,nodes}=await studio(),lib=draft.library,id=await lib.active();
  const keys=()=>lib.run(false,async s=>new Promise(resolve=>{
    const r=s.getAllKeys();r.onsuccess=()=>resolve(r.result)
  }));
  const before=await keys(),bad=batch();bad[0].values.settings.invalid=()=>{};
  await assert.rejects(draft.fromLab(bad),/could not be stored/);
  assert.deepEqual(await keys(),before);
  assert.equal(await lib.active(),id);
  assert.equal((await lib.list()).length,1);
  assert.equal(nodes.editor.inert,false);
  assert.ok(await draft.fromLab(batch()));
});
test('busy, overlapping, pending import, and stale-tab attempts cannot alter the current work',async()=>{
  const {draft,ctx,nodes}=await studio(),lib=draft.library;
  ctx.busy=true;await assert.rejects(draft.fromLab(batch()),/submission/);ctx.busy=false;
  draft.importing(1);await assert.rejects(draft.fromLab(batch()),/loading or saving/);draft.importing(-1);
  const first=draft.fromLab(batch());
  await assert.rejects(draft.fromLab(batch()),/loading or saving/);
  await first;
  const active=await lib.load(await lib.active());
  await lib.save(active.id,active.version,{...active.values,prompt:'newer'});
  await assert.rejects(draft.openLabNext(),/another tab/);
  assert.equal(nodes.status.textContent,'Draft conflict');
  await assert.rejects(draft.fromLab(batch()),/warning/);
  assert.equal(await lib.active(),active.id);
  assert.equal((await lib.list()).length,4);
  assert.equal((await lib.load(active.id)).values.prompt,'newer');
});
