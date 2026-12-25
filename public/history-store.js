'use strict';
// Each group of outputs owns one immutable copy of the submitted editor.
// Draft updates and deletes cannot remove files from this copy.
class HistoryStore {
 constructor(library){this.library=library}
 async init(jobs,presets){
   const rows=await this.library.run(true,async(s,get)=>{
     const existing=await get('history-index');
     if(existing)return existing;
     const rows=[...jobs.map(j=>({...j,group:'history'})),...presets.map(j=>({...j,group:'presets'}))].map(r=>({...r,uid:crypto.randomUUID()}));
     s.put(rows,'history-index');return rows
   });
   jobs.splice(0,jobs.length,...rows.filter(r=>r.group==='history'));
   presets.splice(0,presets.length,...rows.filter(r=>r.group==='presets'))
 }
 snapshot(data){
   const refs=data.refs.map(({preview,fileId,...r})=>r);
   const key='snapshot:'+crypto.randomUUID();
   return this.library.run(true,async s=>{
     s.put({...data,refs},key);
     return {snapshotKey:key,refCount:refs.filter(r=>!r.empty).length}
   })
 }
 load(item){
   return this.library.run(false,async(s,get)=>{
     if(!item.snapshotKey)return {prompt:item.settings.prompt||'',refs:[],advanced:false,settings:item.settings};
     const data=await get(item.snapshotKey);
     if(!data)throw Error('This media snapshot is unavailable. Your current draft is unchanged.');
     return data
   })
 }
 presetFrom(item,name){
   // Acquire a shared snapshot in one write transaction so deleting the job
   // in another tab cannot orphan a newly saved preset.
   return this.library.run(true,async(s,get)=>{
     const rows=await get('history-index');
     const source=rows?.find(r=>r.uid===item.uid&&r.group==='history');
     if(!source)throw Error('This history item is no longer available.');
     const preset={uid:crypto.randomUUID(),group:'presets',name,time:Date.now(),settings:source.settings,refCount:0};
     if(source.snapshotKey){
       const snapshot=await get(source.snapshotKey);
       if(!snapshot)throw Error('The saved inputs are unavailable. No preset was created.');
       preset.snapshotKey=source.snapshotKey;
       preset.refCount=source.refCount??snapshot.refs.filter(r=>!r.empty).length
     }
     if(source.localUrl)preset.result={id:source.id,localUrl:source.localUrl,localUrls:source.localUrls,count:source.urls?.length||1};
     rows.unshift(preset);s.put(rows,'history-index');return preset
   })
 }
 save(item,create=false){
   return this.library.run(true,async(s,get)=>{
     const rows=await get('history-index'),index=rows.findIndex(r=>r.uid===item.uid);
     if(index===-1&&!create)return;
     const {note,...row}=item;
     if(index!==-1)rows[index]=row;else rows.unshift(row);
     s.put(rows,'history-index')
   })
 }
 async sharesResult(item){
   const url=item.localUrl||item.result?.localUrl;
   if(!url)return false;
   return this.library.run(false,async(s,get)=>(await get('history-index')).some(row=>
     row.uid!==item.uid&&(row.localUrl===url||row.result?.localUrl===url)))
 }
 remove(item){
   return this.library.run(true,async(s,get)=>{
     const rows=(await get('history-index')).filter(r=>r.uid!==item.uid);
     if(item.snapshotKey&&!rows.some(r=>r.snapshotKey===item.snapshotKey))s.delete(item.snapshotKey);
     s.put(rows,'history-index')
   })
 }
}
if(typeof module!=='undefined')module.exports=HistoryStore;
