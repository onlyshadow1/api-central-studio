'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createCatalogSync,publicCatalog}=require('./catalog-sync.cjs');
const {groups,forMode}=require('./public/catalog.js');
const {resolve}=require('./public/model-preferences.js');
const {createServer}=require('./server.cjs');
const image={id:'new',output:'image',name:'New'},video={id:'original',output:'video',name:'Original'},text={id:'chat',output:'text',name:'Chat'};
function temp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'model-discovery-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir
}
test('refresh is shared, isolates failures and restores a last good list after offline restart',async t=>{
 const dir=temp(t),one={id:'one',models:[video]},two={id:'two',models:[image]};
 let calls=0;
 const adapters={one:{async discover(){calls++;return [video,image]},install(rows){one.models=rows}},
   two:{async discover(){throw Error('offline')},install(){throw Error('unexpected')}}};
 const sync=createCatalogSync(dir,[one,two],adapters);
 const [a,b]=await Promise.all([sync.refresh(),sync.refresh()]);
 assert.equal(calls,1);assert.deepEqual(a,b);assert.equal(a[0].added,1);assert.equal(a[1].source,'bundled');
 one.models=[video];adapters.one.discover=async()=>[];
 const after=createCatalogSync(dir,[one],adapters);
 assert.deepEqual(one.models,[video,image]);assert.equal((await after.refresh())[0].source,'previous');
 assert.deepEqual(one.models,[video,image]);
 fs.writeFileSync(path.join(dir,'model-cache-v1','one.json'),'{');
 one.models=[video];createCatalogSync(dir,[one],adapters);assert.deepEqual(one.models,[video])
});
test('discovery exposes only media, requires local app origin and never accesses an account',async t=>{
 const p={id:'one',models:[video,text],secret:'private'};
 let calls=0;
 const server=createServer({directory:temp(t),providers:[p],adapters:{one:{async discover(){calls++;return [image,video,text]},install(rows){p.models=rows}}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const request=(path,method,origin)=>new Promise((resolve,reject)=>{
   const req=require('node:http').request({host:'127.0.0.1',port:server.address().port,path,method,headers:{Host:'127.0.0.1:43917',Origin:origin||'http://127.0.0.1:43917','X-Studio':'1','X-Provider':'one'}},res=>{
     let s='';res.on('data',v=>s+=v);res.on('end',()=>resolve({status:res.statusCode,data:s&&JSON.parse(s)}))
   });req.on('error',reject);req.end(method==='POST'?JSON.stringify({model:'chat'}):undefined)
 });
 assert.equal((await request('/catalog-refresh','POST','https://bad.invalid')).status,403);assert.equal(calls,0);
 const {data}=await request('/catalog-refresh','POST');assert.equal(calls,1);
 const expiry=data.providers[0].models[0].newUntil;
 assert.ok(expiry>Date.now());
 assert.deepEqual(data.providers,[{id:'one',models:[{...image,newUntil:expiry},video]}]);
 assert.deepEqual((await request('/providers.json','GET')).data,data.providers);
 assert.equal((await request('/generate','POST')).status,400);
});
test('NEW lasts seven days from first discovery across restarts, outages and model renames',async t=>{
 const dir=temp(t),p={id:'demo',models:[video]};
 let now=Date.UTC(2026,11,9),rows=[image,video];
 const adapters={demo:{async discover(){return rows},install(list){p.models=list}}};
 const start=()=>createCatalogSync(dir,[p],adapters,()=>now);
 let sync=start();assert.equal(sync.catalog()[0].models[0].newUntil,undefined);
 await sync.refresh();const expiry=sync.catalog()[0].models[0].newUntil;
 assert.equal(expiry,now+7*86400000);
 now+=86400000;rows=[video];await sync.refresh();
 sync=start();rows=[{...image,name:'Renamed'},video];await sync.refresh();
 assert.equal(sync.catalog()[0].models[0].newUntil,expiry);
 now=expiry;assert.equal(start().catalog()[0].models[0].newUntil,undefined)
});
test('provider release tags and newly discovered models break capability ties',()=>{
 const {isNew}=require('./public/catalog.js');
 const fresh={...image,name:'Zulu',tags:['new']},old={...image,id:'old',name:'Alpha'};
 const core={...image,id:'core',legacyCoreML:true};
 assert.ok(isNew(fresh));assert.ok(!isNew(old));
 assert.deepEqual(groups([old,core,fresh]).map(g=>g.items),[[fresh,old],[core]])
});
test('media picker omits other formats, preserves default order and resolves mode-specific settings',()=>{
 const p={models:[video,text,image,{output:'audio'}]};
 assert.deepEqual(groups(p.models).map(g=>g.items),[[image],[video]]);
 assert.deepEqual(publicCatalog([p])[0].models,[video,image]);
 const base={id:'base',ratios:[],resolutions:['720p'],durations:[],options:[],modes:[{id:'original'},{id:'edit',resolutions:['1K','2K','4K'],promptMax:1200}]};
 const edited=forMode(base,'edit');assert.equal(edited.id,'base');assert.equal(edited.promptMax,1200);
 assert.equal(resolve({resolution:'2k'},edited).resolution,'2K');assert.deepEqual(base.resolutions,['720p']);
});
test('every bundled image and video mode has a selectable configuration',()=>{
 for(const id of ['gengen','wanapi','apipod','sogni']){
   const provider=require('./'+id+'.cjs');
   const [catalog]=publicCatalog([provider]);
   assert.ok(catalog.models.length);assert.equal(new Set(catalog.models.map(m=>m.id)).size,catalog.models.length);
   for(const m of catalog.models){
     assert.ok(m.name&&m.modes.length,m.id);
     for(const mode of m.modes){
       const active=forMode(m,mode.id),settings=resolve({mode:mode.id},active);
       assert.equal(settings.mode,mode.id);
       assert.ok(Array.isArray(mode.roles)&&Number.isFinite(active.promptMax),m.id);
       for(const opt of active.options)if(opt.type==='select')assert.ok(opt.values?.length,m.id+' '+opt.id)
     }
   }
 }
});

test('provider labels determine policy independently of filter settings and release dates',()=>{
 const {policy}=require('./public/catalog.js');
 assert.equal(policy({...image,tags:['standard','uncensored']},'sogni'),'open');
 assert.equal(policy({...image,id:'seedream-5.5-spicy-edit'},'apipod'),'open');
 assert.equal(policy({...video,id:'wan-3.0-spicy'},'gengen'),'open');
 assert.equal(policy({...video,safetyFlags:['nsfw_checker']},'wanapi'),'switch');
 assert.equal(policy({...image,filterPaths:['contentPreFilter']},'gengen'),'standard');
 assert.equal(policy({...image,name:'Spicyness'},'apipod'),'standard');
});
test('quality, reference support and resolution take priority over NEW, without sorting source arrays',()=>{
 const base={...video,id:'example-spicy',resolutions:['720p'],tags:['new']};
 const high={...video,id:'quality-spicy',resolutions:['4K']};
 const rich={...video,id:'reference-spicy',modes:[{roles:[{max:10}],resolutions:['4K']}]};
 const raw=[video,base,rich,high,image],before=[...raw];
 assert.deepEqual(groups(raw,'apipod').map(g=>g.items),[[image],[rich,high,base],[video]]);
 assert.deepEqual(raw,before);
});
test('rankings include every bundled model once, retain separate media groups and use provider-specific leaders',()=>{
 for(const id of ['apipod','wanapi','sogni']){
   const models=publicCatalog([require('./'+id+'.cjs')])[0].models;
   const result=groups(models,id);
   assert.deepEqual(result.flatMap(g=>g.items.map(m=>m.id)).sort(),models.map(m=>m.id).sort());
   if(id==='wanapi')assert.ok(result.every(g=>g.category!=='open'));
   if(id==='sogni'){
     assert.equal(result[0].items[0].id,'seedream-5-5-uncensored');
     assert.equal(result.find(g=>g.category==='standard'&&g.kind==='image').items[0].id,'gpt-image-2.6-sunburst');
   }
 }
});
