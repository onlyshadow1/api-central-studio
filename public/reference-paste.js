'use strict';
// Snapshot DataTransfer synchronously. Browsers clear its contents after the
// paste event, and Copy image may expose the same picture as a file and a URL.
const ReferencePaste=(()=>{
 const extensions={'image/png':'png','image/jpeg':'jpg','image/jpg':'jpg','image/webp':'webp','image/bmp':'bmp'};
 const isImage=f=>f.type?.startsWith('image/')||(!f.type&&/\.(?:png|jpe?g|webp|bmp)$/i.test(f.name));
 function imageFile(blob,index){
   const ext=extensions[blob.type];
   if(!ext){
     if(!blob.type&&isImage(blob))return blob;
     throw Error('Paste a PNG, JPEG, WebP or BMP image.')
   }
   if(blob.name&&(blob.name.toLowerCase().endsWith('.'+ext)||ext==='jpg'&&/\.jpeg$/i.test(blob.name)))return blob;
   return new File([blob],'Clipboard-'+(index+1)+'.'+ext,{type:blob.type})
 }
 function link(text,uriList,html){
   const url=uriList?.split(/\r?\n/).find(line=>line&&line[0]!=='#')||text?.trim();
   if(url&&/^https?:\/\/\S+$/i.test(url))return {url};
   if(html&&/<img\b/i.test(html)){
     // Template contents remain inert. Never insert clipboard markup into the page.
     const t=document.createElement('template');t.innerHTML=html;
     const images=t.content.querySelectorAll('img[src]');
     if(images.length===1){
       const src=images[0].getAttribute('src').trim();
       if(/^https?:\/\/\S+$/i.test(src))return {url:src}
     }
   }
   return null
 }
 function fromEvent(e){
   const data=e.clipboardData,target=e.target;
   if(!data||e.defaultPrevented||target?.isContentEditable||target?.closest?.('input,select,dialog,[role="textbox"]'))return null;
   const text=data.getData('text/plain');
   // An image-only paste in the prompt would otherwise do nothing. Preserve
   // all native text editing, including URLs, selections and undo history.
   const textarea=target?.closest?.('textarea');
   if(textarea&&(textarea.id!=='prompt'||text))return null;
   let files=Array.from(data.files||[]);
   if(!files.length)files=Array.from(data.items||[]).filter(i=>i.kind==='file').map(i=>i.getAsFile()).filter(Boolean);
   if(files.length){
     const images=files.filter(isImage);
     return images.length?{files:images}:null
   }
   if(textarea)return null;
   return link(text,data.getData('text/uri-list'),data.getData('text/html'))
 }
 async function read(clipboard){
   // Called exclusively by the Paste button. Ctrl+V needs no read permission.
   if(!clipboard?.read&&clipboard?.readText)return link(await clipboard.readText());
   if(!clipboard?.read)throw Error('Press Ctrl+V in References to paste an image or direct image link.');
   let items;
   try{items=await clipboard.read()}
   catch{throw Error('Clipboard access unavailable. Click References and press Ctrl+V.')}
   const files=[];
   for(const item of items){
     const type=item.types.find(t=>Object.hasOwn(extensions,t));
     if(type)files.push(await item.getType(type))
   }
   if(files.length)return {files};
   const get=async type=>{
     const item=items.find(i=>i.types.includes(type));
     return item?(await item.getType(type)).text():''
   };
   return link(await get('text/plain'),await get('text/uri-list'),await get('text/html'))
 }
 function publicURL(value){
   let u;
   try{u=new URL(value)}catch{}
   if(!u||u.protocol!=='https:'||u.username||u.password)throw Error('Enter a public HTTPS link.');
   return u
 }
 function roles(mode,refs){
   return mode.roles.filter(r=>r.kind==='image'&&r.max>0&&refs.filter(x=>x.role===r.id&&!x.empty).length<r.max)
 }
 // Check links in the browser, including signed URLs without a file extension.
 // Never proxy an arbitrary clipboard URL through the local API server.
 function imageInfo(url){
   return new Promise((resolve,reject)=>{
     const img=new Image();img.referrerPolicy='no-referrer';
     const timer=setTimeout(()=>{img.removeAttribute('src');fail()},8000);
     function fail(){
       clearTimeout(timer);
       reject(Error('Could not preview this link. Copy the image itself or use Add URL.'))
     }
     img.onerror=fail;
     img.onload=()=>{
       clearTimeout(timer);
       resolve({width:img.naturalWidth,height:img.naturalHeight,linkPreview:true})
     };
     img.src=url.href
   })
 }
 return {fromEvent,read,imageFile,publicURL,roles,imageInfo}
})();
if(typeof module!=='undefined')module.exports=ReferencePaste;
