'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),vm=require('node:vm'),path=require('node:path'),{Readable}=require('node:stream');
const {createHash}=require('node:crypto'),{createServer}=require('./server.cjs'),{origin}=require('./lab-config.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwMCAO+/lJkAAAAASUVORK5CYII=','base64');
const sha=body=>createHash('sha256').update(body).digest('hex');
const url=(action,id)=>'/lab-library?action='+action+(id?'&id='+id:'');
const empty=()=>({people:[],outfit:[],scene:[],missing:[]});
const scene=()=>({name:'Favorite',id:'fixture',text:'Test description',files:[new File([png],'scene.png',{type:'image/png'})]});
function serverFor(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'character-lab-shared-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const server=createServer({directory,providers:[]});
 async function request(route,body={},headers={},method='POST'){
   const buf=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
   const req=Readable.from([buf]);
   req.method=method;req.url=route;
   req.headers={host:origin.slice(7),origin,'x-studio':'1',...headers};
   return new Promise(resolve=>{
     const h=new Headers();
     let status=200;
     server.emit('request',req,{
       setHeader(k,v){h.set(k,v)},
       writeHead(code){status=code;return this},
       end(b){resolve(new Response(b,{status,headers:h}))}
     })
   })
 }
 return {request,directory}
}
// Isolated browser caches communicate with the app entirely in memory.
function browser(request){
 const saved=new Map(),state={uploads:0,downloads:0};
 const db={run:async(write,work)=>work({put:(value,k)=>{assert.ok(write);saved.set(k,structuredClone(value))}},async k=>structuredClone(saved.get(k)))};
 async function fetch(route,{headers,body,method}){
   if(state.offline)throw TypeError('offline');
   assert.notEqual(route,'/lab-assets');
   if(route.startsWith(url('upload')))state.uploads++;
   if(route.startsWith(url('photo')))state.downloads++;
   return request(route,body instanceof Blob?Buffer.from(await body.arrayBuffer()):JSON.parse(body),
     Object.fromEntries(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),v])),method)
 }
 const file=path.join(__dirname,'public','character-library.js');
 const api=vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nCharacterLibrary',{crypto,File,fetch});
 return Object.assign(state,{open:()=>api.open(db),saved})
}
function actor(){
 const files=Array.from({length:4},(_,i)=>new File([png,Buffer.from([i])],'card'+i+'.png',{type:'image/png'}));
 return {name:'Example',id:'actor',text:'',files,roles:['face','face','face','body']}
}
test('a clean phone cannot reset the desktop. Saved files, role labels, edits and deletes sync on refresh',async t=>{
 const {request}=serverFor(t),pc=browser(request),phone=browser(request);
 const a=await pc.open();
 assert.equal((await (await request(url('load'))).json()).manifest,null);
 await a.write('scene',scene());
 assert.equal(pc.uploads,1);
 await a.write('people',actor());
 const b=await phone.open();
 assert.equal(phone.downloads,5);
 assert.equal(b.data.scene[0].name,'Favorite');
 assert.equal(b.data.scene[0].files[0].name,'scene.png');
 assert.deepEqual([...b.data.people[0].roles],['face','face','face','body']);
 const person=b.data.people[0];
 await b.write('people',{...person,name:'Renamed',files:person.files.slice(1),roles:['both','face','body']});
 assert.equal(phone.uploads,0);
 await assert.rejects(a.write('scene',a.data.scene[0],true),/another device/);
 const newer=await pc.open();
 assert.equal(pc.downloads,0);
 assert.equal(newer.data.people[0].name,'Renamed');
 assert.deepEqual([...newer.data.people[0].roles],['both','face','body']);
 await newer.write('scene',newer.data.scene[0],true);
 assert.equal((await request(url('photo',sha(png)))).status,404);
 assert.equal((await phone.open()).data.scene.length,0)
});
test('per-person reference choices sync across devices and preserve the difference between legacy and all enabled',async t=>{
 const {request}=serverFor(t),pc=browser(request),phone=browser(request);
 const a=await pc.open();
 await a.write('people',actor());
 const b=await phone.open();
 assert.equal(Object.hasOwn(b.data.people[0],'excluded'),false);
 await b.write('people',{...b.data.people[0],excluded:[0,2]});
 const newer=await pc.open();
 assert.deepEqual([...newer.data.people[0].excluded],[0,2]);
 assert.equal(newer.data.people[0].files.length,4);
 await newer.write('people',{...newer.data.people[0],excluded:[]});
 const again=await phone.open();
 assert.deepEqual([...again.data.people[0].excluded],[]);
 assert.equal(phone.uploads,0);
 const {manifest}=await (await request(url('load'))).json();
 for(const invalid of [null,'1',[-1],[4],[1.5],[1,1],['1'],[0,1,2,3]]){
   manifest.people[0].excluded=invalid;
   const result=await request(url('save'),{expected:manifest.version,manifest});
   assert.equal(result.status,400);
   await assert.rejects(again.write('people',{...again.data.people[0],excluded:invalid}),/Invalid library entry/)
 }
});
test('the library starts empty and never reads a local starter directory',async t=>{
 const {request}=serverFor(t),pc=browser(request),a=await pc.open();
 assert.deepEqual(a.data.people.length+a.data.scene.length+a.data.outfit.length,0);
 assert.notEqual((await request('/lab-assets',{})).status,200);
 await a.write('outfit',scene());
 assert.equal((await pc.open()).data.outfit[0].name,'Favorite')
});
test('offline edits survive a reload, publish once reconnected and never overwrite concurrent changes',async t=>{
 const {request}=serverFor(t),pc=browser(request),phone=browser(request);
 const a=await pc.open();
 pc.offline=true;
 await a.write('scene',scene());
 assert.equal(a.pending,true);
 assert.equal((await pc.open()).data.scene[0].name,'Favorite');
 pc.offline=false;
 const b=await pc.open();
 assert.equal(b.pending,false);
 assert.equal(pc.uploads,1);
 const other=await phone.open();
 pc.offline=true;
 await b.write('scene',{...b.data.scene[0],name:'PC offline'});
 await other.write('scene',{...other.data.scene[0],name:'Phone version'});
 pc.offline=false;
 const latest=await pc.open();
 assert.equal(latest.conflict,true);
 assert.equal(latest.data.scene[0].name,'PC offline');
 assert.equal((await phone.open()).data.scene[0].name,'Phone version')
});
test('origin, MIME, limits, paths, asset allowlist and optimistic concurrency are enforced on server',async t=>{
 const {request}=serverFor(t),upload=url('upload',sha(png)),headers={'content-type':'image/png'};
 for(const invalid of [{origin:'https://example.org'},{host:'example.org'},{'x-studio':'0'}])
   assert.equal((await request(url('load'),{},invalid)).status,403);
 assert.equal((await request(url('load'),{},{} ,'GET')).status,404);
 assert.equal((await request(upload,png,{'content-type':'image/jpeg'})).status,400);
 assert.equal((await request(upload,png,{...headers,'content-length':20*1024**2+1})).status,413);
 assert.equal((await request(url('upload',sha('bad')),Buffer.from('bad'),headers)).status,400);
 assert.equal((await request(url('upload','../../account.bin'),png,headers)).status,400);
 assert.equal((await request(upload,png,headers)).status,200);
 assert.equal((await request(url('photo',sha(png)))).status,404);
 for(const bad of [{asset:'../../secret'},{hash:sha(png),name:'../secret.png'},{hash:sha('absent'),name:'scene.png'}]){
   const manifest={...empty(),scene:[{...scene(),files:[bad]}]};
   assert.equal((await request(url('save'),{expected:null,manifest})).status,400)
 }
 const saved=await Promise.all([1,2].map(()=>request(url('save'),{expected:null,manifest:empty()})));
 assert.deepEqual(saved.map(x=>x.status).sort(),[200,409])
});
