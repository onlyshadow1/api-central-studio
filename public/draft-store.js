'use strict';
// Keep the existing database and the original draft key. Each draft owns its
// own file records, so resetting a duplicate cannot invalidate the source.
class DraftLibrary {
 constructor(){this.files=new WeakMap()}
 async open(){
   this.db=await new Promise((ok,fail)=>{
     const r=indexedDB.open('GenGenStudio',1);
     r.onupgradeneeded=()=>r.result.createObjectStore('workspace');
     r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)
   });
   this.db.onversionchange=()=>{this.db.close();this.onchange?.()};
   await this.run(true,async(s,get)=>{
     if(await get('library'))return;
     const old=await get('current');
     const items=old?[{...this.item('current','Draft 1',old.values),version:old.version}]:[];
     s.put({items,active:old?'current':null},'library')
   });
   return this
 }
 run(write,work){
   return new Promise((resolve,reject)=>{
     const tx=this.db.transaction('workspace',write?'readwrite':'readonly',{durability:'strict'});
     const s=tx.objectStore('workspace');
     const get=key=>new Promise((ok,fail)=>{
       const req=s.get(key);req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error)
     });
     let value,error;
     tx.oncomplete=()=>resolve(value);
     tx.onabort=()=>reject(error||tx.error||Error('Could not update local storage.'));
     work(s,get).then(v=>{value=v},e=>{error=e;try{tx.abort()}catch{reject(e)}})
   })
 }
 item(id,name,values){
   const refs=values.refs||[];
   return {id,name,updated:Date.now(),provider:values.settings?.provider||'gengen',model:values.settings?.model,count:refs.filter(r=>!r.empty).length,
     cover:refs.find(r=>r.fileId&&r.kind==='image')?.fileId,excerpt:(values.prompt||'').trim().slice(0,85)}
 }
 checkName(name){
   if(typeof name!=='string'||!name.trim())throw Error('Enter a draft name.');
   return name.trim().slice(0,100)
 }
 entry(lib,id){
   const item=lib.items.find(i=>i.id===id);
   if(!item)throw Error('Draft removed in another tab.');
   return item
 }
 list(){return this.run(false,async(s,get)=>{
   // Keep each batch together in input order, even after editing draft 2.
   const items=(await get('library')).items,groups=new Map();
   for(const item of items.sort((a,b)=>b.updated-a.updated)){
     const key=item.labBatch?.id||item.id;
     if(!groups.has(key))groups.set(key,[]);
     groups.get(key).push(item)
   }
   return [...groups.values()].flatMap(rows=>rows.length===1?rows:rows.sort((a,b)=>a.labBatch.index-b.labBatch.index))
 })}
 next(items,current){
   const batch=current?.labBatch;
   if(!batch)return null;
   let next=null;
   for(const row of items)if(row.labBatch?.id===batch.id&&row.labBatch.index>batch.index&&(!next||row.labBatch.index<next.index))
     next={id:row.id,name:row.name,index:row.labBatch.index,total:batch.total};
   return next
 }
 active(){return this.run(false,async(s,get)=>(await get('library')).active)}
 cover(id){return this.run(false,async(s,get)=>{const key=this.entry(await get('library'),id).cover;return key?await get(key):null})}
 select(id){return this.run(true,async(s,get)=>{
   const lib=await get('library');this.entry(lib,id);lib.active=id;s.put(lib,'library')
 })}
 async read(get,id,lib){
   const item=this.entry(lib,id),{name}=item;
   const rec=await get(id);
   if(!rec)throw Error('Draft unavailable.');
   await Promise.all(rec.values.refs.map(async r=>{
     if(!r.fileId)return;
     const file=await get(r.fileId);
     if(!(file instanceof Blob))throw Error('A saved file is missing.');
     this.files.set(file,{owner:id,key:r.fileId});r.file=file;delete r.fileId
   }));
   return {id,name,...rec,...(item.labBatch?{labBatch:item.labBatch,next:this.next(lib.items,item)}:{})}
 }
 load(id){return this.run(false,async(s,get)=>this.read(get,id,await get('library')))}
 write(s,lib,id,name,data,old,batch){
   const previous=new Set((old?.values.refs||[]).map(r=>r.fileId).filter(Boolean));
   const refs=data.refs.map(({file,preview,fileId,...ref})=>{
     if(file){
       const cached=this.files.get(file);
       const key=cached?.owner===id?cached.key:crypto.randomUUID();
       if(!previous.has(key))s.put(file,key);
       this.files.set(file,{owner:id,key});previous.delete(key);ref.fileId=key
     }
     return ref
   });
   for(const key of previous)s.delete(key);
   const version=crypto.randomUUID(),values={...data,refs};
   const meta={...this.item(id,name,values),version};
   const membership=batch||old&&this.entry(lib,id).labBatch;
   if(membership)meta.labBatch=membership;
   if(old)lib.items=lib.items.filter(i=>i.id!==id);
   lib.items.unshift(meta);
   s.put({version,values},id);
   if(!batch)s.put(lib,'library');
   return version
 }
 checkCurrent(lib,current){
   const row=this.entry(lib,current.id);
   if(row.version!==current.version)throw Error('Draft conflict');
   return row
 }
 createBatch(entries,current){return this.run(true,async(s,get)=>{
   if(!Array.isArray(entries)||!entries.length)throw Error('Add at least one video before creating drafts.');
   const lib=await get('library'),batchId=crypto.randomUUID();
   this.checkCurrent(lib,current);
   // One commit for every media record, draft, picker entry and active ID.
   // Reverse insertion keeps the first input at the head of the library.
   let first;
   for(let i=entries.length-1;i>=0;i--){
     const {name:rawName,values}=entries[i]||{},name=this.checkName(rawName);
     if(!values?.settings?.model||typeof values.prompt!=='string'||!Array.isArray(values.refs)||
       values.refs.some(r=>!r||r.fileId||r.file!=null&&!(r.file instanceof Blob)))
       throw Error('Check the model, prompt and references for draft '+(i+1)+'.');
     const id='draft:'+crypto.randomUUID(),labBatch={id:batchId,index:i+1,total:entries.length};
     // Library selection is local draft metadata, never a provider option.
     if(entries[i].outfitId)labBatch.outfitId=entries[i].outfitId;
     if(entries[i].layerKey)labBatch.layerKey=entries[i].layerKey;
     const version=this.write(s,lib,id,name,values,null,labBatch);
     if(i===0)first={id,name,version,values,labBatch}
   }
   lib.active=first.id;
   s.put(lib,'library');
   return {...first,next:this.next(lib.items,first)}
 })}
 selectNext(current){return this.run(true,async(s,get)=>{
   const lib=await get('library'),item=this.checkCurrent(lib,current),next=this.next(lib.items,item);
   if(!next)return null;
   const result=await this.read(get,next.id,lib);
   lib.active=next.id;s.put(lib,'library');
   return result
 })}
 add(s,lib,name,values){
   const id='draft:'+crypto.randomUUID();lib.active=id;name=this.checkName(name);
   const version=this.write(s,lib,id,name,values);
   return {id,name,version,values}
 }
 create(name,values){return this.run(true,async(s,get)=>this.add(s,await get('library'),name,values))}
 duplicate(id,name){return this.run(true,async(s,get)=>{
   const lib=await get('library'),record=await this.read(get,id,lib);
   return this.add(s,lib,name,record.values)
 })}
 save(id,version,values){return this.run(true,async(s,get)=>{
   const lib=await get('library'),item=this.entry(lib,id),old=await get(id);
   if(!old||version!==old.version)throw Error('Draft conflict');
   return this.write(s,lib,id,item.name,values,old)
 })}
 rename(id,name){return this.run(true,async(s,get)=>{
   const lib=await get('library');this.entry(lib,id).name=this.checkName(name);s.put(lib,'library')
 })}
 remove(id,expectedVersion){return this.run(true,async(s,get)=>{
   const lib=await get('library');this.entry(lib,id);
   const rec=await get(id);
   if(expectedVersion&&rec?.version!==expectedVersion)throw Error('Draft conflict');
   for(const ref of rec?.values.refs||[])if(ref.fileId)s.delete(ref.fileId);
   s.delete(id);lib.items=lib.items.filter(i=>i.id!==id);
   if(lib.active===id)lib.active=lib.items[0]?.id||null;
   s.put(lib,'library');return lib.active
 })}
}
if(typeof module!=='undefined')module.exports=DraftLibrary;
