'use strict';
const fs=require('node:fs'),path=require('node:path');
const {preFilter,isChecker}=require('./media-flags.cjs');
function genGenControls(entry){
 const flags=(entry.options||[]).filter(o=>isChecker(o.id,o));
 if(!flags.length)return entry;
 return {...entry,options:entry.options.filter(o=>!flags.includes(o)),filterPaths:flags.map(o=>(entry.paths?.[o.id]||['controls',o.id]).join('.'))}
}
function displayModel(m){
 const spec=genGenControls(m);
 const result={...spec,modes:m.modes.map(genGenControls)};
 if(preFilter(m.id))result.filterPaths=[preFilter(m.id)];
 return result
}

const isMedia=m=>m.output==='image'||m.output==='video';
function publicCatalog(providers){
 return providers.map(({id,name,docs,keyPlaceholder,keyHelp,custom,models})=>({
   id,name,docs,keyPlaceholder,keyHelp,...(custom?{custom}:{}),models:models.filter(isMedia).map(m=>id==='gengen'?displayModel(m):m)
 }));
}

// Only installed adapters know how to translate public data to requests.
// Each service can fail independently without blocking the editor or other services.
function createCatalogSync(directory,providers,adapters,now=Date.now){
 const dir=path.join(directory,'model-cache-v1');
 const firstSeen=new Map(),week=7*24*60*60*1000;
 let pending;
 const entries=providers.filter(p=>Object.hasOwn(adapters,p.id)).map(p=>{
   const adapter=adapters[p.id],file=path.join(dir,p.id+'.json');
   const state={id:p.id,checked:null,source:'bundled'};
   function install(rows){
     if(!Array.isArray(rows)||!rows.length||rows.length>5000)throw Error('Unexpected catalog size');
     if(!rows.every(r=>r&&typeof r==='object'))throw Error('Invalid model list');
     adapter.install(rows);
   }
   try{
     const cache=JSON.parse(fs.readFileSync(file,'utf8'));
     if(cache.provider===p.id&&cache.version===1){
       install(cache.rows);state.checked=cache.checked;state.source='cache'
     }
   }catch{/* A missing or damaged cache never prevents a local launch. */}
   // Keep discovery dates separate from the downloaded catalog. A failed lookup,
   // a rename, or a model disappearing and returning must not renew a badge.
   const ledger=path.join(dir,p.id+'-first-seen.json');
   let dates=new Map(),initialized=false;
   try{
     const records=JSON.parse(fs.readFileSync(ledger,'utf8'));
     if(records.provider===p.id&&Array.isArray(records.entries)){
       dates=new Map(records.entries.filter(e=>Array.isArray(e)&&typeof e[0]==='string'&&Number.isFinite(e[1])));
       initialized=true
     }
   }catch{}
   firstSeen.set(p.id,dates);
   function remember(){
     let changed=false;
     for(const m of p.models.filter(isMedia)){
       if(dates.has(m.id))continue;
       dates.set(m.id,initialized?now():0);changed=true
     }
     initialized=true;
     if(!changed)return;
     const tmp=ledger+'.tmp-'+process.pid;
     try{
       fs.mkdirSync(dir,{recursive:true});
       fs.writeFileSync(tmp,JSON.stringify({provider:p.id,entries:[...dates]}));
       fs.renameSync(tmp,ledger)
     }catch{try{fs.unlinkSync(tmp)}catch{}}
   }
   remember();
   async function check(){
     const before=new Set(p.models.filter(isMedia).map(m=>m.id));
     let timer;
     try{
       const rows=await Promise.race([adapter.discover(),new Promise((_,reject)=>{
         timer=setTimeout(()=>reject(Error('Catalog timeout')),90000)
       })]);
       install(rows);
       remember();
       state.checked=new Date().toISOString();state.source=rows.skipped?'partial':'live';
       const replacement=file+'.tmp-'+process.pid;
       try{
         fs.mkdirSync(dir,{recursive:true});
         fs.writeFileSync(replacement,JSON.stringify({provider:p.id,version:1,checked:state.checked,rows}));
         fs.renameSync(replacement,file);
       }catch{state.source='memory';try{fs.unlinkSync(replacement)}catch{}}
     }catch{state.source=state.checked?'previous':'bundled'}
     finally{clearTimeout(timer)}
     return {...state,added:p.models.filter(m=>isMedia(m)&&!before.has(m.id)).length}
   }
   return check
 });
 return {catalog(){
   return publicCatalog(providers).map(p=>{
     const dates=firstSeen.get(p.id);
     if(dates)p.models=p.models.map(m=>{
       const added=dates.get(m.id);
       return added&&added+week>now()?{...m,newUntil:added+week}:m
     });
     return p
   })
 },refresh(){
   if(!pending)pending=Promise.all(entries.map(check=>check())).finally(()=>{pending=null});
   return pending
 }};
}
module.exports={publicCatalog,createCatalogSync,isMedia,displayModel};
