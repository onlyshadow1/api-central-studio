'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createServer}=require('./server.cjs');
const {createRegistry,compatibleQuote}=require('./custom-providers.cjs');
const {publicCatalog}=require('./catalog-sync.cjs');
const key='synthetic-private-credential',baseUrl='https://vendor.example.org/media/v1';
const input={key,baseUrl,name:'Media Service',auth:'api-key',protocol:'compatible'};
const image={id:'photo-v1',type:'image',endpoints:['images/edits','images/generations'],tag_format:'@Image1'};
function folder(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'provider-registry-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir
}
function boot(directory,request){
 const providers=[];
 const crypt=(text,save)=>save?Buffer.from(text).toString('base64'):Buffer.from(text,'base64').toString();
 const registry=createRegistry({directory,providers,request,register(){},crypt});
 return {providers,registry}
}
test('profiles restore without network, bind credentials to the selected endpoint and retain historical IDs',async t=>{
 const directory=folder(t),files=path.join(directory,'custom-providers-v1');
 let rows=[image],calls=0;
 const request=async(url,o)=>{
   calls++;assert.equal(o.key,key);assert.equal(o.auth,'api-key');assert.equal(url,baseUrl+'/models');return {data:rows}
 };
 const {registry,providers}=boot(directory,request);
 await assert.rejects(registry.add({...input,baseUrl:'https://localhost/path'}),/public HTTPS/);
 await assert.rejects(registry.add({...input,name:key}),/private/);
 assert.equal(calls,0);
 const {id}=await registry.add(input);
 const file=path.join(files,id+'.json');
 assert.equal(calls,1);
 assert(!fs.readFileSync(file,'utf8').includes(key));
 assert(!JSON.stringify(publicCatalog(providers)).includes(key));
 assert.equal(publicCatalog(providers)[0].credential,undefined);
 await assert.rejects(registry.add(input),/already in use/);
 fs.writeFileSync(path.join(files,'custom-12345678-1234-1234-1234-123456789012.json'),'{broken');
 const [p]=boot(directory,request).providers;
 assert.equal(calls,1);assert.equal(p.id,id);assert.equal(p.readKey(),key);
 rows=[{id:image.id,type:'video'}];
 await assert.rejects(p.update({},key),/different media type/);
 assert.equal(p.models[0].output,'image');
 rows=[];
 await assert.rejects(p.update({},key),/No compatible/);
 assert.equal(p.models[0].id,image.id);
 rows=[{id:'new',type:'video'}];
 assert.equal(await p.update({baseUrl:'https://other.example.org',auth:'bearer'},key),1);
 assert.equal(p.models[0].id,'new');assert(p.models[0].newUntil>Date.now());
 assert(p.models.find(m=>m.id===image.id).unavailable);
 assert.equal(boot(directory,request).providers[0].models[0].id,'new');
 const tampered=JSON.parse(fs.readFileSync(file,'utf8'));
 tampered.config.baseUrl='https://other.example.org';
 fs.writeFileSync(file,JSON.stringify(tampered));
 assert.throws(()=>boot(directory,request).providers[0].readKey(),/Reconnect/);
});
test('manual and direct setup use distinct credentials, manual rates and explicit moderation support',async t=>{
 const directory=folder(t);let calls=0;
 const {registry,providers}=boot(directory,async(url,o)=>{
   calls++;assert.equal(url,'https://api.openai.com/v1/models');assert.equal(o.key,'second-key-private');return {data:['gpt-image-1','chat']}
 });
 await registry.add({...input,manualOnly:true,manual:[{kind:'video-ref',id:'clips',durations:[4,8],rate:0.05}]});
 const [p]=providers;
 assert.equal(calls,0);assert.equal((await p.balance()).manual,true);
 assert.equal(compatibleQuote(p.models,{model:'clips',outputs:2,duration:8}).usd,0.8);
 await registry.add({...input,name:'',protocol:'direct',key:'second-key-private'});
 assert.equal(calls,1);assert.equal(providers[1].models.length,1);assert(providers[1].models[0].lowModeration);
 p.forget();
 const all=boot(directory,()=>assert.fail()).providers;
 assert.equal(all.find(x=>x.id===p.id).readKey(),'');
 assert.equal(all.find(x=>x.id!==p.id).readKey(),'second-key-private');
});
test('ID-only catalogs prompt for tasks before persisting a provider',async t=>{
 const directory=folder(t);
 const {registry,providers}=boot(directory,async()=>({data:['unclear-v1','../invalid']}));
 const pending=await registry.add(input);
 assert.deepEqual(pending.ids,['unclear-v1']);
 assert.equal(providers.length,0);
 assert.deepEqual(fs.readdirSync(directory),[]);
 await registry.add({...input,manual:[{id:'unclear-v1',kind:'both'}]});
 assert.equal(providers[0].models[0].modes.length,2)
});
test('only explicit USD unit rates and input limits inform compatible model estimates',async t=>{
 const directory=folder(t);
 const {registry,providers}=boot(directory,async()=>({models:[{...image,max_input_images:3,pricing:{usd_per_image:0.05}},
   {type:'video',id:'v1',rate:1,durations:[4]},{type:'video',id:'v2',usd_per_second:0.2,durations:[4]}]}));
 await registry.add({...input,manual:[{id:image.id,kind:'both',tagFormat:'@Image1'}]});
 const [p]=providers;
 assert.equal(p.models[0].modes[1].roles[0].max,3);
 assert.equal(p.quote({model:image.id,outputs:2}).usd,0.1);
 assert.equal(p.quote({model:'v1',outputs:1,duration:4}).unknown,true);
 assert.equal(p.quote({model:'v2',outputs:2,duration:4}).usd,1.6);
});
test('registration rejects failures without saving keys or profiles',async t=>{
 const directory=folder(t);
 const {registry,providers}=boot(directory,async()=>{throw Error('rejected '+key)});
 await assert.rejects(registry.add(input),e=>!e.message.includes(key));
 assert.equal(providers.length,0);
 assert.deepEqual(fs.readdirSync(directory),[])
});
test('Windows profile survives restart, checks costs, downloads once and offers Camera Room only after approval',
 {skip:process.platform!=='win32'},async t=>{
 const directory=folder(t);
 const host='127.0.0.1:43917',origin='http://'+host;
 let server,generated=0,downloads=0,runs=0;
 async function customRequest(url,o){
   assert.equal(o.key,key);
   if(url===baseUrl+'/models')return {data:[image,'sora-2']};
   if(url===baseUrl+'/videos'){generated++;return {id:'job1',status:'queued'}}
   if(url===baseUrl+'/videos/job1')return {id:'job1',status:'completed'};
   if(url===baseUrl+'/videos/job1/content'){
     downloads++;return new Response(Buffer.concat([Buffer.from('0000ftypmp42'),Buffer.alloc(2048)]))
   }
   throw Error('Unexpected provider request')
 }
 async function start(){
   server=createServer({directory,origin,providers:[],customRequest,cameraRoom:async()=>{runs++;throw Error('No export expected')}});
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 }
 async function stop(){if(server.listening)await new Promise(resolve=>server.close(resolve))}
 function call(route,body={},provider,from=origin){
   return new Promise((resolve,reject)=>{
     const req=http.request({host:'127.0.0.1',port:server.address().port,path:'/'+route,method:'POST',
       headers:{Host:host,Origin:from,'X-Studio':'1',...(provider?{'X-Provider':provider}:{})}},res=>{
         let raw='';res.on('data',chunk=>raw+=chunk);res.on('end',()=>resolve({status:res.statusCode,...JSON.parse(raw||'{}')}))
       });
     req.on('error',reject);req.end(JSON.stringify(body))
   })
 }
 await start();t.after(stop);
 assert.equal((await call('provider-add',input,undefined,'https://example.org')).status,403);
 const added=await call('provider-add',input);assert.equal(added.status,200);
 const id=added.provider.id;
 assert(!JSON.stringify(added).includes(key));
 await stop();await start();
 assert.deepEqual(await call('info',{},id),{status:200,connected:true,saved:true});
 const edit={provider:id,model:'photo-v1',mode:'edit',prompt:'Test @image_1',showReferences:true,
   refs:[{role:'referenceImages',kind:'image',url:'https://example.org/photo'}]};
 assert.deepEqual((await call('validate',edit,id)).labels,['@Image1']);
 const video={provider:id,model:'sora-2',mode:'generate',prompt:'Test',estimate:null};
 assert.equal((await call('quote',video,id)).unknown,true);
 assert.equal((await call('generate',video,id)).status,400);
 assert.equal(generated,0);
 const receipt=await call('generate',{...video,acceptUnknownPrice:true},id);
 assert.equal(receipt.id,'job1');
 const task={provider:id,model:video.model,id:receipt.id};
 const saved=await call('status',task,id);
 assert.equal(saved.state,'succeeded');
 assert.equal((await call('archive',task,id)).url,saved.url);
 const state=await call('camera-status',{...task,index:0,localUrl:saved.url},id);
 assert.equal(state.status,'idle');
 assert.equal(runs,0);assert.equal(downloads,1);assert.equal(generated,1);
 await call('disconnect',{},id);
 assert.deepEqual(await call('info',{},id),{status:200,connected:false,saved:false});
 assert.equal((await call('archive-check',task,id)).url,saved.url);
});
