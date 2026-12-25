'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const MediaCatalog=require('./public/catalog.js');
const source=fs.readFileSync(__dirname+'/public/character-queue.js','utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function wait(check){
  for(let n=0;n<100;n++){if(check())return;await tick()}
  throw Error('Expected UI state never appeared')
}
function fixture(id='apipod'){
  const calls=[],archive=[],tracking=[],receipts=[],snapshots=[],events=[],dialogs=[];
  const nodes={dialog:new EventTarget(),provider:{},editor:{},generate:{},close:{}};
  const $=k=>nodes[k];
  function modal(title,html){
    dialogs.push({title,html});nodes.dialog.open=true;
    for(const key of Object.keys(nodes))if(key.startsWith('queue'))delete nodes[key];
    for(const match of html.matchAll(/id="(queue\w+)"/g))nodes[match[1]]={disabled:false}
  }
  function close(){nodes.dialog.open=false;nodes.dialog.dispatchEvent(new Event('close'))}
  const provider={id,name:id==='apipod'?'APIPod':'GenGen',models:[{id:'model',name:'Video Model'}]};
  const records=[1,2].map(n=>({
    name:'<source'+n+'>',
    values:{prompt:'Take '+n,settings:{provider:id,model:'model',mode:'r2v',outputs:1,duration:n,lowModeration:true},
      refs:[{role:'clips',kind:'video',seconds:n,name:'file '+n+'.mp4',file:new Blob(['test'],{type:'video/mp4'})},
        {role:'cards',kind:'image',name:'<face>.png',file:new Blob(['card'],{type:'image/png'})}]}
  }));
  let count=0;
  const ctx=vm.createContext({Blob,structuredClone,crypto,MediaCatalog,provider,$,modal,close,
    busy:false,accountRevision:2,service:s=>s.provider===provider.id?provider:null,
    esc:s=>String(s).replaceAll('<','&lt;').replaceAll('>','&gt;'),dollars:n=>'$'+n.toFixed(2),num:String,
    window:{labQueueStatus:s=>events.push(s),openCharacterHistory:()=>events.push('Open History')},
    historyItems:[],track:j=>tracking.push(j),archiveResult:j=>archive.push(j),refresh:s=>events.push(s),
    podJobQuote:t=>({estimatedUsd:t.usd,preDeduct:t.preDeduct}),
    mediaHistory:{
      async snapshot(data){snapshots.push(data);return {snapshotKey:'key'+snapshots.length}},
      async save(item){receipts.push(structuredClone(item))},
      async remove(item){events.push('removed')}
    },
    async post(path,data,mime,host){
      calls.push({path,data,mime,host});
      const result=await ctx.override?.(path,data);
      if(result!==undefined)return result;
      if(path==='info')return {connected:true};
      if(path==='validate')return {ok:true,labels:['@Video1','@Image1']};
      if(path==='quote')return {usd:data.duration>0?data.duration/4:0.20,preDeduct:id==='apipod',offline:false};
      if(path.startsWith('upload?'))return {url:'https://provider.test/'+calls.length};
      if(path==='generate'){
        assert.equal(receipts.at(-1).state,'failed');
        count++;
        return {state:count===1?'running':'succeeded',id:'task-'+count,url:'https://test.local/result',costUsd:1}
      }
      throw Error('Unexpected fixture request '+path)
    }
  });
  const queue=vm.runInContext(source+'\nCharacterQueue',ctx);
  const requests=path=>calls.filter(r=>r.path.startsWith(path));
  const run=(choice,onConfirm)=>queue.review(records,choice||{provider,spec:provider.models[0]},onConfirm);
  return {ctx,$,events,dialogs,tracking,archive,receipts,snapshots,records,requests,run}
}
test('named, escaped review shows hold and moderation, cancel sends no media or generation',async()=>{
  const f=fixture(),done=f.run();await wait(()=>f.$('queuePay'));
  const {html}=f.dialogs.at(-1);
  assert.match(html,/APIPod/);assert.match(html,/Temporary hold \$0.75/);
  assert.match(html,/Low moderation/);assert.match(html,/Confirm &amp; generate 2/);
  assert.match(html,/&lt;source2&gt;/);assert.match(html,/&lt;face&gt;/);assert.doesNotMatch(html,/<source|<face/);
  assert.equal(f.requests('validate').length,2);assert.equal(f.requests('quote').length,2);
  assert.ok(f.requests('quote').every(({data})=>data.prompt===''&&!data.refs[0].url&&!data.refs[0].file));
  f.$('queueCancel').onclick();assert.equal(await done,0);
  assert.equal(f.requests('upload').length,0);assert.equal(f.requests('generate').length,0);
  assert.equal(f.events.at(-1),'')
});
test('price and validation use the selected host before confirmation, with draft creation deferred until explicit consent',async()=>{
  for(const approve of [false,true]){
    const f=fixture(),host=f.ctx.provider;
    f.ctx.provider={id:'other'};let saves=0;
    const done=f.run(undefined,async()=>{
      saves++;
      assert.equal(f.ctx.busy,false);
      assert.equal(f.$('editor').inert,true);
      assert.equal(f.$('provider').disabled,true);
      assert.equal(f.$('dialog').open,false);
      assert.equal(f.requests('upload').length,0);
      await tick();
      f.ctx.provider=host;f.ctx.accountRevision++;
      return true
    });
    await wait(()=>f.$('queuePay'));
    assert.equal(saves,0);assert.equal(f.ctx.provider.id,'other');
    assert.ok(f.requests('').every(r=>r.host===host.id));
    assert.match(f.dialogs[0].html,/<p>model<\/p>/);
    f.$(approve?'queuePay':'queueCancel').onclick();
    assert.equal(await done,approve?2:0);
    assert.equal(saves,approve?1:0);
    assert.equal(f.requests('generate').length,approve?2:0);
    assert.equal(f.ctx.provider.id,approve?host.id:'other')
  }
});
test('a failed draft save aborts before any upload and resets the queue',async()=>{
  const f=fixture(),done=f.run(undefined,async()=>{throw Error('Draft conflict')});
  await wait(()=>f.$('queuePay'));f.$('queuePay').onclick();
  await assert.rejects(done,/Draft conflict/);
  assert.equal(f.requests('upload').length,0);assert.equal(f.requests('generate').length,0);
  assert.equal(f.ctx.busy,false);assert.equal(f.$('editor').inert,false);
  assert.equal(f.events.at(-1),'')
});
for(const id of ['apipod','gengen'])test(id+' submits frozen drafts once, archives immediately ready results and tracks accepted jobs',async()=>{
  const f=fixture(id),done=f.run();await wait(()=>f.$('queuePay'));
  if(id==='gengen')assert.match(f.dialogs[0].html,/Estimated \$0.75 · 30 credits/);
  f.records[0].values.prompt='Edited after review';f.records[0].values.settings.options={extra:true};
  const confirm=f.$('queuePay').onclick;
  confirm();confirm();await f.run();await done;
  const paid=f.requests('generate');
  assert.equal(f.requests('quote').length,4);
  assert.equal(f.requests('validate').length,4);
  assert.equal(f.requests('upload').length,4);assert.ok(f.requests('upload').every(c=>c.host===id&&c.data instanceof Blob));
  assert.equal(paid.length,2);assert.equal(paid[0].data.prompt,'Take 1');assert.equal(paid[0].data.options,undefined);
  assert.deepEqual(paid.map(({data:d})=>d.estimate),[0.25,0.5]);
  for(const {data} of paid){
    assert.equal(data.outputs,1);assert.equal(data.provider,id);
    assert.ok(data.refs.every(r=>r.url.startsWith('https://provider.test/')&&!r.file))
  }
  assert.equal(f.tracking[0].id,'task-1');assert.equal(f.archive[0].id,'task-2');
  assert.equal(f.receipts.length,4);assert.equal(f.ctx.historyItems.length,2);assert.equal(f.ctx.busy,false);
  assert.equal(f.snapshots[0].prompt,'Take 1');assert.equal(f.snapshots[0].refs[0].file.size,4);
  assert.match(f.dialogs.at(-1).html,/2 of 2 requests accepted/);
  f.$('queueHistory').onclick();assert.equal(f.events.at(-1),'Open History')
});
test('no paid action when estimate, account, reference order or availability changes',async()=>{
  for(const reason of ['price','session','labels','unavailable']){
    const f=fixture(),done=f.run();await wait(()=>f.$('queuePay'));
    if(reason==='session')f.ctx.accountRevision++;
    if(reason==='price')f.ctx.override=path=>path==='quote'?{usd:3}:undefined;
    if(reason==='labels')f.ctx.override=path=>path==='validate'?{ok:true,labels:['a','b']}:undefined;
    if(reason==='unavailable')f.ctx.override=path=>path==='quote'?{usd:1,offline:true}:undefined;
    f.$('queuePay').onclick();assert.equal(await done,0);
    assert.equal(f.requests('upload').length,0);assert.equal(f.requests('generate').length,0);
    assert.equal(f.ctx.busy,false);assert.equal(f.dialogs.at(-1).title,'Batch stopped')
  }
});
test('an interrupted generation never auto-retries or sends the rest of the batch',async()=>{
  const f=fixture(),done=f.run();await wait(()=>f.$('queuePay'));
  f.ctx.override=path=>{if(path==='generate')throw Error('Request timed out https://upload.test/file?sig=secret Bearer token-value')};
  f.$('queuePay').onclick();await done;
  assert.equal(f.requests('generate').length,1);assert.equal(f.requests('upload').length,2);
  assert.match(f.receipts.at(-1).error,/Submission status unknown.*Request timed out/);
  assert.doesNotMatch(JSON.stringify([f.receipts,f.dialogs]),/upload\.test|secret|token-value/);
  assert.equal(f.receipts.at(-1).state,'failed');assert.equal(f.ctx.historyItems.length,1);
  assert.match(f.dialogs.at(-1).html,/Check APIPod history before retrying/);
});
test('shared files upload once per approval, keep their slots and stay separate from identically named copies',async()=>{
  const f=fixture();
  const card=()=>new File(['same bytes'],'portrait.png',{type:'image/png',lastModified:123});
  const shared=card(),copy=card(),background=new Blob(['scene'],{type:'image/png'});
  function image(file){return {kind:'image',role:'cards',name:file.name||'room.png',file}}
  const [a,b]=f.records.map(row=>row.values.refs);
  a.splice(1,1,image(shared),image(background));
  b.splice(1,1,image(copy),image(background),image(shared));
  let upload=0;
  f.ctx.override=(path,data)=>{
    if(path==='validate')return {ok:true,labels:data.refs.map((r,i)=>i?'@Image'+i:'@Video1')};
    if(path.startsWith('upload'))return {url:'https://upload.test/'+(++upload)+'?sig=private'}
  };
  for(const offset of [0,5]){
    const done=f.run();
    await wait(()=>f.$('queuePay'));
    assert.match(f.dialogs.at(-1).html,/5 files will upload to APIPod. Shared references upload once per batch/);
    assert.equal(f.requests('upload').length,offset);
    f.$('queuePay').onclick();assert.equal(await done,2);
    const [first,second]=f.requests('generate').slice(-2).map(r=>r.data.refs.map(ref=>ref.url));
    const links=ids=>ids.map(i=>'https://upload.test/'+(i+offset)+'?sig=private');
    assert.deepEqual([...first],links([1,2,3]));
    assert.deepEqual([...second],links([4,5,3,2]));
    assert.equal(f.requests('upload').length,offset+5);
    assert.equal(f.requests('validate').length,4*(1+offset/5));
    assert.equal(f.requests('quote').length,4*(1+offset/5));
    assert.doesNotMatch(JSON.stringify([f.records,f.snapshots,f.receipts,f.dialogs,f.events]),/upload\.test|sig=private/);
    f.$('queueDone').onclick()
  }
});
test('a shared reference upload failure stops without retrying or creating a paid request',async()=>{
  const f=fixture('gengen');
  f.records[1].values.refs[1].file=f.records[0].values.refs[1].file;
  f.ctx.override=(path,data)=>{if(path.startsWith('upload')&&data.type==='image/png')throw Error('Upload failed.')};
  const done=f.run();await wait(()=>f.$('queuePay'));f.$('queuePay').onclick();
  assert.equal(await done,0);assert.equal(f.requests('upload').length,2);
  assert.equal(f.requests('generate').length,0);assert.equal(f.snapshots.length,0)
});
test('stop interrupts pending uploads and preserves any in-flight receipt',async()=>{
  for(const stopAt of ['upload','generate']){
    const f=fixture(),done=f.run();await wait(()=>f.$('queuePay'));
    f.ctx.override=path=>{if(path.startsWith(stopAt))f.$('queueStop').onclick()};
    f.$('queuePay').onclick();assert.equal(await done,stopAt==='upload'?0:1);
    assert.equal(f.requests('generate').length,stopAt==='upload'?0:1);
    assert.equal(f.ctx.historyItems.length,stopAt==='upload'?0:1);
    assert.equal(f.tracking.length,stopAt==='upload'?0:1);
    assert.equal(f.$('close').disabled,false);assert.equal(f.dialogs.at(-1).title,'Batch stopped')
  }
});
test('unsupported providers and unresolved prices never reach confirmation',async()=>{
  await assert.rejects(fixture('openai').run(),/individually/);
  const f=fixture();
  f.ctx.override=path=>path==='quote'?{unknown:true,usd:null}:undefined;
  await assert.rejects(f.run(),/price/);
  assert.equal(f.dialogs.length,0);assert.equal(f.requests('upload').length,0)
});
test('a failed history write before billing leaves no paid job, and the UI unlocks',async()=>{
  const f=fixture(),done=f.run();await wait(()=>f.$('queuePay'));
  f.ctx.mediaHistory.save=async()=>{throw Error('Storage full')};
  f.$('queuePay').onclick();await done;
  assert.equal(f.requests('generate').length,0);
  assert.ok(f.events.includes('removed'));
  assert.equal(f.ctx.busy,false);assert.equal(f.$('generate').disabled,false);
  assert.match(f.dialogs.at(-1).html,/Storage full/)
});
test('a rejected task with a receipt is retained and stops the rest of the queue',async()=>{
  const f=fixture(),done=f.run();await wait(()=>f.$('queuePay'));
  f.ctx.override=path=>path==='generate'?{state:'failed',id:'job-2',error:'Rejected'}:undefined;
  f.$('queuePay').onclick();await done;
  assert.equal(f.requests('generate').length,1);assert.equal(f.receipts.at(-1).id,'job-2');
  assert.match(f.dialogs.at(-1).html,/Rejected/);assert.equal(f.archive.length,0)
});
test('real bundled video and image model definitions accept the planned reference sequence without network calls',async()=>{
  const {list,prepare}=require('./public/character-models.js');
  const {publicCatalog}=require('./catalog-sync.cjs');
  const {buildRequest,referenceSlots}=require('./reference-bindings.cjs');
  for(const id of ['apipod','gengen'])for(const kind of ['video','image']){
    const p=require('./'+id+'.cjs'),[provider]=publicCatalog([p]),choice=list([provider],kind)[0];
    const source={kind,width:1080,height:1920,seconds:7,file:kind==='video'?
      new File(['a'],'a.mp4',{type:'video/mp4'}):new File(['a'],'a.jpg',{type:'image/jpeg'})};
    const images=[new File(['b'],'b.png',{type:'image/png'}),new File(['c'],'c.jpg',{type:'image/jpeg'})];
    const spec=p.models.find(m=>m.id===choice.spec.id);
    const f=fixture(id);
    f.ctx.provider.models=provider.models;
    f.ctx.override=(path,data)=>{
      if(path==='validate'){
        buildRequest(p,spec,data);
        return {ok:true,labels:referenceSlots(id,spec,data).labels}
      }
      if(path==='generate')buildRequest(p,spec,data)
    };
    f.records.forEach((entry,i)=>{
      const prompt=(kind==='video'?'Use @Video1 @Image1 @Image2':'Use @Image1 @Image2 @Image3')+' take '+i;
      entry.values=prepare(choice,{source,images,prompt})
    });
    const done=f.run(choice);await wait(()=>f.$('queuePay'));f.$('queuePay').onclick();await done;
    assert.equal(f.dialogs.at(-1).title,'Batch submitted');
    assert.equal(f.requests('generate').length,2);assert.equal(f.requests('upload').length,3)
  }
});
