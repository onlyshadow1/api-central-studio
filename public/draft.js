'use strict';
function createDraftStore({capture,restore,indicator,form}) {
 const library=new DraftLibrary(),ids=new WeakMap();
 const picker=$('draftPicker'),add=$('newDraft');
 let current,ready=false,dirty=false,imports=0,problem='',last='',pending=null,writing=null,changing=false;
 const covers=new Set();
 function captureDefaults(){
   return {settings:{provider:providers[0].id,model:providers[0].models[0].id},prompt:'',advanced:false,refs:[]}
 }
 function signature(data){
   return JSON.stringify(data,(key,value)=>{
     if(key==='preview')return;
     if(key!=='file'||!value)return value;
     if(!ids.has(value))ids.set(value,crypto.randomUUID());
     return ids.get(value)
   })
 }
 function status(){
   const waiting=dirty||imports>0;
   indicator.textContent=problem||(waiting?'Saving…':current?'Draft saved':'Restoring…');
   indicator.dataset.state=problem?'error':waiting?'pending':'ok';
   indicator.title=problem?'Open draft recovery options':'Saved locally in this browser profile, including reference files';
   indicator.disabled=!problem;
   $('draftName').textContent=current?.name||'Drafts';
   picker.title=current?'Switch or manage drafts · '+current.name:'Drafts';
   picker.disabled=add.disabled=!ready||!!imports||changing;
 }
 function apply(record){
   ready=false;current=record;
   restore(record.values,record.labBatch);
   last=signature(capture());pending=null;dirty=false;problem='';ready=true;status();
   window.dispatchEvent(new Event('labdraftchange'))
 }
 async function flush(){
   while(pending){
     const snapshot=pending;pending=null;
     try{current.version=await library.save(current.id,current.version,snapshot)}
     catch(e){
       problem=/conflict|removed/i.test(e.message)?'Draft conflict':'Save failed';
       last='';pending=null;status();return
     }
   }
   dirty=false;status()
 }
 function save(){
   if(!ready||changing)return;
   const data=capture(),json=signature(data);
   if(json===last)return;
   last=json;dirty=true;
   if(problem==='Draft conflict'||problem==='Reload needed')return;
   problem='';pending=data;status();
   if(!writing)writing=flush().finally(()=>{writing=null})
 }
 async function init(){
   form.inert=true;
   try{
     await library.open();
     library.onchange=()=>{problem='Reload needed';status()};
     const id=await library.active();
     apply(id?await library.load(id):await library.create('Draft 1',captureDefaults()))
   }catch{problem='Restore failed';status()}
   finally{form.inert=false}
 }
 function clearCovers(){for(const url of covers)URL.revokeObjectURL(url);covers.clear()}
 $('dialog').addEventListener('close',clearCovers);
 async function action(work,recovery=false){
   if(changing||imports||busy)return;
   if(!recovery)save();
   changing=true;form.inert=true;$('dialogBody').inert=true;status();
   try{
     await writing;
     if(dirty&&!recovery){close();notify('Resolve the draft save warning before switching.');return}
     await work()
   }catch(e){
     const msg=e.name==='QuotaExceededError'?'Storage full. Free up space, then try again.':e.message||'Could not open this draft.';
     if($('dialog').open)warn(msg);else notify(msg)
   }finally{changing=false;form.inert=false;$('dialogBody').inert=false;status()}
 }
 function openRecord(record){
   apply(record);close();switchTab('preview');
   $('prompt').scrollTop=0;
 }
 async function labAction(work){
   if(busy)throw Error('Wait for the current submission to finish.');
   if(problem)throw Error('Resolve the draft save warning in the playground first.');
   if(!ready||!current||changing||imports||writing||dirty||pending)
     throw Error('Wait for the current draft to finish loading or saving, then try again.');
   // Capture a final edit that may not have dispatched its change event yet.
   save();
   const dialogBody=$('dialogBody'),wasInert=form.inert,wasDialogInert=dialogBody.inert;
   changing=true;form.inert=true;dialogBody.inert=true;status();
   let opened=false;
   try{
     await writing;
     if(problem||dirty)throw Error('Resolve the draft save warning in the playground first.');
     const record=await work(current);
     if(!record){current.next=null;window.dispatchEvent(new Event('labdraftchange'));return false}
     opened=true;
     openRecord(record);
     return true
   }catch(e){
     if(opened)throw Error('The drafts were saved. Reload the playground to reopen them.');
     if(e.name==='QuotaExceededError')throw Error('Browser storage is full. Free up space or try fewer videos.');
     if(e.name==='DataCloneError')throw Error('A draft could not be stored. Check the reference files and try again.');
     if(/conflict|removed in another tab/i.test(e.message)){
       problem='Draft conflict';
       throw Error('This draft changed in another tab. Resolve the draft warning in the playground first.')
     }
     if(e.name==='Error')throw e;
     throw Error('Could not update local drafts. Check browser storage, then try again.')
   }finally{changing=false;form.inert=wasInert;dialogBody.inert=wasDialogInert;status()}
 }
 function fromLab(entries){return labAction(record=>library.createBatch(entries,record))}
 function labNext(){return current?.next?{...current.next}:null}
 function openLabNext(){return labAction(record=>library.selectNext(record))}
 async function refreshNext(items){
   if(!current?.labBatch)return;
   current.next=library.next(items||await library.list(),current);
   window.dispatchEvent(new Event('labdraftchange'))
 }
 function nameDialog(type,item){
   const copy=type==='Duplicate',rename=type==='Rename';
   const title=rename?'Rename draft':copy?'Duplicate draft':'New draft';
   const initial=copy?item.name.slice(0,93)+' copy':rename?item.name:'';
   modal(title,'<label>Draft name<input autocomplete="off" id="draftTitle" maxlength="100" placeholder="Name your draft"></label><p>'+(rename?'The files and settings stay the same.':copy?'Start with an independent copy of the files, prompt and settings.':'Your current draft stays saved. The new draft starts with a blank prompt and default settings.')+'</p><div class="actions"><button class="secondary" id="backDrafts">Cancel</button><button class="primary" id="confirmDraft">'+(rename?'Rename':copy?'Create copy':'Create draft')+'</button></div>');
   const field=$('draftTitle');field.value=initial;field.focus();field.select();
   field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('confirmDraft').click()}};
   $('backDrafts').onclick=close;
   $('confirmDraft').onclick=()=>{
     const name=field.value.trim();if(!name)return warn('Enter a draft name.');
     action(async()=>{
       if(rename){
         await library.rename(item.id,name);if(current.id===item.id)current.name=name;await refreshNext();close()
       }else openRecord(copy?await library.duplicate(item.id,name):await library.create(name,captureDefaults()))
     })
   }
 }
 function removeDialog(item){
   modal('Delete draft?','<p>Delete <strong>'+esc(item.name)+'</strong> and its saved references from this browser? This cannot be undone. Other drafts and your original files will stay intact.</p><div class="actions"><button class="secondary" id="cancelDelete">Cancel</button><button class="secondary danger" id="deleteDraft">Delete draft</button></div>');
   $('cancelDelete').onclick=close;
   $('deleteDraft').onclick=()=>action(async()=>{
     const active=item.id===current.id;
     const next=await library.remove(item.id,item.version);
     if(active){
       const record=next?await library.load(next):await library.create('Draft 1',captureDefaults());
       openRecord(record)
     }else{await library.select(current.id);await refreshNext();close()}
   })
 }
 function showLibrary(){
   action(async()=>{
     const items=await library.list();await refreshNext(items);
     clearCovers();
     modal('My drafts','<div class="line"><small>'+items.length+' saved in this browser</small><button id="newFromList" class="secondary">'+icon('plus')+'New draft</button></div><div id="draftList"></div>');
     $('newFromList').onclick=()=>nameDialog('New');
     const list=$('draftList');
     for(const item of items){
       const row=document.createElement('article'),active=item.id===current.id;
       row.className='draft-row'+(active?' current':'');
       const title=providerTitle(item)+' · '+(modelFor(item)?.name||item.model);
       row.innerHTML='<button class="open-draft" type="button"><span class="cover">'+icon('film')+'</span><span class="draft-copy"><strong>'+esc(item.name)+'</strong><small>'+esc(title)+' · '+item.count+' ref'+(item.count===1?'':'s')+'</small><small>'+esc(item.excerpt||'Empty prompt')+'</small></span>'+icon(active?'check':'chevron-right')+'</button><div class="draft-tools"><small>'+esc(new Date(item.updated).toLocaleDateString())+'</small><button>Rename</button><button>Duplicate</button><button class="danger">Delete</button></div>';
       list.append(row);
       const [open,rename,copy,del]=row.querySelectorAll('button');
       open.onclick=()=>action(async()=>{
         const record=await library.load(item.id);await library.select(item.id);openRecord(record)
       });
       rename.onclick=()=>nameDialog('Rename',item);copy.onclick=()=>nameDialog('Duplicate',item);
       del.onclick=()=>removeDialog(item);
       if(item.cover)library.cover(item.id).then(blob=>{
         if(!blob||!row.isConnected||!$('dialog').open)return;
         const img=new Image();img.alt='';img.src=URL.createObjectURL(blob);covers.add(img.src);
         row.querySelector('.cover').replaceChildren(img)
       }).catch(()=>{})
     }
   })
 }
 function recovery(){
   if(!ready||problem==='Reload needed')return notify('Check browser storage and reopen the playground before editing.');
   if(problem!=='Draft conflict'){save();return}
   modal('Draft changed in another tab','<p>Keep your edits as a separate draft, or discard them and load the saved version.</p><div class="actions"><button class="secondary" id="reloadDraft">Load saved version</button><button class="primary" id="rescueDraft">Save as copy</button></div>');
   $('rescueDraft').onclick=()=>action(async()=>openRecord(await library.create(current.name.slice(0,93)+' copy',capture())),true);
   $('reloadDraft').onclick=()=>action(async()=>{
     const list=await library.list();
     const id=list.some(i=>i.id===current.id)?current.id:await library.active();
     if(id)await library.select(id);
     openRecord(id?await library.load(id):await library.create('Draft 1',captureDefaults()))
   },true)
 }
 picker.onclick=showLibrary;add.onclick=()=>nameDialog('New');indicator.onclick=recovery;
 form.addEventListener('input',e=>{if(!['model','mode','file','prompt'].includes(e.target.id))save()});
 form.addEventListener('change',e=>{if(e.target.id!=='file')save()});
 $('advanced').addEventListener('toggle',()=>save());
 window.addEventListener('beforeunload',e=>{if(dirty||imports||changing){e.preventDefault();e.returnValue=true}});
 return {init,save,library,fromLab,labNext,openLabNext,canSwitch:()=>ready&&!changing&&!imports&&!problem&&!dirty,fromHistory(name,load){return action(async()=>{const data=await load();openRecord(await library.create(name.slice(0,86)+' · restored',data));notify('Opened as a separate draft.')})},importing(delta){imports+=delta;status()},hasWork:()=>!!current||dirty||imports>0}
}
