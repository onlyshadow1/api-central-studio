'use strict';
// One analysis per source file, independent of selected outfits, scenes, and takes.
// Queue decoding as well as requests so a large batch won't open many decoders.
window.StudioShots=(()=>{
 const crop={unknown:'Follow source',face:'Face close-up',chest:'Chest up',waist:'Waist up',hips:'Hips up',thigh:'Mid-thigh up',knee:'Knees up',calf:'Calves up',ankle:'Ankles up',full:'Full body'};
 const angle={unknown:'Follow source','eye-level':'Eye level',high:'High angle',low:'Low angle',overhead:'Overhead'};
 const camera={unknown:'Follow source',static:'Static',handheld:'Handheld',tracking:'Tracking',pan:'Pan',tilt:'Tilt',zoom:'Zoom',mixed:'Mixed movement'};
 const fallback='Video analysis failed. Set framing manually or retry.';
 let queue=Promise.resolve();
 function run(file,{valid=()=>true,automatic=true,signal}={}){
   const active=()=>valid()&&!signal?.aborted&&StudioVision.videoEnabled();
   const job=queue.then(async()=>{
     await StudioVision.ready;
     if(!active())return null;
     const image=await ClipAnalysis.shotSheet(file,{signal});
     if(!active())return null;
     const deadline=AbortSignal.timeout(165000);
     const response=await fetch('/reference-ai',{method:'POST',redirect:'error',
       headers:{'Content-Type':'application/json','X-Studio':'1'},
       body:JSON.stringify({action:'shot',image,refresh:!automatic}),
       signal:signal?AbortSignal.any([signal,deadline]):deadline});
     if(!active())return null;
     const data=await response.json();
     if(!response.ok||!data.shot)throw Error(data.error||fallback);
     return data
   });
   queue=job.catch(()=>{});
   return job
 }
 function cancel(entry){
   entry?.shotController?.abort();
   if(entry){entry.shotController=null;entry.analyzing=false}
 }
 function analyze(entry,valid,changed,automatic=true){
   cancel(entry);
   const controller=entry.shotController=new AbortController();
   entry.analyzing=true;entry.shotError='';
   const active=()=>entry.shotController===controller&&valid();
   const finish=(data,error)=>{
     if(!active())return;
     entry.analyzing=false;
     if(data){entry.shot=data.shot;entry.shotModel=data.model}
     entry.shotError=error||'';
     changed()
   };
   return run(entry.file,{valid:active,automatic,signal:controller.signal}).then(data=>finish(data),e=>{
     finish(null,e.name==='Error'?e.message:fallback)
   })
 }
 function panel(host,entry,{change,retry}){
   const shot=entry.shot||{},pending=entry.analyzing;
   const node=(tag,text,parent)=>{
     const el=document.createElement(tag);
     if(text)el.textContent=text;
     (parent||host).append(el);return el
   };
   host.className='shotPanel';
   const row=node('div');row.className='labRow';
   node('strong','Camera & framing',row);
   const settings=node('button',entry.shotModel?'Codex · 4 frames':'Video settings',row);
   settings.type='button';settings.className='labLink';settings.onclick=StudioVision.settings;
   if(pending){
     const status=node('p','Analyzing camera and framing…');status.className='shotPending';status.setAttribute('role','status');
     return
   }
   if(entry.shotError){
     const message=node('p',entry.shotError);message.className='shotError';message.setAttribute('role','alert')
   }else if(!StudioVision.videoEnabled())node('p','Codex analysis is off. Set framing manually or change Reference AI on your PC.');
   const fields=node('div');fields.className='shotFields';
   const modify=(key,value)=>{
     const next={...entry.shot,[key]:value};
     // Do not carry old angle/crop prose into a corrected framing.
     if(key!=='action')next.framing='';
     if(key==='crop'){next.changes=false;next.footwear=value==='unknown'?null:value==='full'}
     entry.shot=next;change()
   };
   function select(title,key,values){
     const label=node('label',null,fields);
     node('span',title,label);
     const select=node('select',null,label);select.id='shot-'+key;
     for(const [id,text] of Object.entries(values))node('option',text,select).value=id;
     select.value=shot[key]||'unknown';select.onchange=()=>{modify(key,select.value);framing.hidden=true}
   }
   select('Crop','crop',crop);select('Angle','angle',angle);select('Camera movement','camera',camera);
   const framing=node('p',shot.framing);framing.translate=false;framing.hidden=!shot.framing;
   const notes=node('label');node('span','Visible action',notes);
   const field=node('textarea',null,notes);field.rows=2;field.maxLength=800;
   field.placeholder='Add your own camera or motion notes…';field.value=shot.action||'';
   field.oninput=()=>modify('action',field.value);
   const tools=node('div');tools.className='shotTools';
   if(entry.shotModel)node('small','Check the crop before generating. Four frames can miss brief changes.',tools);
   if(StudioVision.videoEnabled()){
     const button=node('button',entry.shotModel?'Analyze again':'Analyze video',tools);
     button.className='labLink';button.type='button';button.onclick=retry
   }
   const skipped=node('div');skipped.id='shotOmitted';skipped.hidden=true;
   node('span','Outside this shot',skipped);node('b',null,skipped).translate=false
 }
 return {run,analyze,cancel,panel}
})();
