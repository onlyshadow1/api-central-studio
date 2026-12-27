'use strict';
// The application always sends the original draft. Presentation is derived
// from the same parser and ordered slots as provider validation.
const ReferenceDisplay=(()=>{
 const order=typeof module!=='undefined'?require('./reference-order.js'):ReferenceOrder;
 function highlight(host,text,lookup){
   const fragment=document.createDocumentFragment();
   let cursor=0;
   for(const {offset,token,kind,n} of order.parse(text,true)){
     fragment.append(text.slice(cursor,offset));
     const key=order.label(kind,n,true),target=lookup(key);
     const tag=document.createElement(target?.open?'button':'mark');
     tag.className='refToken '+(target?kind:'missing');
     tag.textContent=token;
     if(target?.open){
       tag.type='button';
       tag.setAttribute('aria-haspopup','dialog');
       tag.onclick=target.open
     }
     if(target?.name)tag.title=target.name;
     fragment.append(tag);
     cursor=offset+token.length
   }
   fragment.append(text.slice(cursor));
   host.replaceChildren(fragment);
   host.translate=false
 }
 function labPreview(host,text,list){
   const buttons=new Map(Array.from(list.querySelectorAll('[data-ref-tag]'),b=>[b.dataset.refTag,b]));
   highlight(host,text,key=>{
     const b=buttons.get(key);
     return b&&!b.disabled?{name:b.title,open:()=>b.click()}:null
   });
   host.scrollTop=0
 }
 function batchPreview(host,text,refs){
   const counts={image:0,video:0,audio:0},slots=new Map();
   for(const r of refs)slots.set(order.label(r.kind,++counts[r.kind],true),r);
   highlight(host,text,key=>slots.get(key))
 }
 // For providers using ordered inputs instead of native @tags, expose
 // the name used in the provider prompt alongside the editor's number.
 function modelLabels(host,buttons,labels){
   host.replaceChildren();
   host.hidden=true;
   if(!labels||buttons.length!==labels.length)return;
   const summary=document.createElement('summary');
   summary.textContent='Model reference labels';
   host.append(summary);
   buttons.forEach((b,i)=>{
     const row=document.createElement('div'),tag=document.createElement('b'),label=document.createElement('span');
     tag.textContent=b.dataset.refTag;
     tag.className=b.classList.contains('video')?'video':'image';
     label.textContent=labels[i];
     row.translate=false;
     row.append(tag,' → ',label);
     host.append(row)
   });
   host.hidden=false
 }
 function uploadRoles(mode,refs){
   const priority={image:0,video:1,audio:2};
   return mode.roles.filter(t=>!t.urlOnly&&t.max>0&&
     refs.filter(r=>!r.empty&&r.role===t.id).length<(t.multiple===false?1:t.max))
     .sort((a,b)=>priority[a.kind]-priority[b.kind])
 }
 function attachmentName(role,roles){
   if(!['referenceImages','referenceVideos','referenceAudios'].includes(role.id)||
      roles.filter(r=>r.kind===role.kind&&r.max>0).length>1)return role.name;
   return {image:'Add image',video:'Add video',audio:'Add audio'}[role.kind]||role.name
 }
 function thumbnail(r){
   const box=document.createElement('span');
   box.className='mention-media '+r.kind;
   const fallback=()=>{box.textContent=r.kind==='video'?'▶':r.kind==='image'?'▧':'♫'};
   if(!r.preview||!['image','video'].includes(r.kind))fallback();
   else{
     const el=document.createElement(r.kind==='image'?'img':'video');
     if(r.kind==='video'){el.playsInline=true;el.muted=true;el.preload='metadata'}
     else{el.alt='';el.referrerPolicy='no-referrer'}
     el.onerror=fallback;
     el.src=previewURL(r);
     box.append(el)
   }
   return box
 }
 function previewURL(r){
   return r.kind==='video'&&r.preview?.startsWith('blob:')&&!r.preview.includes('#')?r.preview+'#t=0.01':r.preview
 }
 return {labPreview,batchPreview,modelLabels,uploadRoles,attachmentName,thumbnail,previewURL}
})();
if(typeof module!=='undefined')module.exports=ReferenceDisplay;
