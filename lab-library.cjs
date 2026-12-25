'use strict';
// All paths are generated here, never supplied by a browser. The manifest
// contains only the saved presets, with no generation history or draft data.
const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const groups=['people','outfit','scene'];
const cap=20*1024**2;
const digest=b=>createHash('sha256').update(b).digest('hex');
const hashOK=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const imageError='Use JPG, PNG or WebP images up to 20 MB each.';
function check(ok,message='Invalid library entry.',status=400){
 if(!ok)throw Object.assign(Error(message),{labStatus:status})
}
function contentType(b){
 if(b.length>=24&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&b.toString('latin1',12,16)==='IHDR')return 'image/png';
 if(b.length>=12&&b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
 if(b.length>=20&&b.toString('latin1',0,4)==='RIFF'&&b.toString('latin1',8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(b.toString('latin1',12,16)))return 'image/webp';
 check(false,imageError)
}
function sanitize(data){
 check(Array.isArray(data?.missing)&&data.missing.length===0);
 const out={missing:[...new Set(data.missing)]};
 for(const group of groups){
   const list=data[group],seen=new Set();
   check(Array.isArray(list)&&list.length<=1000);
   out[group]=list.map(item=>{
     const {id,name,text,files,roles,excluded}=item||{};
     check(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id)&&!['constructor','prototype','__proto__'].includes(id)&&!seen.has(id));
     seen.add(id);
     check(typeof name==='string'&&name.trim()&&name.length<=100&&typeof text==='string'&&text.length<=65536);
     check(Array.isArray(files)&&files.length>0&&files.length<=128);
     const entry={id,name,text,files:files.map(ref=>{
       check(hashOK(ref?.hash)&&typeof ref.name==='string'&&/^[^\/\\:\x00-\x1f]{1,255}\.(png|webp|jpe?g)$/i.test(ref.name),imageError);
       return {hash:ref.hash,name:ref.name}
     })};
     if(group==='people'){
       check(Array.isArray(roles)&&roles.length===files.length&&roles.every(x=>['face','body','both'].includes(x)));
       entry.roles=roles;
       // Distinguish an explicit all-enabled choice from a legacy entry
       // that still takes its selection from the device's preferences.
       if(excluded!==undefined){
         check(Array.isArray(excluded)&&excluded.length<files.length&&new Set(excluded).size===excluded.length&&
           excluded.every(i=>Number.isInteger(i)&&i>=0&&i<files.length));
         entry.excluded=excluded
       }
     }
     return entry
   })
 }
 return out
}
function hashes(manifest){
 return new Set(manifest?groups.flatMap(g=>manifest[g].flatMap(i=>i.files.map(r=>r.hash))).filter(hashOK):[])
}
function createLibrary(directory,read){
 const root=path.resolve(directory,'character-library-v1'),manifest=path.join(root,'library.json');
 const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false});
 function folder(){
   if(!stat(root))fs.mkdirSync(root,{recursive:true,mode:0o700});
   const dir=stat(root);
   check(dir.isDirectory()&&!dir.isSymbolicLink()&&fs.realpathSync.native(root).toLowerCase()===root.toLowerCase(),'The local library is unavailable.',503)
 }
 function regular(file,limit){
   const info=stat(file);
   if(!info)return false;
   check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size>0&&info.size<=limit,'The local library is unavailable.',503);
   return true
 }
 const maxJSON=2*1024**2;
 function load(){
   if(!regular(manifest,maxJSON))return null;
   const data=JSON.parse(fs.readFileSync(manifest,'utf8'));
   check(typeof data?.version==='string');
   return {...sanitize(data),version:data.version}
 }
 function atomic(file,bytes){
   const tmp=path.join(root,randomUUID()+'.tmp');
   try{
     fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600,flush:true});
     fs.renameSync(tmp,file)
   }finally{try{fs.unlinkSync(tmp)}catch{}}
 }
 return async function sharedLibrary(req,res,params){
   const action=params.get('action'),id=params.get('id');
   const send=data=>res.end(JSON.stringify(data));
   try{
     folder();
     if(action==='load')return send({manifest:load()});
     if(action==='upload'||action==='photo'){
       check(hashOK(id));
       const file=path.join(root,id+'.blob');
       if(action==='upload'){
         check(!(Number(req.headers['content-length'])>cap),imageError,413);
         const b=await read(req,cap).catch(()=>check(false,imageError,413));
         check(contentType(b)===req.headers['content-type']&&digest(b)===id,imageError);
         if(!regular(file,cap))atomic(file,b);
         return send({hash:id})
       }
       check(hashes(load()).has(id)&&regular(file,cap),'Missing library image.',404);
       const b=fs.readFileSync(file);
       check(digest(b)===id,'Invalid library image.',503);
       res.setHeader('Content-Type',contentType(b));
       return res.end(b)
     }
     check(action==='save');
     let data;
     try{data=JSON.parse((await read(req,maxJSON)).toString('utf8'))}catch{check(false)}
     // Synchronous compare-and-replace has no yield between the version
     // check and rename, including when two clients finish at the same time.
     const old=load();
     check(data?.expected===(old?.version??null),'The library changed on another device. Refresh before editing.',409);
     const next={...sanitize(data.manifest),version:randomUUID()},used=hashes(next);
     for(const hash of used)check(regular(path.join(root,hash+'.blob'),cap),'Missing library image.');
     const bytes=JSON.stringify(next);
     check(Buffer.byteLength(bytes)<=maxJSON);
     atomic(manifest,bytes);
     for(const hash of hashes(old))if(!used.has(hash)){
       try{fs.unlinkSync(path.join(root,hash+'.blob'))}catch{}
     }
     return send({version:next.version})
   }catch(e){
     res.writeHead(e.labStatus||500);
     return send({error:e.labStatus?e.message:'The local library is unavailable.'})
   }
 }
}
module.exports={createLibrary};
