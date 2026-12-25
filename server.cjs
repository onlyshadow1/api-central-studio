'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {ResultArchive}=require('./results.cjs');
const {referenceSlots,buildRequest}=require('./reference-bindings.cjs');
const {taskResult}=require('./task-timeout.cjs');
const gengen=require('./gengen.cjs');
const {createCatalogSync,isMedia,displayModel}=require('./catalog-sync.cjs');
const {supportsLowModeration,quoteInput}=require('./public/catalog.js');
const lab=require('./lab-config.cjs');
function crypt(value,save){
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
 'Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $e=[Text.Encoding]::UTF8; $p=[Security.Cryptography.ProtectedData];'+
 (save?'[Convert]::ToBase64String($p::Protect($e.GetBytes($v),$null,"CurrentUser"))':'$e.GetString($p::Unprotect([Convert]::FromBase64String($v),$null,"CurrentUser"))')],{input:value,encoding:'utf8',windowsHide:true,timeout:10000});
 if(r.status!==0||!r.stdout.trim()) throw Error('Windows could not access the saved key. Reconnect your account.');
 return r.stdout.trim();
}

async function read(req,cap){
 let size=0,chunks=[];
 for await(const b of req){size+=b.length;if(size>cap)throw Error('File exceeds the upload limit.');chunks.push(b)}
 return Buffer.concat(chunks);
}
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.jpg':'image/jpeg','.ttf':'font/ttf','.txt':'text/plain','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.png':'image/png'};

// Capture only the identifiers and original account needed to check this task.
function monitorFields(account,model,key){
 const p=account.provider;
 return {provider:p.id,model,current:()=>account.key===key,
   poll:async id=>taskResult(await p.poll(model,id,key),id)};
}

// Generation requests select a registered adapter, never an arbitrary destination.
function createServer({adapters={},providers,cameraRoom,customRequest,referenceRequest,resolveVideo,origin=lab.origin,
 directory=lab.dataDirectory,phoneStore=null}={}){
 const results=new ResultArchive(path.join(directory,'results'));
 const alerts=phoneStore?require('./phone-alerts.cjs').createPhoneAlerts({directory,crypt,audience:()=>phone.audience()}):null;
 const phone=require('./lab-phone.cjs').createPhoneService({store:phoneStore,alerts});
 const events=require('./studio-events.cjs').createStudioEvents({enabled:()=>alerts?.enabled(),notify:alerts?.notify});
 const sharedLibrary=require('./lab-library.cjs').createLibrary(directory,read);
 const shareInbox=require('./share-inbox.cjs').createInbox({directory,notify:alerts?.notify,resolveVideo:resolveVideo||require('./share-video.cjs').resolveVideo});
 // Each archived result and export receipt belongs to the lab. Only an
 // explicitly confirmed export can write to the real READY and Drive folders.
 const cameraJobs=require('./camera-jobs.cjs').createCameraJobs({directory,results,cameraRoom,notify:alerts?.notify});
 results.inUse=cameraJobs.active;
 providers ??= [require('./apipod.cjs'),gengen,require('./wanapi.cjs'),require('./sogni.cjs'),require('./openai.cjs').createOpenAI(results)];
 providers=[...providers];
 const accounts=new Map();
 function register(provider){
   const {id}=provider;
   if(!/^[a-z][a-z0-9-]*$/.test(id)||accounts.has(id))throw Error('Invalid or duplicate provider ID.');
   // Preserve the existing Windows key and result identifiers for GenGen.
   const secret=path.join(directory,id==='gengen'?'account.bin':'account-'+id+'.bin');
   accounts.set(id,{provider,secret});
 }
 providers.forEach(register);
 const openAI=accounts.get('openai');
 const vision=require('./reference-ai.cjs').createReferenceAI({
   directory,crypt,request:referenceRequest,
   hasOpenAI:()=>!!openAI&&(!!openAI.key||fs.existsSync(openAI.secret)),
   openaiKey:()=>openAI?.key||(openAI&&fs.existsSync(openAI.secret)?crypt(fs.readFileSync(openAI.secret,'utf8'),false):'')
 });
 const registry=require('./custom-providers.cjs').createRegistry({directory,providers,register,results,crypt,request:customRequest});
 const sync=createCatalogSync(directory,providers,adapters);
 const describe=id=>sync.catalog().find(p=>p.id===id);
async function handle(req,res){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; img-src 'self' blob: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline'");
 if(req.headers.host!==origin.slice(7))return res.writeHead(403).end();
 const u=new URL(req.url,origin),route=u.pathname;
 if((req.method==='GET'||req.method==='HEAD')&&route.startsWith('/results/')){
   return results.serve(route,req,res);
 }
 if(req.method==='GET'){
 if(route==='/lab-health'){
   res.setHeader('Content-Type','application/json');
   return res.end(JSON.stringify({app:lab.app}));
 }
 if(route==='/providers.json'){
   res.setHeader('X-Camera-Available',cameraRoom||require('./camera-room.cjs').configured?.()?'1':'0');
   res.setHeader('Content-Type','application/json');
   return res.end(JSON.stringify(sync.catalog()));
 }
 const name=route==='/'?'index.html':route.slice(1);
 if(!/^[\w.-]+$/.test(name)||!types[path.extname(name)])return res.writeHead(404).end();
 const file=path.join(__dirname,'public',name);
 if(!fs.existsSync(file))return res.writeHead(404).end();
 res.setHeader('Content-Type',types[path.extname(name)]);return fs.createReadStream(file).pipe(res);
 }
 if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-studio']!=='1')return res.writeHead(403).end();
 res.setHeader('Content-Type','application/json');
 if(route==='/reference-ai')return vision.handle(req,res,read);
 if(route==='/share-video')return shareInbox(req,res,read);
 if(req.url==='/share-file')return shareInbox.upload(req,res,read);
 if(route==='/lab-phone'){
   if(origin!==lab.origin)return res.writeHead(403).end();
   const action=JSON.parse((await read(req,1024)).toString()).action;
   if(!['status','enable','pair','remember','disable'].includes(action))return res.writeHead(400).end();
   const info=await phone.control(action);
   if(info.pairUrl){
     const qr=require('qrcode-generator')(0,'M');
     qr.addData(info.pairUrl);qr.make();
     info.qr=Array.from({length:qr.getModuleCount()},(_,r)=>Array.from({length:qr.getModuleCount()},(_,c)=>qr.isDark(r,c)?'1':'0').join(''));
   }
   return res.end(JSON.stringify(info));
 }
 if(route==='/lab-library')return sharedLibrary(req,res,u.searchParams);
 if(route==='/provider-add'){
   const {id,key,ids,message}=await registry.add(JSON.parse((await read(req,128*1024)).toString()));
   if(ids)return res.end(JSON.stringify({ids,message}));
   accounts.get(id).key=key;
   return res.end(JSON.stringify({provider:describe(id)}));
 }
 if(route==='/catalog-refresh'){
   const checks=await sync.refresh();
   return res.end(JSON.stringify({checks,providers:sync.catalog()}));
 }
 const account=accounts.get(req.headers['x-provider']??'gengen');
 if(!account)throw Error('Unknown API provider.');
 const {provider:p,secret}=account;
 // Local exports do not require a provider connection or a generation request.
 if(route==='/camera-run'||route==='/camera-status'||route==='/camera-reveal'){
   const selected=JSON.parse((await read(req,8192)).toString());
   const start=route==='/camera-run';
   // Only injected test processors lack real destinations. Camera jobs
   // independently require approved === true for any new run.
   if(start&&typeof cameraRoom!=='function'&&(selected?.approved!==true||selected?.confirmLabExport!==true))
     return res.writeHead(403).end(JSON.stringify({error:'Confirm this Character Lab export to READY and Google Drive first.'}));
   const spec=p.models.find(m=>m.id===selected.model);
   if(selected.provider!==p.id||!spec||!isMedia(spec))throw Error('Choose a saved image or video.');
   const scope=p.id==='gengen'?spec.id:[p.id,spec.id];
   const receipt=await cameraJobs.request(scope,selected,spec.output,start);
   if(route==='/camera-reveal'){
     const {revealExport}=require('./camera-room.cjs');
     return res.end(JSON.stringify(await revealExport(receipt,spec.output)));
   }
   return res.end(JSON.stringify(receipt));
 }
 if(account.key===undefined){
   account.key='';
   try{
     if(p.custom)account.key=p.readKey();
     else if(fs.existsSync(secret))account.key=crypt(fs.readFileSync(secret,'utf8'),false)
   }catch{}
 }
 const send=obj=>res.end(JSON.stringify(obj)),k=account.key;
 if(route==='/upload'){
 if(!p.upload)throw Error(p.name+' accepts files only in a confirmed edit.');
 if(!k)throw Error('Connect your API key first.');
 const mime=req.headers['content-type'];
 if(p.id==='sogni'&&!/^image\//i.test(mime))throw Error('Sogni Create accepts images only.');
 if(!/^(image|audio|video)\/[a-z0-9.+-]+$/i.test(mime))throw Error('Unsupported media format.');
 return send({url:await p.upload(k,await read(req,(p.id==='sogni'?20:200)*1024**2),path.basename(u.searchParams.get('name')||'reference'),mime)});
 }
 const type=req.headers['content-type']||'';
 const input=route==='/generate'&&p.parseForm&&/^multipart\/form-data;/i.test(type)
   ?await p.parseForm(await read(req,p.maxFormBytes),type)
   :JSON.parse((await read(req,1024**2)).toString()||'{}');
 if(input.provider!==undefined&&input.provider!==p.id)throw Error('API provider mismatch.');
 const spec=p.models.find(m=>m.id===input.model);
 if(input.model!==undefined&&!spec)throw Error('Unknown model for '+p.name+'.');
 if(spec?.output&&!isMedia(spec)&&['/quote','/validate','/generate'].includes(route))throw Error('Select an image or video model.');
 if(spec&&['/quote','/validate','/generate'].includes(route)){
   const definition=p.id==='gengen'&&spec.modes?displayModel(spec):spec;
   const mode=definition.modes?.find(m=>m.id===input.mode);
   if(input.lowModeration===true&&!supportsLowModeration(definition,mode))throw Error('Low moderation is unavailable for this mode. Check your selection.');
   input.lowModeration=input.lowModeration===true;
   const flags=mode?.safetyFlags??definition.safetyFlags;
   if(flags?.length)input.options={...input.options,...Object.fromEntries(flags.map(flag=>[flag,!input.lowModeration]))};
 }
 if(['/archive','/archive-check','/archive-delete'].includes(route)){
   const {model,id}=input;
   p.validateTask(model,id);
   const scope=p.id==='gengen'?model:[p.id,model];
   const receipt=async()=>{
     if(!k)throw Error('Connect your '+p.name+' API key to save this result.');
     const job=await p.poll(model,id,k);
     if(job.id!==id||job.state!=='succeeded'||!job.url)throw Error(p.name+' has no downloadable result for this task.');
     return job;
   };
   if(p.id==='sogni'&&spec?.output==='image'){
     const action=route==='/archive-delete'?'remove':route==='/archive-check'?'check':'save';
     return send(await results.images(scope,id,input.count??1,action,async()=>{
       const job=await receipt();
       return job.urls?.length?job.urls:[job.url];
     }));
   }
   if(route==='/archive-delete')return send(await results.remove(scope,id));
   if(route==='/archive-check')return send(await results.check(scope,id));
   if(p.custom){
     const saved=await results.check(scope,id);
     if(saved.url)return send(saved);
     await receipt();
     const local=await results.check(scope,id);
     if(!local.url)throw Error('The saved result is unavailable. No new generation was submitted.');
     return send(local);
   }
   if(p.id==='openai'){
     const existing=await results.check(scope,id);
     if(!existing.url)throw Error('The local OpenAI result is unavailable. No edit was resubmitted.');
     return send(existing);
   }
   return send(await results.save(scope,id,async()=>{
     const {url}=await receipt();
     return p.id==='wanapi'&&url==='/wanapi-artifact/'+id?p.fetchArtifact(model,id,k):url;
   },spec?.output));
 }
 // Identical input for the displayed estimate and the final price recheck.
 const quote=()=>p.quote(spec&&isMedia(spec)?quoteInput(input):input,k||undefined);
 switch(route){
 case '/info':return send({connected:!!k,saved:p.custom?p.hasKey():fs.existsSync(secret)});
 case '/provider-update':{
   if(!p.custom)throw Error('Select an added provider.');
   const next=String(input.key||'').trim();
   try{
     const added=await p.update(input,next||k,!!next);
     if(next)account.key=next;
     return send({provider:describe(p.id),added});
   }catch(e){throw Error(next?String(e.message).replaceAll(next,'[private]'):e.message)}
 }
 case '/connect':{
   if(p.custom)throw Error('Use provider settings to connect this key.');
   const next=String(input.key||'').trim();
   let b;
   try{p.validateKey(next);b=await p.balance(next)}
   catch(e){throw Error(next?String(e.message).replaceAll(next,'[private]'):e.message)}
   if(input.save){
     const blob=crypt(next,true);
     fs.mkdirSync(path.dirname(secret),{recursive:true});
     fs.writeFileSync(secret,blob);
   }else fs.rmSync(secret,{force:true});
   if(k&&k!==next)await p.disconnect?.(k);account.key=next;return send(b);
 }
 case '/disconnect':if(k)await p.disconnect?.(k);if(p.custom)p.forget();else fs.rmSync(secret,{force:true});account.key='';return send({});
 case '/quote':return send(await quote());
 }
 if(!k)throw Error('Connect your '+p.name+' API key first.');
 if(route==='/balance')return send(await p.balance(k));
 if(route==='/status')return send(await events.status({...monitorFields(account,input.model,k),id:input.id}));
 if(route==='/validate'){
   buildRequest(p,spec,input);
   if(p.id==='sogni'&&spec?.premiumOnly){
     const [cost,funds]=await Promise.all([quote(),p.balance(k)]);
     checkPremium(cost.credits,funds);
   }
   if(input.showReferences===true&&input.refs?.length&&spec?.modes)
     return send({ok:true,labels:referenceSlots(p.id,spec,input).labels});
   return send({ok:true})
 }
 if(route==='/generate'){
   const request=buildRequest(p,spec,input);
   const estimate=await quote();
   if(p.custom&&estimate.unknown===true&&estimate.usd===null){
     if(input.acceptUnknownPrice!==true||input.estimate!==null)throw Error('Confirm the unknown charge before generating.');
   }else if(!Number.isFinite(estimate.usd)||estimate.usd!==input.estimate||estimate.offline)throw Error('Price changed or unavailable. Refresh the price before generating.');
   // The client sends one project at a time after validating the entire batch.
   if(p.id==='sogni'&&spec?.premiumOnly)checkPremium(estimate.credits/(input.outputs??1),await p.balance(k));
   const task=taskResult(await p.generate(input.model,request,k));
   events.generated({...monitorFields(account,input.model,k),task});
   return send(task);
 }
 throw Error('Unknown request.');
}
 const server=http.createServer((req,res)=>handle(req,res).catch(e=>{
   let message=String(e.message||'Request failed');
   for(const {provider,key} of accounts.values()){
     if(key)message=message.replaceAll(key,'[private]');
     if(provider.redact)message=provider.redact(message);
   }
   if(!res.headersSent)res.writeHead(400,{'Content-Type':'application/json'});
   res.end(JSON.stringify({error:message.slice(0,700)}));
 }));
 if(phoneStore)server.once('listening',phone.restore);
 server.once('close',phone.close);
 server.once('close',events.close);
 return server;
}
function checkPremium(cost,funds){
 if(!Number.isFinite(cost)||cost<=0||!Number.isFinite(funds?.spark))throw Error('Refresh the Premium Spark balance and estimate before generating.');
 const needed=Number((cost-funds.spark).toFixed(8));
 if(needed>0)throw Error('This request needs up to '+Number(cost.toFixed(8))+' Premium Spark. You have '+funds.spark+' Premium Spark and need '+needed+' more. Regular Spark cannot cover the difference.')
}
const server=createServer({directory:require.main===module?lab.prepareLab():lab.dataDirectory,
 phoneStore:require.main===module?require('./phone-store.cjs').createPhoneStore(lab.dataDirectory):null,
 adapters:require.main===module?{
 apipod:require('./apipod-sync.cjs'),gengen:require('./gengen-sync.cjs'),wanapi:require('./wanapi-sync.cjs'),sogni:require('./sogni-sync.cjs')
}:{}});
if(require.main===module)server.listen(lab.port,'127.0.0.1',()=>console.log('Character Lab '+lab.origin));
if(require.main===module)require('./launch.cjs').watchForStop(server);
module.exports=server;
module.exports.createServer=createServer;
