'use strict';
// The preview is tied to the archived output on screen, independent of the
// open draft, the current provider and other results arriving in the batch.
function createCameraFlow({host,pending,post,showJob,owner,output}){
 const review=new Map();
 let timer,current;
 const workflows={
   image:'Local Qwen Q4 saves a lossless PNG and a JPEG. Both include the iPhone 11 profile and saved GPS location.',
   video:'Metadata only. Camera Room preserves video and audio, adds the iPhone 11 profile and saved GPS location, and saves a MOV.'
 };
 const destinations='Saves to READY and Google Drive › done.';
 const translate=text=>typeof CharacterI18n==='undefined'?text:CharacterI18n.t(text);
 function available(item,index=0){
   if(typeof window!=='undefined'&&window.studioCameraAvailable===false)return;
   if(item?.state!=='succeeded'||!item.id||!item.settings)return;
   const kind=output(item.settings),localUrl=item.localUrls?.[index]||(!index&&item.localUrl);
   if(localUrl&&['video','image'].includes(kind))return {kind,localUrl}
 }
 function historyButton(item){
   const result=available(item);
   if(!result)return;
   const button=document.createElement('button');
   button.type='button';
   button.title=workflows[result.kind];
   button.textContent=item.urls?.length>1?(item.settings.mode==='layers'?'Camera Room · Base image':'Camera Room · Image 1'):'Camera Room';
   button.insertAdjacentHTML('afterbegin',icon('aperture')+' ');
   button.onclick=()=>showJob(item,true);
   return button
 }
 const renderPending=()=>{
   pending.hidden=!review.size;
   pending.textContent=review.size===1?'Review another result for Camera Room':'Review '+review.size+' results for Camera Room';
 };
 pending.onclick=()=>{const next=review.values().next().value;if(next)showJob(next)};
 function forget(item){review.delete(item.uid);renderPending()}
 function offer(item){
   if(available(item)&&item.uid!==current?.uid){review.set(item.uid,item);renderPending()}
 }
 function clear(){
   clearTimeout(timer);current=null;host.hidden=true;host.replaceChildren()
 }
 function show(item,index=0,label='',reviewNow=false){
   clear();
   const result=available(item,index);
   if(!result)return;
   const {localUrl,kind}=result;
   forget(item);
   const source={provider:owner(item.settings),model:item.settings.model,id:item.id,index,localUrl};
   const selection=current={uid:item.uid};
   const photo=kind==='image',what=label||kind;
   const title=document.createElement('strong'),details=document.createElement('p'),actions=document.createElement('div');
   actions.className='actions';
   host.hidden=false;host.replaceChildren(title,details,actions);
   function button(text,click,primary=false){
     const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=click;
     if(primary)b.className='primary';
     actions.append(b);
     return b
   }
   function paint(heading,body){
     title.textContent=heading;details.textContent=body;actions.replaceChildren()
   }
   function ask(error,immediate=false){
     paint('Run this '+what+' through Camera Room?','');
     // Each sentence is localized independently, including errors on retry.
     for(const text of [error,workflows[kind],destinations].filter(Boolean)){
       const part=document.createElement('span');
       part.textContent=text+' ';
       details.append(part)
     }
     button('Not now',()=>{
       paint('Original kept in History.','');
       button('Camera Room…',()=>ask(error))
     });
     const approve=button(error?'Approve retry':'Approve & run',()=>{
       if(current!==selection||approve.disabled)return;
       const question='Export this '+what+' from Character Lab to your real READY folder and Google Drive › done?';
       if(!window.confirm([question,workflows[kind]].map(translate).join('\n\n')))return;
       approve.disabled=true;
       return check(true)
     },true);
     // Only a deliberate History action can request confirmation immediately.
     // Reopening a preview, polling and retrying always wait for a fresh click.
     if(immediate&&!error&&!host.hidden&&host.isConnected!==false&&host.getClientRects?.().length!==0)
       return approve.onclick()
   }
   function saved(filenames){
     paint('Saved to READY and Google Drive › done',filenames.join(' · '));
     const row=document.createElement('div'),copy=document.createElement('div'),notice=document.createElement('p');
     row.className='savedExport';
     copy.append(title,details);
     row.append(copy,actions);
     host.replaceChildren(row,notice);
     // The private phone bridge permits export, but cannot open Explorer.
     if(window.location&&!['localhost','127.0.0.1','[::1]'].includes(window.location.hostname)){
       notice.textContent='Find the files in READY on your PC or in Google Drive › done.';
       return
     }
     const open=button('Open in Files',async()=>{
       if(current!==selection||open.disabled)return;
       open.disabled=true;
       notice.textContent='';
       try{
         const {filename}=await post('camera-reveal',source);
         if(current===selection&&photo&&filename.endsWith('.JPG'))
           notice.textContent='The PNG is missing from READY. Selected the JPEG instead.';
       }catch(e){
         if(current===selection)notice.textContent=e.message
       }finally{open.disabled=false}
     },true);
     open.title=photo?'Select the lossless PNG in File Explorer':'Select the MOV in File Explorer';
     open.insertAdjacentHTML('afterbegin',icon('folder-open'))
   }
   async function check(approved=false,immediate=false){
     if(current!==selection)return;
     clearTimeout(timer);
     paint(approved?'Starting Camera Room…':'Checking Camera Room…','');
     try{
       // Polling and opening History must never repeat an approval.
       const result=approved?await post('camera-run',{...source,approved:true,confirmLabExport:true}):await post('camera-status',source);
       if(current!==selection)return;
       if(result.status==='idle')return ask('',immediate);
       if(result.status==='failed')return ask(result.error);
       if(result.status==='done')return saved(result.filenames);
       if(!['queued','running'].includes(result.status))throw Error('Could not check Camera Room.');
       paint(result.status==='queued'?'Queued for Camera Room':photo?'Processing with Qwen Q4…':'Processing video metadata…','You can keep working. Open this result in History to check progress.');
       timer=setTimeout(()=>check(),3000)
     }catch(e){
       if(current!==selection)return;
       paint('Camera Room',e.message);
       button('Check again',()=>check())
     }
   }
   return check(false,reviewNow===true)
 }
 return {show,clear,offer,forget,historyButton}
}
