'use strict';
// Temporary analysis belongs to the individual attachment, never to a tag
// number or a saved draft. Only a new, local upload starts the sampler.
(()=>{
 const order=typeof module!=='undefined'?require('./reference-order.js'):ReferenceOrder;
 function create({active,label,field,run,summary,paint,changed}){
   const state=new WeakMap();
   let revision=0;
   const rows=()=>active().filter(ref=>state.has(ref));
   const pending=()=>rows().some(ref=>state.get(ref).busy);
   const direction=ref=>state.get(ref).text?.replace('@Video1',label(ref))||'';
   const normalized=text=>order.convert(text,true).prompt;
   const included=(ref,prompt)=>normalized(prompt).includes(normalized(direction(ref)));
   function render(){
     paint(rows().map(ref=>{
       const data=state.get(ref),text=direction(ref);
       return {name:label(ref),text,error:data.error,busy:data.busy,model:data.model,
         included:!!text&&included(ref,field.value),apply:()=>apply(ref),retry:()=>analyze(ref,false)}
     }))
   }
   function apply(ref,automatic=false){
     if(!active().includes(ref)||!state.get(ref)?.text||included(ref,field.value))return;
     const row=state.get(ref);
     let prompt=field.value;
     // An explicit Insert reference may already have supplied this tag. Keep
     // every other reference and never rewrite a sentence typed by the user.
     if(automatic||!order.replace(prompt,()=>'').trim()){
       const target=normalized(label(ref));
       const mention=order.parse(prompt,true).find(m=>normalized(m.token)===target);
       if(mention){
         row.original=true;
         prompt=(prompt.slice(0,mention.offset)+prompt.slice(mention.offset+mention.token.length)).trim()
       }
     }
     field.value=prompt+(prompt&&!prompt.endsWith('\n')?'\n':'')+direction(ref);
     row.applied=true;
     changed()
   }
   function release(ref){
     const data=state.get(ref);
     if(!data)return;
     data.controller.abort();
     if(data.applied){
       // An edited line now belongs to the user. Remove only the exact,
       // unedited suggestion, including when the provider tag syntax changed.
       const lines=field.value.split('\n'),match=normalized(direction(ref));
       const index=lines.findIndex(line=>normalized(line)===match);
       if(index>=0){
         lines.splice(index,1,...(data.original?[label(ref)]:[]));
         field.value=lines.join('\n')
       }
     }
     state.delete(ref)
   }
   async function analyze(ref,automatic=true){
     if(!ref?.file||ref.kind!=='video'||!active().includes(ref)||state.get(ref)?.busy)return;
     const data={busy:true,controller:new AbortController(),revision,auto:!order.replace(field.value,()=>'').trim()};
     const valid=()=>state.get(ref)===data&&active().includes(ref);
     state.set(ref,data);render();
     try{
       const response=await run(ref.file,{valid,automatic,signal:data.controller.signal});
       if(!valid()||!response){state.delete(ref);return}
       data.text=summary(response.shot);
       data.model=response.model;
       if(!data.text)throw Error('Analysis unavailable.')
     }catch(e){
       if(valid())data.error=e?.name==='Error'&&e.message||'Analysis unavailable.';
       else state.delete(ref)
     }finally{
       data.busy=false;
       // Finish a multi-file selection in the current reference order, even
       // if later clips decode first. Never overwrite an in-progress edit.
       if(!pending()&&!order.replace(field.value,()=>'').trim()){
         for(const item of rows()){
           const row=state.get(item);
           if(row.auto&&row.revision===revision&&row.text)apply(item,true);
           row.auto=false
         }
       }
       render()
     }
   }
   return {analyze,render,release,pending,edited:()=>{revision++}}
 }
 if(typeof module!=='undefined'){module.exports={create};return}
 const field=document.getElementById('prompt'),panel=document.createElement('div');
 panel.id='playgroundShots';panel.setAttribute('aria-live','polite');panel.hidden=true;
 document.getElementById('promptBlock').append(panel);
 let last='';
 function paint(rows){
   const key=JSON.stringify(rows);
   if(key===last)return;
   last=key;panel.hidden=!rows.length;panel.replaceChildren();
   for(const row of rows){
     const card=document.createElement('div'),tag=document.createElement('b'),text=document.createElement('p');
     tag.translate=false;tag.textContent=row.name;
     card.append(tag);
     if(row.busy||row.error){
       text.textContent=row.error||'Analyzing camera and framing…';
       if(row.error)text.className='vError'
     }else{
       text.translate=false;text.textContent=row.text;
       if(row.model){
         const model=document.createElement('small');
         model.translate=false;model.textContent=row.model;card.append(model)
       }
     }
     if(!row.busy){
       const button=document.createElement('button');
       button.type='button';button.disabled=row.included;
       button.textContent=row.error?'Try again':row.included?'In prompt':'Apply to prompt';
       button.onclick=row.error?row.retry:row.apply;card.append(button)
     }
     card.append(text);panel.append(card)
   }
 }
 window.studioVideoShots=create({active:()=>tagsEnabled()?refs:[],label:r=>tag(r),field,
   run:(file,options)=>window.StudioShots.run(file,options),
   summary:shot=>CharacterPrompt.shotSummary(shot),paint,changed:()=>count()});
 field.addEventListener('input',window.studioVideoShots.edited)
})();
