'use strict';
const CharacterLibrary=(()=>{
 const key='lab-library-v1';
 function withRoles(item){
   const excluded=item.excluded;
   if(excluded!==undefined&&(!Array.isArray(excluded)||excluded.length>=item.files.length||
     new Set(excluded).size!==excluded.length||!excluded.every(i=>Number.isInteger(i)&&i>=0&&i<item.files.length)))
     throw Error('Invalid library entry.');
   return {...item,roles:item.files.map((_,i)=>item.roles?.[i]||'both')}
 }
 const groups=['people','outfit','scene'];
 const conflict='The library changed on another device. Refresh before editing.';
 const tabConflict='The library changed in another tab. Refresh before editing.';
 const offline=()=>Object.assign(Error('The local library is unavailable.'),{offline:true});
 async function api(action,body,id){
   const isBlob=action==='upload';
   let res;
   try{
     res=await fetch('/lab-library?action='+action+(id?'&id='+id:''),{
       method:'POST',headers:{'X-Studio':'1','Content-Type':isBlob?body.type:'application/json'},
       body:isBlob?body:JSON.stringify(body||{})
     })
   }catch{throw offline()}
   if(!res.ok){
     const msg=(await res.json().catch(()=>null))?.error;
     throw Object.assign(Error(msg||'The local library is unavailable.'),{status:res.status})
   }
   if(action==='photo')return res.blob();
   return res.json()
 }
 async function checksum(file){
   const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()));
   return Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
 }
 // Keep references tied to the exact File, even after the user removes,
 // reorders, or replaces a photograph with a file bearing the same name.
 const refs=new WeakMap();
 const eachFile=(data,cb)=>{
   if(data)for(const group of groups)for(const item of data[group])item.files.forEach((file,i)=>cb(file,item,i))
 };
 function remember(data){
   eachFile(data,(file,item,i)=>{
     const ref=item.media?.[i];
     if(ref)refs.set(file,ref)
   })
 }
 async function hydrate(remote,previous){
   const cache=new Map(),next={missing:remote.missing,shared:remote.version,pending:false};
   eachFile(previous,file=>{
     const ref=refs.get(file);
     if(ref)cache.set(ref.hash,file)
   });
   async function get(ref){
     const key=ref.hash;
     if(!cache.has(key)){
       cache.set(key,api('photo',null,ref.hash).then(async blob=>{
         if(await checksum(blob)!==ref.hash)throw Error('Invalid library image.');
         return new File([blob],ref.name,{type:blob.type})
       }))
     }
     const source=await cache.get(key);
     const file=ref.name&&source.name!==ref.name?new File([source],ref.name,{type:source.type}):source;
     refs.set(file,ref);
     return file
   }
   for(const group of groups){
     next[group]=[];
     for(const item of remote[group]){
       const files=[];
       for(let i=0;i<item.files.length;i+=4)files.push(...await Promise.all(item.files.slice(i,i+4).map(get)));
       next[group].push({...item,files,media:item.files})
     }
   }
   return next
 }
 async function publish(next,remote){
   if((remote?.version??null)!==(next.shared??null))throw Error(conflict);
   const manifest={missing:next.missing},known=new Set();
   eachFile(remote,ref=>{if(ref.hash)known.add(ref.hash)});
   for(const group of groups){
     manifest[group]=[];
     for(const item of next[group]){
       const {id,name,text='',roles,excluded}=item,files=[];
       for(const file of item.files){
         let ref=refs.get(file);
         if(!ref){
           ref={hash:await checksum(file),name:file.name};
           refs.set(file,ref)
         }
         if(ref.hash&&!known.has(ref.hash)){
           await api('upload',file,ref.hash);
           known.add(ref.hash)
         }
         files.push(ref)
       }
       manifest[group].push({id,name,text,roles,files,excluded})
     }
   }
   const result=await api('save',{expected:next.shared??null,manifest});
   next.shared=result.version;
   next.pending=false
 }
 async function open(library){
   const local=()=>library.run(false,async(s,get)=>get(key));
   let data=await local(),collision=false;
   remember(data);
   async function persist(next,expected){
     // Never keep an IndexedDB transaction open during a fetch.
     next.version=crypto.randomUUID();
     for(const g of groups)next[g]=next[g].map(item=>({...item,media:item.files.map(file=>refs.get(file))}));
     await library.run(true,async(s,get)=>{
       if((await get(key))?.version!==expected)throw Error(tabConflict);
       s.put(next,key)
     });
     if(data)Object.assign(data,next);else data=next
   }
   let remote;
   try{remote=(await api('load')).manifest}catch{}
   // Only an older, pre-sync database or genuine offline edits need an
   // upload. A new phone can never overwrite the PC merely by opening.
   if(data){
     data.people=data.people.map(withRoles);
     data.missing??=[];
     if(remote!==undefined&&data.pending){
       if((data.shared??null)!==(remote?.version??null))collision=true;
       else{
         const next={...data};
         try{
           await publish(next,remote);
           await persist(next,data.version);
           remote=undefined
         }catch(e){if(e.status===409)collision=true}
       }
     }
   }
   if(remote&&!data?.pending&&data?.shared!==remote.version){
     try{await persist(await hydrate(remote,data),data?.version)}
     catch(e){if(!data)throw e}
   }
   if(!data){
     data={people:[],outfit:[],scene:[],missing:[],shared:null,pending:false};
   }
   async function commit(next){
     const expected=next.version;
     if((await local())?.version!==expected)throw Error(tabConflict);
     if(collision)throw Error(conflict);
     try{await publish(next,(await api('load')).manifest)}
     catch(e){if(!e.offline)throw e;next.pending=true}
     await persist(next,expected)
   }
   async function write(group,item,remove=false){
     const items=data[group].slice(),index=items.findIndex(r=>r.id===item.id);
     if(group==='people'&&!remove){
       item=withRoles(item);
     }
     if(remove){if(index<0)return;items.splice(index,1)}
     else if(index<0)items.unshift(item);
     else items[index]=item;
     const next={...data,[group]:items};
     await commit(next)
   }
   return {data,write,get pending(){return !!data.pending},get conflict(){return collision}}
 }
 return {open}
})();
