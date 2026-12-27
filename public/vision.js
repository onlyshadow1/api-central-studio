'use strict';
// Photo analysis and subscription-backed video analysis have independent controls.
const StudioVision=(()=>{
 const providers={openai:'OpenAI',anthropic:'Claude',compatible:'OpenAI compatible'};
 const defaults={openai:'gpt-4.1-mini',anthropic:'claude-haiku-5-5',compatible:''};
 const phone=location.protocol==='https:';
 let current={provider:'openai',auto:false,connected:false};
 const state=new WeakMap();
 const statusText=()=>current.auto?'Automatic':current.connected?'Manual':'Set up';
 async function request(action,options={}){
   const r=await fetch('/reference-ai',{method:'POST',headers:{'Content-Type':'application/json','X-Studio':'1'},
     body:JSON.stringify({action,...options}),redirect:'error',signal:AbortSignal.timeout(85000)});
   const result=await r.json();
   if(!r.ok)throw Error(result.error||'Analysis unavailable.');
   return result
 }
 function paint(){
   document.querySelectorAll('.visionSettings').forEach(b=>{
     b.innerHTML='<i></i><span>Reference AI</span><small>'+statusText()+'</small>';
     b.classList.toggle('isOn',current.auto);
     b.title=current.connected?providers[current.provider]+' · '+current.model:'Set up reference analysis';
     b.onclick=settings
   });
 }
 async function refresh(){
   try{current=await request('status')}catch{current={...current,connected:false,auto:false}}
   paint()
 }
 const ready=refresh();
 const modal=document.createElement('dialog');
 modal.id='visionModal';modal.setAttribute('aria-labelledby','visionTitle');
 document.body.append(modal);
 function settings(){
   const cfg=current;
   modal.innerHTML='<div class="bar"><h2 id="visionTitle">Reference AI</h2><button type="button" aria-label="Close" id="vClose">'+icon('x')+'</button></div>'+
    '<div class="vBody"><div class="videoPolicy"><label class="vAuto"><input type="checkbox" id="vVideo"><span>Analyze videos with Codex</span></label>'+
    '<p>Studio sends four reduced frames from each new video to Codex using the ChatGPT sign-in on your PC. This uses plan allowance, including for shared clips. No API fallback.</p><span role="status" id="vVideoStatus"></span></div>'+
    '<p>Analyze new photos for pose, character, clothing or scenery. Review the description before generating.</p>'+
    '<label>Vision provider<select id="vProvider">'+Object.entries(providers).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
    '<label id="vAddress">HTTPS API base<input id="vEndpoint" type="url" placeholder="https://example.org/v1" autocomplete="off"></label>'+
    '<label>Vision model<input id="vModel" maxlength="180" spellcheck="false" autocomplete="off"></label>'+
    (phone?'<p>Manage vision connections on the host computer.</p>':
    '<label>API key<input type="password" id="vKey" autocomplete="new-password" spellcheck="false"></label><p id="vKeyHint"></p>'+
    '<label class="vAuto"><input id="vAuto" type="checkbox"><span>Analyze new images automatically</span></label>')+
    '<p class="vPrivacy">Photo analysis uses your selected API and may cost credits. It sends a resized image and any notes, including uploads from a paired phone. Saved images are skipped.</p>'+
    '<p role="alert" id="vError" hidden></p>'+
    (phone?'':'<div class="actions"><button class="secondary" id="vClear">Reset analysis</button><button class="primary" id="vSave">Save settings</button></div>')+
    '<details><summary>MCP</summary><p>Connect your AI client to the local MCP server. See docs/MCP.md in your download. The app uses the provider above for automatic analysis.</p><code>node reference-mcp.cjs</code></details></div>';
   const provider=$('vProvider'),model=$('vModel'),endpoint=$('vEndpoint');
   const video=$('vVideo'),videoStatus=$('vVideoStatus');
   video.checked=!!cfg.videoAuto;video.disabled=phone;
   video.onchange=async()=>{
     video.disabled=true;videoStatus.textContent='';
     try{
       const {videoAuto}=await request('video-settings',{enabled:video.checked});
       current.videoAuto=videoAuto;video.checked=videoAuto;
       videoStatus.textContent='Video setting saved.';
       window.dispatchEvent(new Event('studio-video-settings'))
     }catch(e){video.checked=!!current.videoAuto;videoStatus.textContent=e.message}
     finally{video.disabled=false}
   };
   provider.value=cfg.provider;
   function fields(){
     const same=provider.value===cfg.provider;
     model.value=same&&cfg.model?cfg.model:defaults[provider.value];
     endpoint.value=same&&provider.value==='compatible'?cfg.endpoint||'':'';
     $('vAddress').hidden=provider.value!=='compatible';
     if(phone){provider.disabled=model.disabled=endpoint.disabled=true;return}
     $('vKey').value='';
     $('vKeyHint').textContent=same&&cfg.connected?'Leave blank to keep the current key.':
       provider.value==='openai'?'Leave blank to use your connected Playground OpenAI key.':'Use a vision API key for this provider.';
     $('vAuto').checked=same&&cfg.auto
   }
   $('vClose').onclick=()=>modal.close();
   modal.onclose=()=>modal.replaceChildren();
   provider.onchange=fields;fields();
   if(!phone){
     async function apply(clear){
       const action=clear?'clear':'save';
       const values=clear?{}:{provider:provider.value,key:$('vKey').value.trim(),model:model.value.trim(),
         endpoint:endpoint.value.trim(),auto:$('vAuto').checked};
       modal.inert=true;
       try{
         current=await request(action,values);
         paint();modal.close();
         notify(clear?'Reference AI settings reset.':'Reference AI settings saved.')
       }catch(e){$('vError').textContent=e.message;$('vError').hidden=false}
       finally{modal.inert=false}
     }
     $('vSave').onclick=()=>apply(false);
     $('vClear').onclick=()=>apply(true);
   }
   modal.showModal()
 }
 // The original file remains untouched for the reference and the library.
 async function preview(file){
   const url=URL.createObjectURL(file);
   try{
     const img=new Image();img.src=url;await img.decode();
     const c=document.createElement('canvas'),scale=Math.min(1,1536/Math.max(img.naturalWidth,img.naturalHeight));
     c.width=Math.max(1,Math.round(img.naturalWidth*scale));c.height=Math.max(1,Math.round(img.naturalHeight*scale));
     const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
     ctx.drawImage(img,0,0,c.width,c.height);
     return c.toDataURL('image/jpeg',.89)
   }finally{URL.revokeObjectURL(url)}
 }
 const queue=[];
 let running=0;
 function pump(){
   while(running<2&&queue.length){
     running++;
     const {run,resolve,reject}=queue.shift();
     run().then(resolve,reject).finally(()=>{running--;pump()})
   }
 }
 function schedule(run){return new Promise((resolve,reject)=>{queue.push({run,resolve,reject});pump()})}
 function result(file,role,mode){
   if(!state.has(file))state.set(file,new Map());
   const key=role==='scene'?role+mode:role,all=state.get(file);
   if(!all.has(key))all.set(key,{});
   return all.get(key)
 }
 const listeners=new Set();
 function changed(){for(const fn of listeners)fn()}
 async function analyze(file,role,mode,notes='',automatic=false,valid=()=>true){
   await ready;
   if(automatic&&!current.auto)return;
   if(!current.connected){if(!automatic)settings();return}
   const row=result(file,role,mode);
   if(row.busy||automatic&&row.attempted)return row.busy;
   row.attempted=true;row.error='';
   row.busy=schedule(async()=>{
     if(!valid()||automatic&&!current.auto)return;
     const image=await preview(file);
     if(!valid()||automatic&&!current.auto)return;
     const data=await request('analyze',{image,role,mode,notes:notes.trim(),automatic});
     row.text=data.text;row.model=data.model;
     return data.text
   }).catch(e=>{row.error=e.message||'Analysis unavailable.'}).finally(()=>{row.busy=null;changed()});
   changed();
   return row.busy
 }
 function status(el,row){
   el.hidden=!row.busy&&!row.error&&!row.text;
   el.classList.toggle('vError',!!row.error);
   el.textContent=row.busy?'Analyzing reference…':row.error||row.model||''
 }
 function controls(host,manual){
   host.innerHTML='<button type="button" class="visionSettings"></button><button type="button" class="vAnalyze">Analyze image</button><span role="status" class="vStatus" hidden></span>';
   host.querySelector('.vAnalyze').onclick=manual;paint();
   return (row={},disabled=false)=>{
     const btn=host.querySelector('.vAnalyze');
     btn.disabled=disabled||!!row.busy;
     btn.textContent=row.text?'Analyze again':'Analyze image';
     status(host.querySelector('.vStatus'),row)
   }
 }
 function watch(host,update){
   const run=()=>{if(host.isConnected)update();else listeners.delete(run)};
   listeners.add(run);run();
   return ()=>listeners.delete(run)
 }
 // A completed analysis never replaces an edit made while it was running.
 function gallery(host,role,mode,items,field){
   const valid=f=>host.isConnected&&host.closest('dialog')?.open&&items().some(r=>r.file===f);
   const bar=document.createElement('div'),proposal=document.createElement('div');
   bar.className='vRow';proposal.className='vSuggestion';host.append(bar,proposal);
   const inserted=new Map();
   const selected=()=>items().filter(i=>i.enabled).map(i=>i.file);
   const render=controls(bar,async()=>{
     if(!current.connected)return settings();
     for(const file of selected()){
       if(!valid(file))break;
       await run(file,false)
     }
   });
   function update(){
     const refs=selected(),rows=refs.map(f=>result(f,role,mode));
     render(rows.find(r=>r.busy)||rows.find(r=>r.error)||rows.find(r=>r.text),!refs.length);
     proposal.replaceChildren();
     for(const [i,r] of rows.entries()){
       if(!r.text||inserted.get(refs[i])===r.text||field.value.includes(r.text))continue;
       const row=document.createElement('div'),text=document.createElement('p'),add=document.createElement('button');
       text.textContent=r.text;text.translate=false;
       add.type='button';add.textContent='Add to description';add.className='labLink';
       add.onclick=()=>{insert(refs[i],r.text);update()};
       row.append(text,add);proposal.append(row)
     }
   }
   function insert(file,text){
     const v=field.value.trim();
     field.value=v?v+'\n'+text:text;
     inserted.set(file,text)
   }
   async function run(file,auto){
     const notes=auto?'':field.value.slice(0,2000);
     const text=await analyze(file,role,mode,notes,auto,()=>valid(file));
     if(!text||!valid(file)||!selected().includes(file))return;
     if(!field.value.trim()||field.value.trim()===[...inserted.values()].join('\n')){
       inserted.set(file,text);
       field.value=selected().map(f=>inserted.get(f)).filter(Boolean).join('\n')
     }
     update()
   }
   const unwatch=watch(host,update);
   return {auto:file=>run(file,true),update,unwatch,remove(file){
     const old=inserted.get(file);
     if(old)field.value=field.value.split('\n').filter(s=>s!==old).join('\n');
     inserted.delete(file);update()
   }}
 }
 function source(host,entry,notifyChange){
   if(!host||entry?.kind!=='image'){if(host)host.hidden=true;return}
   host.hidden=false;
   const role='source';
   const file=entry.file,row=result(file,role);
   const render=controls(host,async()=>{
     const notes=entry.notes||'';
     const text=await analyze(file,role,'normal',notes.slice(0,2000),false,()=>host.isConnected);
     if(text&&(entry.notes||'')===notes){
       entry.notes=field.value=text;
       entry.touched=false;
       notifyChange()
     }
   });
   const field=document.createElement('textarea');
   field.rows=2;field.placeholder='Describe this pose or camera angle…';field.setAttribute('aria-label','Source notes');
   field.value=entry.notes||'';field.oninput=()=>{entry.notes=field.value;entry.touched=true;notifyChange()};
   const suggestion=document.createElement('div');suggestion.className='vSuggestion';
   host.append(field,suggestion);
   return watch(host,()=>{
     render(row);
     suggestion.replaceChildren();
     if(!entry.touched&&row.text&&entry.notes!==row.text){field.value=entry.notes=row.text;notifyChange()}
     if(entry.touched&&row.text&&!field.value.includes(row.text)){
       const text=document.createElement('p'),apply=document.createElement('button');
       text.translate=false;text.textContent=row.text;
       apply.className='labLink';apply.textContent='Add to description';
       apply.onclick=()=>{field.value=entry.notes=[field.value.trim(),row.text].filter(Boolean).join(' ');suggestion.replaceChildren();notifyChange()};
       suggestion.append(text,apply)
     }
   })
 }
 // Playground remains a free-form editor. Suggestions stay separate until
 // the author explicitly appends one and may have different roles per file.
 const pickers=new WeakMap();
 let stopEditor;
 function playground(pictures){
   const block=$('refBlock');if(!block)return;
   let host=$('visionEditor');
   if(!host){
     host=document.createElement('details');host.id='visionEditor';
     host.innerHTML='<summary>Reference AI</summary><div class="vFields"><select aria-label="Image reference"></select><select aria-label="Reference role"><option value="scene">Background</option><option value="outfit">Outfit</option><option value="accessory">Accessory</option><option value="people">Character</option><option value="source">Pose</option></select><select aria-label="Scene mode"><option value="exact">Exact</option><option value="normal" selected>Normal</option><option value="free">Free</option></select></div><div class="vRow"></div><textarea rows="3" aria-label="Reference description" placeholder="Describe this reference…"></textarea><button type="button" class="labLink">Add to prompt</button>';
     block.append(host)
   }
   stopEditor?.();host.hidden=!pictures.length;
   if(!pictures.length){host.open=false;return}
   const [pick,role,mode]=host.querySelectorAll('select'),notes=host.querySelector('textarea'),apply=host.querySelector(':scope > button');
   const index=pick.selectedIndex;
   pick.replaceChildren(...pictures.map((f,i)=>new Option(f.name,String(i))));
   pick.selectedIndex=Math.max(0,Math.min(index,pictures.length-1));
   function config(f){
     if(!pickers.has(f))pickers.set(f,{role:'scene',mode:'normal'});
     return pickers.get(f)
   }
   const file=()=>pictures[+pick.value],row=()=>result(file(),role.value,mode.value);
   const render=controls(host.querySelector('.vRow'),async()=>{
     const f=file(),target=row(),before=notes.value;
     const value=await analyze(f,role.value,mode.value,before.slice(0,2000),false,()=>refs.some(r=>r.file===f));
     if(value&&f===file()&&target===row()&&notes.value===before&&host.isConnected&&refs.some(r=>r.file===f)){
       notes.value=target.edit=value;apply.disabled=false
     }
   });
   function update(){
     const r=row();render(r);
     if(r.edit===undefined)notes.value=r.text||'';
     apply.disabled=!notes.value.trim();
     host.querySelector('summary').textContent=r.busy?'Analyzing reference…':r.error?'Analysis unavailable.':r.text?'Description ready':'Reference AI';
   }
   function switchFile(){
     const c=config(file());role.value=c.role;mode.value=c.mode;mode.hidden=c.role!=='scene';
     notes.value=row().edit??row().text??'';update()
   }
   pick.onchange=switchFile;
   role.onchange=mode.onchange=()=>{pickers.set(file(),{role:role.value,mode:mode.value});switchFile()};
   notes.oninput=()=>{row().edit=notes.value;apply.disabled=!notes.value.trim()};
   apply.onclick=()=>{
     const ref=refs.find(r=>r.file===file());if(!ref||!notes.value.trim())return;
     const text=role.value==='scene'?CharacterPrompt.sceneDirection(mode.value)+' '+notes.value.trim():notes.value.trim();
     const prompt=$('prompt');prompt.value=[prompt.value.trim(),tag(ref)+' '+text].filter(Boolean).join('\n');
     prompt.dispatchEvent(new Event('input',{bubbles:true}));prompt.focus()
   };
   switchFile();stopEditor=watch(host,update)
 }
 function imported(file){
   const {role,mode}=pickers.get(file)||{role:'scene',mode:'normal'};
   return analyze(file,role,mode,'',true,()=>refs.some(r=>r.file===file))
 }
 return {ready,settings,refresh,paint,gallery,source,playground,imported,analyze,result,videoEnabled:()=>!!current.videoAuto}
})();
window.studioVision=StudioVision;
