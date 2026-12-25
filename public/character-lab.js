'use strict';
(()=>{
const root=$('characterLab'),modalEl=$('labModal'),PREF='character-lab-choice-v1';
const symbol=(id)=>icon(id);
const escAttr=v=>esc(String(v??''));
const names={people:'Character',outfit:'Outfit',scene:'Background'};
const defaults={kind:'video',who:'keep',outfit:'keep',scene:'keep',sceneMode:'normal',rotate:false,camera:false,motion:'subtle',model:{},excluded:{},texts:{scene:'',outfit:''},wardrobes:{}};
let options;
try{options={...defaults,...JSON.parse(localStorage.getItem(PREF)||'{}')}}catch{options=defaults}
const urls=new Map();
function thumb(f){
 if(!urls.has(f))urls.set(f,URL.createObjectURL(f));
 return urls.get(f)
}
function revoke(file){if(urls.has(file)){URL.revokeObjectURL(urls.get(file));urls.delete(file)}}
const queue={image:[],video:[]},active={video:0,image:0};
// An incoming link can be edited before the underlying video is available.
// Keep prior clips out of that prompt and out of the generation path.
let linked=null;
const waitingFile=()=>!!linked&&options.kind==='video';
const files=()=>waitingFile()?[]:queue[options.kind],current=()=>waitingFile()?0:active[options.kind];
let store,db,choices=[],loading=false,creating=false,opened=false;
let wardrobeEdited=false;
let runOffset=Number(options.runOffset)||0;
const repetitions=()=>Number($('labCount').value)||1;
const entries=()=>files().flatMap(file=>Array(repetitions()).fill(file));
const person=()=>db.people.find(x=>x.id===options.who);
const disabled=(p,i)=>(p.excluded??options.excluded[p.id]??[]).includes(i);
const activeRefs=()=>person()?.files.filter((_,i)=>!disabled(person(),i))||[];
const roleOf=(p,i)=>p.roles?.[i]||'both';
const roles=()=>person()?.files.map((_,i)=>roleOf(person(),i)).filter((_,i)=>!disabled(person(),i))||[];
const choice=()=>choices.find(x=>x.id===$('labModel').value);
const prefsSave=()=>{try{localStorage.setItem(PREF,JSON.stringify(options))}catch{notify('Could not save the current selection.')}}
function showLab(lab){
 if(document.body.classList.contains('labActive')===lab)return;
 if(creating||busy||loading)return notify('Wait for the current operation to finish.');
 document.body.classList.toggle('labActive',lab);
 $('labTab').setAttribute('aria-pressed',lab);$('studioTab').setAttribute('aria-pressed',!lab);
 document.title='API Central Studio · '+(lab?'Character Lab':'Playground');
 if(lab&&db){models();showReuse();summary()}
 if(!lab)$('characterLab').querySelector('video')?.pause();
 window.scrollTo(0,0)
}
// The top tab returns to a saved draft. It must not look like a fresh
// wardrobe selection was applied to an existing prompt or its attachments.
$('studioTab').onclick=()=>{
 if(!db||!document.body.classList.contains('labActive')||!labSource||
    (labSource.batch.outfitId===options.outfit&&!wardrobeEdited))return showLab(false);
 if(loading||creating||busy)return notify('Wait for the current operation to finish.');
 const hasInput=files().length>0;
 dialog('Which draft do you want?',
   '<p>The saved draft still uses its original outfit instructions. Create a new draft to apply the current selection.</p>'+
   '<div class="labChoice"><span>Selected outfit</span><strong>'+esc(group('outfit',0).name)+'</strong></div>'+
   '<div class="actions"><button class="secondary" id="labSaved">Open saved draft</button>'+
   '<button class="primary" id="labFresh">'+(hasInput?'Preview new draft':'Reuse draft source')+'</button></div>');
 $('labSaved').onclick=()=>{modalEl.close();showLab(false)};
 $('labFresh').onclick=()=>{modalEl.close();if(hasInput)review();else reuseSource()}
};
$('labTab').onclick=()=>showLab(true);
function showReuse(){
 const button=$('labReuse');
 if(!button)return;
 button.hidden=waitingFile()||!!files().length||!labSource||labSource.ref.kind!==options.kind;
 if(!button.hidden)button.title=labSource.ref.name||labSource.ref.file.name||''
}
function reuseSource(){
 if(!labSource||loading||creating)return;
 const {file,name}=labSource.ref;
 // Pass only the original source through the usual media checks. All other
 // references are rebuilt from the visible selection, never the old draft.
 return ingest([file.name?file:new File([file],name,{type:file.type})],false)
}
function nextBtn(){
 const next=draft.labNext?.();
 $('nextLab').hidden=!next;
 if(next){
   $('nextLab').innerHTML='Next draft · '+next.index+'/'+next.total+symbol('arrow-right');
   $('nextLab').title=next.name;
   $('nextLab').onclick=async()=>{try{await draft.openLabNext()}catch(e){notify(e.message)}}
 }
}
window.addEventListener('labdraftchange',()=>queueMicrotask(nextBtn));
window.openCharacterHistory=()=>{creating=false;showLab(false);switchTab('history')};
window.labQueueStatus=text=>{if($('labProgress'))$('labProgress').textContent=text;root.inert=!!text};
root.innerHTML='<div class="labLoading">'+symbol('loader-circle')+' Opening your local library…</div>';
const row=(id,title,actions='')=>'<div class="labRow"><h2 id="'+id+'Heading">'+title+'</h2>'+actions+'</div>';
const seg=(id,items)=>'<div class="labSegment" id="'+id+'">'+items.map(([k,n])=>'<button type="button" data-key="'+k+'">'+n+'</button>').join('')+'</div>';
const smallButton=(id,s,n)=>'<button class="labTool" id="'+id+'">'+symbol(s)+n+'</button>';
const tick=()=>'<em class="labTick">'+symbol('check')+'</em>';
function gallery(group){
 const scene=group==='scene';
 return '<section class="labGroup" id="'+group+'Group">'+row(group,names[group],'<div class="labTools">'+
 (scene?'<label title="Cycle through backgrounds across clips and batches" class="switch"><input type="checkbox" id="labRotate">Rotate</label>':'')+
 smallButton(group+'Describe','align-left','Describe')+smallButton(group+'Add','plus','Add')+'</div>')+
 '<div class="labCards" id="'+group+'Cards"></div><div id="'+group+'Caption" class="labCaption"></div><div id="'+group+'Custom" hidden><textarea rows="2" aria-label="Describe '+group+'" placeholder="Describe the '+(scene?'new location, sunlight and furnishings':'cut, colors, fabric and lettering')+'…"></textarea></div></section>'
}
function build(){
 root.innerHTML='<div class="labGrid"><div class="labColumn labInputs">'+
 '<section class="labSource">'+row('source','References',seg('labKinds',[['video',symbol('video')+'Videos'],['image',symbol('image')+'Photos']]))+
 '<input id="labFiles" type="file" multiple hidden><div id="labSourceArea"></div><button id="labReuse" class="labLink" hidden>Reuse draft source</button><div id="labQueue"></div>'+
 '<div class="labRepeats"><label>Takes per source<select id="labCount">'+[1,2,3,4,5,6].map(n=>'<option value="'+n+'">'+n+'</option>').join('')+'</select></label><button id="labHelp">'+symbol('circle-help')+'How it works</button></div></section>'+
 '<section class="labDirection">'+row('motion','Motion','<label class="switch" id="labCameraWrap"><input type="checkbox" id="labCamera">Lock camera</label>')+
 seg('labMotion',[['match','Close'],['subtle','Subtle variation'],['freer','Freer']])+
 '<p id="labMotionHelp"></p><label>Extra direction <textarea id="labNotes" placeholder="Optional, e.g. turn away and smile back at the camera."></textarea></label></section>'+
 '<section class="labSettings">'+row('model','Generation model','<div class="labTools"><span id="labModeration"></span>'+smallButton('labBrowse','layout-grid','Browse')+'</div>')+
 '<select id="labModel" aria-label="Model and provider"></select><div id="labModelInfo"></div><div class="vRow"><button class="visionSettings"></button></div></section></div>'+
 '<div class="labColumn labLibrary"><section class="labProfile">'+row('who','Character',smallButton('addPerson','plus','New character'))+
 '<div id="labPerson"></div></section>'+gallery('outfit')+gallery('scene')+'</div></div>'+
 '<div class="labDock"><div class="labBar"><div id="labSummary" role="status"></div><div class="labActions"><button id="labPrompt" class="secondary">'+symbol('align-left')+'View prompt</button>'+
 '<button id="labBuild" class="primary"></button></div></div></div><div id="labProgress" aria-live="polite"></div>';
 StudioVision.paint();
 const variants={exact:'Keep the same layout, objects and light.',normal:'Keep the setting and vary the details.',free:'Create a new place with a similar mood.'};
 if(!Object.hasOwn(variants,options.sceneMode))options.sceneMode='normal';
 $('sceneGroup').insertAdjacentHTML('beforeend','<div class="vMode"><strong>Scene mode</strong>'+seg('vModes',[['exact','Exact'],['normal','Normal'],['free','Free']])+'</div><small id="vModeHelp"></small>');
 const syncModes=()=>{marked('vModes',options.sceneMode);$('vModeHelp').textContent=variants[options.sceneMode]};
 syncModes();
 $('vModes').onclick=e=>{const key=e.target.closest('[data-key]')?.dataset.key;if(key){options.sceneMode=key;syncModes();summary()}};
 $('labKinds').onclick=e=>{const key=e.target.closest('[data-key]')?.dataset.key;if(!key||loading||key===options.kind)return;options.kind=key;paint()};
 $('labMotion').onclick=e=>{const key=e.target.closest('[data-key]')?.dataset.key;if(key){options.motion=key;direction();summary()}};
 $('labCamera').onchange=e=>{options.camera=e.target.checked;summary()};
 $('labCount').onchange=updateTake;
 $('labHelp').onclick=help;
 $('labBrowse').onclick=browse;
 $('labFiles').onchange=e=>{ingest([...e.target.files]);e.target.value=''};
 $('labReuse').onclick=reuseSource;
 $('labNotes').oninput=summary;
 $('labRotate').onchange=e=>{options.rotate=e.target.checked;renderGallery('scene');summary()};
 $('labModel').onchange=()=>{options.model[options.kind]=$('labModel').value;modelInfo();summary()};
 $('addPerson').onclick=()=>edit('people');
 for(const g of ['outfit','scene']){
   $(g+'Add').onclick=()=>edit(g);
   $(g+'Describe').onclick=()=>{select(g,options[g]==='text'?'keep':'text');if(options[g]==='text')$(g+'Custom').firstChild.focus()};
   $(g+'Custom').firstChild.oninput=e=>{options.texts[g]=e.target.value;if(g==='outfit')wardrobeEdited=true;summary()}
 }
 $('labBuild').onclick=()=>makeDrafts(false);
 $('labPrompt').onclick=()=>review();
 root.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();root.classList.add('dragging')}};
 root.ondragleave=e=>{if(!root.contains(e.relatedTarget))root.classList.remove('dragging')};
 root.ondrop=e=>{e.preventDefault();root.classList.remove('dragging');if(!modalEl.open)ingest([...e.dataTransfer.files])}
}
function marked(id,val){
 for(const group of [$(id),$('clip-'+id)])
   group?.querySelectorAll('[data-key]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.key===val))
}
function paint(){
 const video=options.kind==='video';
 marked('labKinds',options.kind);$('labFiles').accept=video?'video/mp4,video/quicktime,.mp4,.mov':'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
 // Keep missing selections distinct from deliberately keeping the source performer.
 if(!['text','keep'].includes(options.scene)&&!db.scene.some(x=>x.id===options.scene))options.scene='keep';
 $('labLocal').innerHTML=symbol('hard-drive')+'PC library';
 const notice=store.conflict?'Sync conflict · Local edits kept':store.pending?'Saved on this device · Refresh to sync':'';
 let sync=$('labSync');
 if(!sync){sync=document.createElement('p');sync.id='labSync';sync.setAttribute('role','status');$('labPerson').before(sync)}
 sync.hidden=!notice;sync.textContent=notice;
 drawSources();direction();renderPerson();renderGallery('outfit');renderGallery('scene');models();summary()
}
function direction(){
 const video=options.kind==='video';
 $('motionHeading').textContent=video?'Motion':'Pose';$('labCameraWrap').hidden=!video;
 $('labCamera').checked=options.camera;marked('labMotion',options.motion);
 $('labMotionHelp').textContent=video?({subtle:'Second take with the same rhythm and fresh gestures.',match:'Second take with small changes in timing and transitions.',freer:'Second take with improvised gestures between key beats.'})[options.motion]:
 ({subtle:'Keep the framing and slightly adjust the pose.',match:'Match the pose, eye line and crop closely.',freer:'Explore a new pose from the same camera position.'})[options.motion];
 $('labNotes').placeholder=video?'Optional, e.g. turn away and smile back at the camera.':'Optional, e.g. keep the phone in the same hand.'
}
function help(){
 dialog('How Character Lab works','<div class="labHelpCopy">'+
 '<h3>1. Add sources</h3><p>Drop clips or photos together. Takes per source creates different drafts from each file. Three clips with two takes each make six drafts. New files stay here until you clear them or reload the tab.</p>'+
 '<h3>2. Choose a character</h3><p>Edit the character to assign Face, Body or Both to each card. Those cards alone guide features, proportions and markings. The source guides framing and performance. Choosing Original person keeps the performer in the source.</p>'+
 '<h3>3. Choose what changes</h3><p>Pick an outfit and a background, describe them in words, or keep the originals. Rotate cycles through saved scenes starting at your selection. Turn it off to reuse one location. Every video option asks for a new take. Close changes the least, Freer the most.</p>'+
 '<h3>4. Review and generate</h3><p>Browse filters models by provider and available moderation options. The Lab lists modes that accept the source and multiple images. Playground has the full catalog. Model limits and results vary, so check identity and markings in each output.</p>'+
 '<p>View prompt shows the reference order. Opening drafts is free. With APIPod and GenGen, Review batch cost lets you confirm multiple requests together. Other providers use individual drafts. Only confirmation uploads your references for generation. Keep this tab open while submitting.</p>'+
 '<p>Profiles and galleries sync through the PC. Reload to see changes from another device. Drafts and History stay in each browser. Removing a preset leaves the original files intact. Camera Room needs separate approval for each result.</p></div>')
}
function browse(){
 const hosts=[...new Map(choices.map(c=>[c.provider.id,c.provider.name]))];
 dialog('Compatible '+options.kind+' models','<input type="search" id="labFind" aria-label="Search models" placeholder="Search by model, provider or ID">'+
 '<div class="labRow labFilters"><select id="labHost" aria-label="Filter by provider"><option value="">All providers</option>'+hosts.map(([id,name])=>'<option value="'+escAttr(id)+'">'+esc(name)+'</option>').join('')+'</select>'+
 '<select id="labPolicy" aria-label="Filter by moderation"><option value="">All moderation options</option><option value="spicy">Spicy</option><option value="low">Low moderation available</option><option value="standard">Standard</option></select></div>'+
 '<p id="labFound"></p><div id="labMatches"></div><p>Only modes that support multiple references are listed. Use Playground for the full catalog. Provider rules apply.</p>');
 const matches=$('labMatches');
 function search(){
   const q=$('labFind').value.toLowerCase().trim(),p=$('labHost').value,k=$('labPolicy').value;
   const visible=choices.filter(c=>(!p||c.provider.id===p)&&(!k||(k==='standard'?!c.spicy:c[k]))&&
     (c.label+' '+c.spec.id).toLowerCase().includes(q));
   $('labFound').textContent=visible.length+' matching modes';
   matches.innerHTML=visible.map((c,i)=>'<button data-choice="'+i+'"><span>'+esc(c.label)+'<small>'+c.imageRole.max+' images max · '+(c.spicy?'Spicy':c.low?'Standard or low moderation':'Standard')+'</small></span>'+symbol(choice()?.id===c.id?'check':'chevron-right')+'</button>').join('');
   matches.querySelectorAll('button').forEach(b=>b.onclick=()=>{
     $('labModel').value=visible[+b.dataset.choice].id;
     $('labModel').onchange();
     modalEl.close()
   })
 }
 $('labHost').onchange=$('labPolicy').onchange=$('labFind').oninput=search;
 search();$('labFind').focus()
}
function models(){
 const previous=$('labModel').value,low=$('labLow')?.checked;
 choices=CharacterModels.list(providers,options.kind);
 const remembered=options.model[options.kind];
 $('labModel').innerHTML=choices.map(c=>'<option value="'+escAttr(c.id)+'">'+esc(c.label)+'</option>').join('');
 if(choices.some(c=>c.id===remembered))$('labModel').value=remembered;
 else if(choices.length)$('labModel').value=(choices.find(c=>!c.spicy)||choices[0]).id;
 modelInfo();
 if(low&&previous===$('labModel').value&&$('labLow'))$('labLow').checked=true
}
function modelInfo(){
 const c=choice();
 $('labModeration').innerHTML=c?.low?'<label class="switch"><input type="checkbox" id="labLow">Low moderation</label>':c?.spicy?'<span>Spicy</span>':'<span>Standard</span>';
 if($('labLow'))$('labLow').onchange=summary;
 const clip=c&&(c.spec.nativeTags||c.spec.id.startsWith('wan-3'))?' · 1–15s clips':c?.provider.id==='apipod'&&c.spec.id.startsWith('happywan')?' · 2–45s clips':'';
 $('labModelInfo').textContent=c?c.imageRole.max+' images max'+(options.kind==='video'?clip:' including source')+' · '+choices.length+' compatible modes':'Choose another media type.'
}
function renderPerson(){
 const item=person(),refs=activeRefs();
 $('labPerson').innerHTML='<div class="labIdentity"><button class="labFace" id="pickPerson">'+(refs.length?'<img src="'+thumb(refs[0])+'" alt="">':symbol('film'))+
 '<span><strong>'+esc(item?.name||sourceName())+symbol('chevron-down')+'</strong><small>'+(item?refs.length+' identity reference'+(refs.length===1?'':'s'):options.who==='keep'?'Keep the source performer':'Saved character unavailable')+'</small></span></button>'+
 (item?'<button class="labMini" id="labCardsEdit" title="Manage identity references">'+refs.slice(1,4).map(f=>'<img alt="" src="'+thumb(f)+'">').join('')+'</button><button id="editPerson" class="secondary">'+symbol('sliders-horizontal')+'Edit</button>':'')+'</div>'+
 (item?.text?'<p class="labBio" title="'+escAttr(item.text)+'">'+esc(item.text)+'</p>':'')+
 (item?'<p class="labGuard">'+symbol('shield-check')+'Only these cards define the face, body, proportions and markings.</p>':'');
 $('pickPerson').onclick=()=>pickPerson();
 if(item)$('editPerson').onclick=$('labCardsEdit').onclick=()=>edit('people',item)
}
function sourceName(){return options.who==='keep'?'Original person':'Choose a character'}
function choosePerson(id,only=false){
 options.wardrobes[options.who]=options.outfit;
 options.who=id;options.outfit=only?'keep':options.wardrobes[id]||'keep';
 if(only){options.scene='keep';options.rotate=false}
 modalEl.close();paint()
}
function pickPerson(only=false){
 dialog('Choose a character','<div class="personChoices">'+[{id:'keep',name:'Original person',files:[]},...db.people].map(x=>
 '<button data-who="'+escAttr(x.id)+'">'+(x.files.length?'<img src="'+thumb(x.files[0])+'" alt="">':symbol('video'))+'<span>'+esc(x.name)+'<small>'+(x.files.length?x.files.length+' saved references':'Use the person from the source')+'</small></span>'+(options.who===x.id?symbol('check'):'')+'</button>').join('')+'</div><button id="pickerNew" class="secondary">'+symbol('plus')+'New character</button>');
 modalEl.querySelectorAll('[data-who]').forEach(b=>b.onclick=()=>choosePerson(b.dataset.who,only));
 $('pickerNew').onclick=()=>edit('people',undefined,only)
}
function select(g,id){
 options[g]=id;
 if(g==='outfit')options.wardrobes[options.who]=id;
 if(g==='scene'&&['keep','text'].includes(id))options.rotate=false;
 renderGallery(g);summary()
}
function renderGallery(g){
 const list=$(g+'Cards'),value=options[g],selected=db[g].find(x=>x.id===value);
 const custom=value==='text';
 if(g==='scene'){
   $('labRotate').disabled=!selected||db.scene.length<2;
   $('labRotate').checked=!$('labRotate').disabled&&options.rotate
 }
 $(g+'Describe').setAttribute('aria-pressed',custom);
 $(g+'Custom').hidden=!custom;
 $(g+'Custom').firstChild.value=options.texts[g]||'';
 list.innerHTML=[{id:'keep',name:'Keep original'},...db[g]].map(x=>'<button class="labCard" data-id="'+escAttr(x.id)+'" aria-pressed="'+(value===x.id)+'" title="'+escAttr(x.name)+'">'+
 (x.files?'<img src="'+thumb(x.files[0])+'" alt="">':'<i>'+symbol('undo-2')+'</i>')+'<span>'+esc(x.name)+'</span>'+tick()+'</button>').join('');
 list.querySelectorAll('button').forEach(b=>b.onclick=()=>select(g,b.dataset.id));
 if(!db[g].length){
   const add=document.createElement('button');add.className='labEmptyAdd';
   add.innerHTML='<svg class="studio-art" viewBox="0 0 60 48" aria-hidden="true"><use href="#art-'+g+'"/></svg><span>'+(g==='scene'?'Add background':'Add outfit')+'</span>';
   add.onclick=()=>edit(g);list.append(add)
 }
 const selectedEl=list.querySelector('[aria-pressed="true"]');
 if(selectedEl&&(selectedEl.offsetLeft<list.scrollLeft||selectedEl.offsetLeft+selectedEl.offsetWidth>list.scrollLeft+list.clientWidth))list.scrollLeft=selectedEl.offsetLeft-2;
 const cap=$(g+'Caption');
 cap.hidden=custom;
 cap.innerHTML=selected?'<span>'+(g==='scene'&&$('labRotate').checked?'Starts with '+esc(selected.name)+' · Changes each take':esc(selected.name)+' · '+selected.files.length+' reference'+(selected.files.length===1?'':'s'))+'</span><button>Manage '+(g==='scene'?'scene':'outfit')+'</button>':
 '<span>Keep the '+(g==='scene'?'background':'clothing')+' from each source.</span>';
 if(selected)cap.querySelector('button').onclick=()=>edit(g,selected);
 if(g==='outfit'){
   if(!selected&&!custom&&value!=='keep')cap.innerHTML='<span class="labMissing">Outfit unavailable. Select another outfit or Keep original.</span>';
   let hint=$('outfitHint');
   if(!hint){hint=document.createElement('p');hint.id='outfitHint';cap.after(hint)}
   hint.hidden=!selected;
   hint.textContent=selected?.text?.trim()?'Only this outfit supplies clothing, including in reflections.':
     'For similar looks, add the garment type, cut and hem under Manage outfit.'
 }
}

function dialog(title,html){
 modalEl.innerHTML='<div class="bar"><h2>'+esc(title)+'</h2><button aria-label="Close" id="labClose">'+symbol('x')+'</button></div><div class="labDialogBody">'+html+'<p id="labWarning" role="alert" hidden></p></div>';
 $('labClose').onclick=()=>modalEl.close();
 if(!modalEl.open)modalEl.showModal()
}
function alertLab(e){
 const message=e.name==='QuotaExceededError'?'Browser storage is full. Free space or try a smaller batch.':e.message||String(e);
 if(modalEl.open&&$('labWarning')){$('labWarning').textContent=message;$('labWarning').hidden=false}
 else notify(message)
}
function inspect(file,kind){
 return new Promise((ok,fail)=>{
   const tag=kind==='video'?'video':'img',el=document.createElement(tag);
   const url=URL.createObjectURL(file);
   const cleanup=()=>{clearTimeout(timer);URL.revokeObjectURL(url);el.removeAttribute('src');el.onerror=null};
   const error=()=>{cleanup();fail(Error('Cannot read '+file.name+'. Use a browser-compatible file.'))};
   const timer=setTimeout(error,15000);
   el.onerror=error;el.preload='metadata';
   el[tag==='img'?'onload':'onloadedmetadata']=()=>{
     const width=el.videoWidth||el.naturalWidth,height=el.videoHeight||el.naturalHeight;
     const seconds=el.duration;
     if(!width||!height||tag==='video'&&(!Number.isFinite(seconds)||seconds<=0))return error();
     cleanup();ok({file,kind,width,height,seconds})
   };
   el.src=url
 })
}
function edit(g,item,only=false){
 const profile=g==='people',what=names[g].toLowerCase();
 let selected=(item?.files||[]).map((f,i)=>({file:f,role:roleOf(item,i),enabled:!profile||!disabled(item,i)})),pending=0;
 dialog((item?'Edit ':'New ')+what,'<label>Name<input id="labName" maxlength="65" placeholder="'+(profile?'Character name':'Name this '+what)+'"></label>'+
 '<div><div class="labRow"><h2>Reference images</h2>'+smallButton('labNewRef','image-plus','Add images')+'</div><input type="file" id="labPicture" multiple hidden accept=".png,.jpg,.jpeg,.webp">'+
 '<div id="labEditRefs"></div><p>'+(profile?'Select what each card defines. Include both face and body coverage. Click an image to toggle it for generation.':'Add multiple angles of the same '+what+'.')+' Drop or paste images here.</p></div>'+
 '<label>'+(profile?'Character pre-prompt':'Details to preserve')+'<textarea id="labDetails" rows="5" placeholder="'+(profile?'Distinctive facial features, hair and proportions…':g==='outfit'?'Describe each garment, especially the cut, length and hem.':'Optional details about design or lighting…')+'"></textarea></label>'+
 '<div class="labRow">'+(item?'<button id="labDelete" class="danger">'+symbol('trash-2')+'Remove</button>':'<span></span>')+'<button class="primary" id="labSave">'+symbol('check')+'Save '+what+'</button></div>');
 $('labName').value=item?.name||'';
 $('labDetails').value=item?.text||'';
 $('labDetails').parentElement.insertAdjacentHTML('beforebegin','<div id="vGallery"></div>');
 const vision=StudioVision.gallery($('vGallery'),g,options.sceneMode,()=>selected,$('labDetails'));
 const field=$('labPicture'),save=$('labSave');
 function redraw(){
   if(save!==$('labSave'))return;
   const images=$('labEditRefs');
   images.innerHTML=selected.map(({file,enabled},i)=>'<div><button data-idx="'+i+'" title="'+escAttr(file.name)+'" aria-label="Reference '+(i+1)+'" aria-pressed="'+enabled+'"><img alt="" src="'+thumb(file)+'">'+(profile?tick():'')+'</button><button class="discard" data-del="'+i+'" aria-label="Remove reference '+(i+1)+'">'+symbol('x')+'</button></div>').join('')+
   '<button class="refPlus" aria-label="Add reference">'+symbol('plus')+'</button>';
   images.querySelector('.refPlus').onclick=()=>field.click();
   if(profile)images.querySelectorAll('div').forEach((box,i)=>{
     const use=document.createElement('select');
     use.setAttribute('aria-label','Role for reference '+(i+1));
     use.innerHTML='<option value="face">Face</option><option value="body">Body</option><option value="both">Both</option>';
     use.value=selected[i].role;use.onchange=()=>{selected[i].role=use.value};
     box.append(use)
   });
   images.querySelectorAll('[data-idx]').forEach(b=>b.onclick=()=>{
     const ref=selected[+b.dataset.idx];
     if(profile){ref.enabled=!ref.enabled;if(!ref.enabled)vision.remove(ref.file);redraw()}else windowPreview(ref.file)
   });
   images.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>{const [removed]=selected.splice(+b.dataset.del,1);vision.remove(removed.file);modalEl.querySelector('.labLargeRef')?.remove();if(!item?.files.includes(removed.file))revoke(removed.file);redraw()});
   vision.update();
 }
 function windowPreview(f){
   let image=modalEl.querySelector('.labLargeRef');
   if(image){image.remove();return}
   image=document.createElement('img');image.src=thumb(f);image.className='labLargeRef';image.onclick=()=>image.remove();$('labEditRefs').after(image)
 }
 async function add(images){
   pending++;save.disabled=true;
   try{
     for(const f of images){
       if(!/\.(jpg|jpeg|png|webp)$/i.test(f.name)||!f.size||f.size>20*1024**2)throw Error('Use JPG, PNG or WebP images up to 20 MB each.');
       if(selected.some(r=>r.file.name===f.name&&r.file.size===f.size))continue;
       await inspect(f,'image');
       if(!save.isConnected||!modalEl.open)break;
       selected.push({file:f,enabled:true,role:/body|proportion/i.test(f.name)?'body':/face|portrait/i.test(f.name)?'face':'both'});redraw()
       vision.auto(f);
     }
   }catch(e){alertLab(e)}finally{save.disabled=!!(--pending)}
 }
 modalEl.ondragover=e=>e.preventDefault();
 modalEl.ondrop=e=>{e.preventDefault();add(e.dataTransfer.files)};
 modalEl.onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();add(e.clipboardData.files)}};
 modalEl.onclose=()=>{
   vision.unwatch();
   modalEl.ondrop=modalEl.ondragover=modalEl.onpaste=modalEl.onclose=null;
   const keep=db[g].flatMap(x=>x.files);
   for(const f of selected)if(!keep.includes(f.file))revoke(f.file)
 };
 field.onchange=()=>{add([...field.files]);field.value=''};
 $('labNewRef').onclick=()=>field.click();
 redraw();
 async function saveItem(remove=false){
   if(!remove&&selected.some(r=>r.enabled&&StudioVision.result(r.file,g,options.sceneMode).busy))return alertLab(Error('Analysis is still running. Wait for the description or remove the image.'));
   const name=$('labName').value.trim();
   if(!remove&&(!name||!selected.some(r=>r.enabled)))return alertLab(Error('Enter a name and select at least one reference.'));
   if(!remove&&db[g].some(x=>x.id!==item?.id&&x.name.toLowerCase()===name.toLowerCase()))return alertLab(Error('Choose a distinct name for this entry.'));
   const entry={name,text:$('labDetails').value.trim(),files:selected.map(x=>x.file),id:item?.id||crypto.randomUUID()};
   if(profile){
     entry.roles=selected.map(x=>x.role);
     entry.excluded=selected.flatMap((x,i)=>x.enabled?[]:[i])
   }
   save.disabled=true;modalEl.inert=true;
   try{
     await store.write(g,entry,remove);
     if(g==='outfit')wardrobeEdited=true;
     for(const f of item?.files||[])if(remove||!entry.files.includes(f))revoke(f);
     if(profile){
       delete options.excluded[entry.id];
       choosePerson(remove?'keep':entry.id,only);
     }else{
       modalEl.close();select(g,remove?'keep':entry.id)
     }
   }catch(e){alertLab(e)}finally{modalEl.inert=false;save.disabled=false}
 }
 save.onclick=()=>saveItem();
 if(item)$('labDelete').onclick=()=>{if(confirm('Remove '+item.name+' from this local library? Your original files and drafts stay saved.'))saveItem(true)}
 if(!item)$('labName').focus()
}
let stopSource;
function drawSources(){
 stopSource?.();
 $('vSource')?.remove();
 showReuse();
 const media=files(),index=current(),focus=media[index],area=$('labSourceArea'),q=$('labQueue'),isVideo=options.kind==='video';
 const previous=area.querySelector('video');
 if(previous){
   previous.pause();
   if(previous.poster)URL.revokeObjectURL(previous.poster)
 }
 if(waitingFile()){
   area.replaceChildren();q.replaceChildren();
   window.StudioShare.showSource(null,linked);return
 }
 if(!focus){
   area.innerHTML='<button class="labDrop"><i>'+symbol(isVideo?'clapperboard':'images')+'</i><strong>Drop '+(isVideo?'videos':'photos')+' here or <b>browse</b></strong><small>'+(isVideo?'MP4 or MOV':'JPG, PNG or WebP')+' · One or multiple files</small></button>';
   area.firstChild.onclick=()=>$('labFiles').click();
   q.replaceChildren();window.StudioShare?.showSource(null);return
 }
 const preview=thumb(focus.file);
 area.innerHTML='<div class="sourcePreview">'+(isVideo?'<video controls muted playsinline preload="'+(focus.shared?'auto':'metadata')+'" src="'+preview+(focus.shared?'#t=0.01':'')+'"></video>':'<img alt="Source preview" src="'+preview+'">')+
 '</div><div class="sourceName"><span title="'+escAttr(focus.file.name)+'">'+esc(focus.file.name)+'</span><small>'+(isVideo?focus.seconds.toFixed(1)+'s · ':'')+focus.width+' × '+focus.height+'</small><button aria-label="Remove source">'+symbol('x')+'</button></div>';
 if(isVideo&&focus.shared){
   const video=area.querySelector('video');
   video.muted=true;video.playsInline=true;
   window.ClipAnalysis?.poster?.(focus.file)?.then(blob=>{
     if(blob&&video.isConnected)video.poster=URL.createObjectURL(blob)
   })
 }
 area.querySelector('button').onclick=()=>{revoke(focus.file);media.splice(index,1);active[options.kind]=Math.max(0,Math.min(index,media.length-1));drawSources();updateTake()};
 window.StudioShare?.showSource(focus);
 if(focus.shared&&$('vSource'))stopSource=StudioVision.source($('vSource'),focus,summary);
 if(!isVideo){
   area.insertAdjacentHTML('afterend','<div class="vRow" id="vSource"></div>');
   stopSource=StudioVision.source($('vSource'),focus,summary)
 }
 q.innerHTML='<div class="labRow"><button id="moreLab">'+symbol('plus')+'Add more</button><span>'+media.length+' selected</span><button id="clearLab">Clear all</button></div>'+
 (media.length>1?'<div class="labEntries">'+media.map((s,i)=>'<button data-index="'+i+'" title="'+escAttr(s.file.name)+'" aria-pressed="'+(i===index)+'">'+(i+1)+'</button>').join('')+'</div>':'');
 $('moreLab').onclick=()=>$('labFiles').click();
 $('clearLab').onclick=()=>{media.forEach(s=>revoke(s.file));media.length=0;active[options.kind]=0;drawSources();updateTake()};
 q.querySelectorAll('[data-index]').forEach(b=>b.onclick=()=>{active[options.kind]=+b.dataset.index;drawSources();updateTake()});
 const button=q.querySelector('[aria-pressed=true]');
 if(button)button.parentElement.scrollLeft=button.offsetLeft-4
}
async function ingest(input,analyzeNew=true,shared,signal){
 if(!input.length||loading||creating)return;
 const k=/\.(mp4|mov)$/i.test(input[0].name)?'video':'image';
 if(input.some(f=>!(k==='video'?/\.(mp4|mov)$/i:/\.(jpg|jpeg|png|webp)$/i).test(f.name)))return notify('Add video clips and photos in separate batches.');
 if(options.kind!==k){options.kind=k;paint()}
 loading=true;
 const dest=queue[k],errors=[];
 try{
   for(const [i,f] of input.entries()){
     $('labSummary').textContent='Reading file '+(i+1)+' of '+input.length+'…';
     if(dest.some(t=>t.file.name===f.name&&t.file.size===f.size&&t.file.lastModified===f.lastModified)){errors.push(f.name+' is already in this batch.');continue}
     try{
       const entry=await inspect(f,k);
       if(signal?.aborted)return;
       dest.push(entry);
       if(k==='video'&&linked){linked=null;active.video=dest.length-1}
       if(shared&&k==='video'){
         active.video=dest.length-1;
         // A staged link only supplies local video and timing data. Keep
         // the user's existing choices even when this is the first clip.
         entry.shared=shared.stageOnly===true?{...shared,visual:false}:shared;
         if(dest.length===1&&shared.stageOnly!==true){
           // A new share starts as a character-only draft. Preserve active
           // batches and never choose an arbitrary person in a multi-user library.
           if(!person()&&db.people.length===1)options.who=db.people[0].id;
           options.scene='keep';options.outfit='keep';options.rotate=false;
           options.motion='subtle';$('labCount').value='1';
           direction();renderPerson();renderGallery('outfit');
         }
         if(entry.shared.visual)StudioVision.analyze(f,'motion','normal','',true,()=>dest.includes(entry)).then(text=>{
           if(!dest.includes(entry))return;
           if(text&&!entry.touched)entry.notes=text;
           summary()
         })
       }
       if(k==='image'&&analyzeNew)StudioVision.analyze(f,'source','normal','',true,()=>dest.includes(entry)).then(text=>{
         if(!dest.includes(entry))return;
         if(text&&!entry.touched)entry.notes=text;
         summary()
       })
     }catch(e){errors.push(e.message)}
   }
 }finally{
   loading=false;drawSources();updateTake();
   if(errors.length)notify(errors[0]+(errors.length>1?' ('+errors.length+' skipped)':''))
 }
}
function group(g,i){
 const value=options[g];
 if(value==='text')return {mode:'text',text:options.texts[g],files:[],name:'Custom '+g};
 const index=db[g].findIndex(x=>x.id===value);
 if(g==='outfit'&&index<0&&value!=='keep')return {mode:'missing',files:[],name:'Outfit unavailable'};
 if(index<0)return {mode:'keep',files:[],name:'Original '+g};
 const x=db[g][(index+(g==='scene'&&options.rotate?i:0))%db[g].length];
 return {...x,mode:'image',count:x.files.length}
}
function updateTake(){renderGallery('scene');summary()}
function plan(i){
 const outfit=group('outfit',i),scene=group('scene',i),identity=activeRefs(),c=choice();
 scene.variation=options.sceneMode;
 const source=files()[Math.floor(i/repetitions())];
 const images=[...identity,...outfit.files,...scene.files];
 const limit=c?ReferenceLabels.promptLimit(c.spec,c.mode):2000;
 const compose=timing=>outfit.mode==='missing'?'':CharacterPrompt.compose({name:person()?.name,identity:person()?.text,faceCount:identity.length,roles:roles(),outfit,scene,
   motion:options.motion,camera:options.camera?'locked':'follow',variation:i+runOffset,notes:[source?.notes,timing,$('labNotes').value].filter(Boolean).join('\n'),
   sourceKind:options.kind,limit});
 const timing=source?.shared?.scan?.direction;
 let text=compose(timing);
 if(timing&&text.length>limit)text=compose('');
 return {outfit,scene,identity,images,text,source}
}
function summary(){
 prefsSave();
 const total=files().length*repetitions(),t=plan(current()*repetitions()),video=options.kind==='video';
 $('labSummary').innerHTML='<strong>'+ (waitingFile()?'Link received':total?total+' '+(video?'video':'photo')+(total===1?'':'s'):'Add a source '+(video?'video':'photo'))+'</strong><span>'+
 esc((person()?.name||sourceName())+'  ·  '+t.outfit.name+'  ·  '+t.scene.name)+'</span>';
 $('labBuild').innerHTML=(total>1?'Review '+total+' drafts':'Open in Playground')+symbol('arrow-right');
 $('labPrompt').disabled=t.outfit.mode==='missing';
 $('labBuild').disabled=!total||!choice()||loading||creating||t.outfit.mode==='missing';
}
function prepare(i){
 const info=plan(i);
 if(!info.source)throw Error('Choose a source file.');
 if((info.source.kind==='image'||info.source.shared)&&StudioVision.result(info.source.file,info.source.shared?'motion':'source').busy)throw Error('Analysis is still running. Wait for the description or remove the image.');
 if(info.outfit.mode==='missing')throw Error('Outfit unavailable. Select another outfit or Keep original.');
 if(!person()&&options.who!=='keep')throw Error('Choose a character or explicitly select Original person.');
 for(const item of [info.outfit,info.scene])if(item.mode==='text'&&!item.text.trim())throw Error('Add a description or choose a gallery option for '+item.name.toLowerCase()+'.');
 if(person()&&!info.identity.length)throw Error('Select an identity reference.');
 if(person()&&!roles().includes('both')&&(!roles().includes('face')||!roles().includes('body')))throw Error('Edit the character to include a face and a body reference, or a combined card.');
 const values=CharacterModels.prepare(choice(),{source:info.source,images:info.images,prompt:info.text,low:$('labLow')?.checked});
 const n=(i+1).toString().padStart(2,'0');
 const label=[n,(person()?.name||'Original').slice(0,24),info.outfit.name.slice(0,36),info.source.file.name].join(' · ');
 return {name:label.slice(0,100),outfitId:options.outfit,values}
}

function review(){
 if(group('outfit',0).mode==='missing')return notify('Outfit unavailable. Select another outfit or Keep original.');
 const rows=entries(),many=rows.length>1,start=current()*repetitions(),c=choice();
 const bulk=many&&['apipod','gengen'].includes(c?.provider.id);
 dialog(many?'Review your takes':'Prompt preview',
   (many?'<select aria-label="Preview draft" id="labWhich">'+rows.map((s,i)=>'<option value="'+i+'">'+(i+1)+' · '+esc(s.file.name)+' · '+esc(group('scene',i).name)+'</option>').join('')+'</select>':'')+
   '<div id="labBindings"></div><small>Model instructions stay in English. Your own notes are sent as written.</small><div id="labText"></div>'+
   '<div class="labRow"><small id="labLength"></small><button class="labLink" id="copyLab">'+symbol('copy')+'Copy JSON</button></div>'+
   (many?'<p>'+(bulk?'Check the combined cost before confirming, or open each draft separately.':'Review each draft in Playground with Next draft.')+'</p>':'')+
   '<div class="actions"><button id="singleLab" class="'+(bulk?'secondary':'primary')+'">'+(many?'Open '+rows.length+' drafts':'Open in Playground')+'</button>'+
   (bulk?'<button class="primary" id="priceLab">Review batch cost '+symbol('arrow-right')+'</button>':'')+'</div>');
 let chosen=start;
 function preview(i){
   chosen=i;
   const {identity,outfit,scene,text,source}=plan(i);
   const video=options.kind==='video';
   let n=0;
   const use=(k,role,f)=>'<span title="'+escAttr(f?.name||'Attach a source first')+'"><strong>'+k+'</strong>'+esc(role)+'</span>';
   const refs=(group,title)=>group.map(file=>use('@Image'+(++n),title,file)).join('');
   $('labBindings').innerHTML=use(video?'@Video1':'@Image'+(++n),'Source',source?.file)+identity.map((f,i)=>use('@Image'+(++n),({face:'Face',body:'Body',both:'Both'})[roles()[i]],f)).join('')+refs(outfit.files,outfit.name)+refs(scene.files,'Scene');
   $('labText').textContent=text;
   $('labLength').textContent=text.length.toLocaleString()+' characters · '+(c?.provider.name||'Local');
   $('labWarning').hidden=true;
   if(source)try{prepare(i)}catch(e){alertLab(e)}
 }
 if(many){$('labWhich').value=start;$('labWhich').onchange=e=>preview(+e.target.value)}
 preview(start);
 $('copyLab').onclick=async e=>{
   const btn=e.currentTarget;
   try{await navigator.clipboard.writeText(JSON.stringify({prompt:plan(chosen).text},null,2));btn.textContent='Copied'}catch{alertLab(Error('Select the prompt to copy it manually.'))}
 };
 $('singleLab').disabled=!files().length||!c;
 $('singleLab').onclick=()=>makeDrafts(false,true);
 if(bulk)$('priceLab').onclick=()=>makeDrafts(true,true)
}
async function makeDrafts(bulk,reviewed=false){
 if(creating||loading||busy)return;
 if(files().length*repetitions()>1&&!reviewed)return review();
 let records;
 try{
   const c=choice();
   if(!c||!files().length)throw Error('Choose a reference and a model first.');
   records=entries().map(({file},i)=>{
     try{return prepare(i)}catch(e){throw Error(file.name.slice(0,35)+' · '+e.message)}
   });
   creating=true;root.inert=true;
   modalEl.close();
   $('labProgress').textContent='Saving '+records.length+' local draft'+(records.length>1?'s':'')+'…';
   let completed=records.length;
   if(bulk){
     completed=await CharacterQueue.review(records,c,()=>draft.fromLab(records));
   }else{
     if(!await draft.fromLab(records))throw Error('Could not open these drafts.');
     wardrobeEdited=false;
     nextBtn();
     creating=false;showLab(false);
     notify(records.length===1?'Draft ready. Review the settings before generating.':records.length+' drafts saved. Use Next draft to move through them.');
   }
   if(completed){
     if(options.rotate&&group('scene',0).mode==='image')options.scene=group('scene',completed).id;
     runOffset=(runOffset+completed)%6;
     options.runOffset=runOffset;
     updateTake()
   }
 }catch(e){alertLab(e)}
 finally{creating=false;root.inert=false;$('labProgress').textContent='';summary()}
}
async function start(){
 if(opened)return;opened=true;
 try{
   store=await CharacterLibrary.open(draft.library);db=store.data;
   build();paint();nextBtn();
   window.StudioShare?.attach({
     busy:()=>!!(loading||creating||busy||modalEl.open),
     queued:()=>queue.video.length,
     contains:id=>!!id&&queue.video.some(s=>s.shared?.id===id),
     hasLink:ticket=>!!ticket&&linked?.ticket===ticket,
     link:info=>{
       linked=info;options.kind='video';showLab(true);paint();
       $('labSourceArea').scrollIntoView({block:'start'})
     },
     unlink:()=>{linked=null;paint()},
     active:()=>document.body.classList.contains('labActive'),
     async add(file,details,signal){
       if(signal?.aborted||loading||creating||busy||modalEl.open)return false;
       showLab(true);
       const existing=details.id?queue.video.findIndex(s=>s.shared?.id===details.id):-1;
       if(existing>=0){
         linked=null;
         active.video=existing;
         options.kind='video';paint()
       }else{
         await ingest([file],false,details,signal);
         if(!queue.video.some(s=>s.file===file))return false
       }
       // Wait for the import dialog to release focus. On small screens,
       // keep the preview and character/background choices above the dock.
       if(details.stageOnly===true){
         const area=$('labSourceArea'),video=area.querySelector('video');
         requestAnimationFrame(()=>{
           if(signal?.aborted||document.hidden||!document.body.classList.contains('labActive')||!video?.isConnected)return;
           if(window.matchMedia?.('(max-width: 945px)').matches)area.scrollIntoView({block:'start'});
           // Try once on a fresh import. Respect reduced motion and leave
           // the poster and native controls available if playback is blocked.
           if(existing<0&&video.muted&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
             video.play().catch(()=>{})
         })
       }
       return true
     },
     choose:()=>pickPerson(),
     outfit:()=>{$('outfitGroup').scrollIntoView({block:'center'});$('outfitCards').querySelector('[aria-pressed=true]')?.focus({preventScroll:true})},
     background:()=>{$('sceneGroup').scrollIntoView({block:'center'});$('sceneCards').querySelector('[aria-pressed=true]')?.focus({preventScroll:true})},
     keep:()=>{
       if(!person())return pickPerson(true);
       select('outfit','keep');select('scene','keep')
     },
     summary
   });
   if(new URLSearchParams(location.search).has('playground'))showLab(false)
 }catch(e){
   root.innerHTML='<div class="labLoading">Could not open the character library. '+esc(e.message)+'<button class="secondary">Retry</button></div>';
   root.querySelector('button').onclick=()=>location.reload()
 }
}
if(window.characterLabReady)start();else window.addEventListener('characterlabready',start,{once:true})
})();
