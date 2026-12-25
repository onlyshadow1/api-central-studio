'use strict';
// A shortcut supplies only the share sheet input. Never include the pairing
// URL, API keys or the shared post in query parameters or local storage.
(()=>{
 const matches=/^(?:(?:(?:www|m)\.)?instagram\.com|pin\.it|(?:(?:www|m|[a-z]{2})\.)?pinterest\.(?:com|com\.br|com\.mx|com\.au|co\.uk|ca|es|fr|de|at|it|pt|ch|jp|nz|se|dk|cl|ph|ru|co\.kr|ie|in|co\.nz))$/;
 function getLink(text){
   if(typeof text!=='string'||text.length>16384)return '';
   for(const match of text.matchAll(/https:\/\/[^\s<>"'\\\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\u2018-\u201f]+/gi)){
     try{
       const u=new URL(match[0].replace(/[\])},.!;:]+$/,''));
       if(!matches.test(u.hostname)||u.username||u.password||u.port||u.pathname.length>1024)continue;
       const valid=u.hostname==='pin.it'?/^\/[\w-]{1,80}\/?$/:u.hostname.endsWith('instagram.com')?
         /^\/(?:(?:[A-Za-z0-9_.]{1,30}\/)?(?:reel|reels|p|tv)|share(?:\/reel)?)\/[\w-]{1,80}\/?$/:/^\/pin\/(?:[^/]{1,600}--)?\d{1,32}(?:\/sent)?\/?$/;
       if(valid.test(u.pathname))return u.origin+u.pathname
     }catch{}
   }
   return ''
 }
 const marked=/^#share=([a-f0-9]{32})&url=/;
 function decodeShare(value){
   // A literal percent in a caption must not invalidate the adjacent URL.
   try{return decodeURIComponent(value)}
   catch{return value.replace(/(?:%[a-f\d]{2})+/gi,run=>{
     try{return decodeURIComponent(run)}catch{return run}
   })}
 }
 function readShare(hash){
   if(!hash.startsWith('#share='))return null;
   if(hash.length>=16384)return {url:'',issue:'unsupported'};
   const prefix=hash.match(marked);
   const raw=hash.slice(prefix?prefix[0].length:7);
   let text=decodeShare(raw.replace(/\+/g,' ')).trim();
   if(!text)return {url:'',issue:'empty'};
   let url=getLink(text);
   if(!url&&prefix){
     // Shortcuts may encode a URL which was already partially or fully escaped.
     if(/%(?:3a|2f)/i.test(text))text=decodeShare(text);
     text=text.replace(/\\\//g,'/');
     // Accept a displayed domain only at a token boundary. Do not take the
     // host out of a different URL, a login or an unsupported scheme.
     text=text.replace(/(^|[\s(<"'“‘])((?:[a-z]{2,3}\.)?(?:instagram\.com|pinterest\.[a-z.]+)|pin\.it)(?=\/)/gi,'$1https://$2');
     url=getLink(text)
   }
   if(url)return {url};
   const issue=/(?:[a-z]+:\/|instagram\.com\/|pinterest\.[a-z.]+\/|pin\.it\/)/i.test(text)?'unsupported':'noLink';
   return {url:'',issue}
 }
 function sharedInput(hash){return readShare(hash)?.url??null}
 function shortcutInput(hash,code){
   const input=readShare(hash);
   if(!input)return null;
   return {...input,trusted:/^[a-f0-9]{32}$/.test(code)&&hash.startsWith('#share='+code+'&url=')}
 }
 function shortcutPrompt(prefix,locale='en'){
   const prompts={
     en:'Create Send to Studio with a purple camera icon. Receive URLs and Text from the Share Sheet. If there is no input, Stop and Respond. Use only two actions. In Text, enter "{prefix}" without quotes, then insert the blue Shortcut Input magic variable immediately after the final equals sign. Set the variable type to URL. Open URLs using the Text result. No clipboard, prompts, or URL Encode.',
     'pt-BR':'Crie Enviar para o Studio com um ícone roxo de câmera. Receba URLs e Texto do menu de compartilhamento. Sem entrada, pare e responda. Use só duas ações. Em Texto, escreva "{prefix}" sem as aspas e inclua a variável azul Entrada do Atalho logo após o último sinal de igual. Defina o tipo da variável como URL. Use Abrir URLs com o resultado de Texto. Não use a área de transferência, perguntas ou Codificar URL.',
     es:'Crea Enviar a Studio con un icono de cámara morado. Recibe URL y Texto desde Compartir. Sin entrada, detente y responde. Usa solo dos acciones. En Texto, escribe "{prefix}" sin comillas e inserta la variable azul Entrada del atajo justo después del último signo igual. Selecciona URL como tipo de la variable. Usa Abrir URLs con el resultado de Texto. No uses el portapapeles, preguntas ni Codificar URL.'
   };
   return (prompts[locale]||prompts.en).replace('{prefix}',()=>prefix)
 }
 const messages={
   link:'Paste an Instagram Reel or Pinterest Pin link.',
   empty:'The shortcut opened Studio without sending anything. In Text, add the blue Shortcut Input variable after &url= and set its type to URL.',
   restricted:'Instagram requires a login for this Reel. Choose a saved video to continue.',
   file:'Studio couldn’t open that file. Choose a playable MP4 or MOV.',
   noLink:'The shortcut sent text without a video link. Set the Shortcut Input variable to URL.',
   unsupported:'Studio received a link it couldn’t use. Share a direct Instagram Reel or Pinterest Pin.',
   unavailable:'No public MP4 was available. For private posts or streams, choose a video you have saved.',
   size:'The linked video exceeds 100 MB. Choose a smaller file.',
   timeout:'The link timed out. Try the video file instead.',
   busy:'Two clips are already importing. Try again in a moment.',
   expired:'This clip has expired. Share the original link again.',
   storage:'Studio could not save this clip. Check available space on the PC.',
   offline:'Could not reach Studio. Check the PC and your connection.',
   pair:'Pair this browser again from the iPhone menu on the PC.',
   decode:'This browser could not play the video. Try an MP4 with H.264 video.',
   active:'Finish the current operation, then import this clip.'
 };
 const repair={
   en:'Edit Send to Studio. Keep my name, icon and private Studio address. Accept URLs and Text from the Share Sheet. If there is no input, Stop and Respond. Remove Get URLs from Input, Get Item from List and URL Encode. Keep only Text and Open URLs. In Text keep the existing address through &url=, delete everything after it and insert a fresh blue Shortcut Input magic variable immediately after the equals sign. Set its type to URL. Open URLs must open the Text result.',
   'pt-BR':'Edite Enviar para o Studio. Mantenha o nome, o ícone e o endereço privado. Receba URLs e Texto no compartilhamento. Sem entrada, pare e responda. Deixe apenas Texto e Abrir URLs. Em Texto, mantenha o endereço até &url= e apague o restante. Logo após o sinal de igual insira uma nova variável azul Entrada do Atalho. Escolha URL como tipo. Abra o resultado de Texto com Abrir URLs.',
   es:'Edita Enviar a Studio. Conserva el nombre, el icono y la dirección privada. Recibe URL y Texto en Compartir. Si no hay entrada, detente y responde. Conserva solo Texto y Abrir URLs. En Texto conserva la dirección hasta &url= y borra el resto. Justo después del signo igual inserta una nueva variable azul Entrada del atajo. Elige URL como tipo. Abre el resultado de Texto con Abrir URLs.'
 };
 if(typeof module!=='undefined'&&module.exports)module.exports={getLink,sharedInput,shortcutInput,shortcutPrompt,messages};
 if(typeof document==='undefined')return;
 const by=id=>document.getElementById(id);
 const phone=location.protocol==='https:';
 // A shortcut marker never authenticates a request. Already paired Safari
 // and Home Screen sessions can recognize each other's saved prefixes.
 function browserMarker(){
   if(!phone)return '';
   try{
     const key='studio-share-marker-v1';
     let value=localStorage.getItem(key);
     if(!/^[a-f0-9]{32}$/.test(value)){
       value=crypto.randomUUID().replaceAll('-','');
       localStorage.setItem(key,value)
     }
     return value
   }catch{return ''}
 }
 const marker=browserMarker();
 const prefix=phone?location.origin+'/#share='+(marker?marker+'&url=':''):'';
 const stage=ClipStage.create({post,getLink,storage:()=>localStorage});
 async function recognize(match){
   if(!marker)return false;
   try{
     const r=await fetch('/phone-shortcut',{method:'POST',redirect:'error',cache:'no-store',keepalive:true,
       headers:{'X-Studio':'1','Content-Type':'application/json'},body:JSON.stringify({local:marker,match}),
       signal:AbortSignal.timeout(7000)});
     return r.ok&&(await r.json()).recognized===true
   }catch{return false}
 }
 const links=new Map();
 function prepare(url){
   if(!url)return;
   const item={url,start:stage.begin(url)};
   if(dialog.open&&!request)return runInDialog(item);
   pending=item;route()
 }
 const dialog=document.createElement('dialog');
 dialog.id='shareDialog';dialog.setAttribute('aria-labelledby','clipTitle');
 const consume=()=>{
   const incoming=location.hash.match(marked)?.[1];
   const url=location.hash==='#iphone-shortcut'?{phoneGuide:true}:location.hash==='#import'?{recent:phone}:shortcutInput(location.hash,marker);
   if(url!==null)history.replaceState(null,'',location.pathname);
   if(url?.trusted&&url.url)url.start=stage.begin(url.url);
   else if(phone&&incoming&&url?.url){
     url.start=recognize(incoming).then(ok=>ok?stage.begin(url.url):{error:fail('unrecognized')})
   }
   return url
 };
 let pending=consume(),lab,request=null,readCount=0,activeTicket='',arrival=0;
 if(phone&&(!pending?.start||pending.trusted))void recognize();
 function receive(){
   const item=consume();
   if(item!==null){arrival++;pending=item;if(lab)route()}
 }
 window.addEventListener('hashchange',receive);
 const h=(name,text)=>{const el=document.createElement(name);el.textContent=text;return el};
 function quickMode(id,label){
   // Route edits through the normal controls so there is only one prompt state.
   const buttons=by(id),block=h('div','');
   const title=h('strong',label);title.id='clipLabel-'+id;
   const group=h('div','');group.className='labSegment';group.id='clip-'+id;
   group.setAttribute('role','group');group.setAttribute('aria-labelledby',title.id);
   for(const choice of buttons.querySelectorAll('button[data-key]')){
     const b=h('button',choice.textContent);b.type='button';b.dataset.key=choice.dataset.key;
     b.setAttribute('aria-pressed',choice.getAttribute('aria-pressed')||'false');
     b.onclick=()=>choice.click();group.append(b)
   }
   block.className='clipMode';block.append(title,group);return block
 }
 function showLink(info){
   const box=h('div','');box.className='clipLinked';
   const head=h('div','');head.className='clipLine';
   const service=new URL(info.url).hostname.endsWith('instagram.com')?'Instagram':'Pinterest';
   const close=h('button','');close.setAttribute('aria-label','Remove source');close.innerHTML=icon('x');
   close.onclick=()=>{stage.seen(info.ticket);lab.unlink()};
   head.append(h('strong',service),h('span','Link received'),close);
   const field=h('input','');field.className='clipAddress';field.value=info.url;field.readOnly=true;
   field.setAttribute('aria-label','Instagram or Pinterest link');field.onfocus=()=>field.select();
   const msg=h('p',info.error==='restricted'?messages.restricted:messages.unavailable);
   const openPost=h('a','Open original');openPost.href=info.url;openPost.target='_blank';openPost.rel='noreferrer noopener';
   const choose=h('button',phone?'Choose video from Photos':'Choose video file');choose.className='primary';
   const file=document.createElement('input');file.type='file';file.accept='.mp4,.mov,video/mp4,video/quicktime';file.hidden=true;
   file.onchange=()=>{const picked=file.files[0];file.value='';if(picked)open({url:info.url,upload:picked})};
   choose.onclick=()=>file.click();
   box.append(head,field,msg,choose,file,h('small','MP4 or MOV up to 100 MB. Saved on your PC for 24 hours.'),openPost);
   by('labSourceArea').append(box)
 }
 function showSource(source,linked=null){
   const video=by('labKinds')?.querySelector('[data-key="video"]')?.getAttribute('aria-pressed')==='true';
   if(!by('clipLinks'))return;
   by('clipLinks').hidden=!video;
   const card=by('clipAnalysis');
   card.hidden=!source?.shared&&!linked;card.replaceChildren();
   if(card.hidden)return;
   const {scan,source:from,stageOnly,id}=source?.shared||{};
   const label=from==='instagram'?'Instagram':from==='pinterest'?'Pinterest':'Video file';
   const line=h('div','');line.className='clipLine';
   line.append(h('strong',label),h('span',scan?.sampleCount?'Motion checked locally':'Video ready'));
   if(linked)showLink(linked);
   else card.append(line);
   const actions=h('div','');actions.className='clipChoices';
   for(const [name,act] of [['Character',lab.choose],['Character only',lab.keep],['Change outfit',lab.outfit],['Change background',lab.background]]){
     const b=h('button',name);b.type='button';b.onclick=act;actions.append(b)
   }
   card.append(actions,quickMode('vModes','Scene mode'),quickMode('labMotion','Motion'));
   card.append(h('small','Character only keeps the original outfit and setting. Review the draft before generating.'));
   if(stageOnly){
     const address=links.get(id);
     if(address){
       const field=document.createElement('input');field.className='clipAddress';
       field.readOnly=true;field.value=address;field.setAttribute('aria-label','Instagram or Pinterest link');
       field.onfocus=()=>field.select();card.append(field)
     }
   }
   if(linked)return;
   if(scan.peaks.length&&scan.direction){
     const beats=h('div','');beats.className='clipBeats';beats.append(h('span','Timing cues'));
     for(const seconds of scan.peaks){
       const button=h('button',seconds.toFixed(1)+'s');
       button.onclick=()=>{const video=by('labSourceArea').querySelector('video');if(video){video.pause();video.currentTime=seconds}};
       beats.append(button)
     }
     card.append(beats)
   }
   const more=document.createElement('details');more.className='clipVision';
   more.open=!!(source.shared.visual||source.notes||StudioVision.result(source.file,'motion').attempted);
   more.append(h('summary','Motion notes · Reference AI'),h('small','Sends six reduced frames as one image to your vision provider. Charges may apply.'));
   const editor=h('div','');editor.className='vRow';editor.id='vSource';
   more.append(editor);card.append(more)
 }
 function drawList(clips){
   const host=by('clipRecent');host.replaceChildren();
   if(!clips.length){host.append(h('p','No shared clips yet.'));return}
   for(const clip of clips){
     const btn=h('button','');btn.type='button';btn.className='clipItem';
     const label=clip.source==='instagram'?'Instagram':clip.source==='pinterest'?'Pinterest':'Video file';
     btn.append(h('strong',label),h('span',new Date(clip.createdAt).toLocaleString(CharacterI18n.locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})+' · '+(clip.size/1048576).toFixed(1)+' MB'));
     btn.insertAdjacentHTML('beforeend',icon('arrow-right'));
     btn.onclick=()=>accept({action:'open',id:clip.id});host.append(btn)
   }
 }
 function fail(code){return Object.assign(Error(),{code})}
 async function post(body,signal){
   const res=await fetch('/share-video',{method:'POST',headers:{'X-Studio':'1','Content-Type':'application/json'},body:JSON.stringify(body),signal,redirect:'error',keepalive:body.action==='stage'});
   if(res.status===401||res.status===403)throw fail('pair');
   if(!res.ok)throw fail((await res.json().catch(()=>null))?.error||'offline');
   return res
 }
 async function refresh(){
   const n=++readCount;
   try{
     const {clips}=await (await post({action:'list'},AbortSignal.timeout(9000))).json();
     if(n!==readCount||!dialog.open)return;
     drawList(clips)
   }catch(e){if(n===readCount&&dialog.open)by('clipRecent').textContent=e.code==='pair'?messages.pair:messages.offline}
 }
 function status(message='',error=false){
   const area=by('clipStatus');area.hidden=!message;area.classList.toggle('isError',error);area.textContent=message;
   if(message)area.scrollIntoView({block:'nearest'})
 }
 function waiting(on){
   if(on)by('clipRepair').hidden=true;
   by('clipForm').inert=on;by('clipRecent').inert=on;
   by('clipStatus').setAttribute('aria-busy',String(on));by('pickClip').disabled=on
 }
 function fileOption(enabled){
   const button=by('pickClip');
   by('clipFallback').classList.toggle('clipSave',enabled);
   button.className=enabled?'primary':'labLink';
   button.textContent=enabled&&phone?'Choose video from Photos':'Choose video file';
   by('clipFileHint').textContent=enabled?'MP4 or MOV up to 100 MB. Saved on your PC for 24 hours.':'Public MP4 links up to 100 MB'
 }
 async function saveVideo(file,signal){
   if(!file.size||file.size>100*1024**2)throw fail(file.size?'size':'file');
   status('Saving video to your PC…');
   const res=await fetch('/share-file',{method:'POST',headers:{'X-Studio':'1','Content-Type':/\.mov$/i.test(file.name)?'video/quicktime':'video/mp4'},
     body:file,signal,redirect:'error'});
   if(res.status===401||res.status===403)throw fail('pair');
   const result=await res.json();
   if(!res.ok)throw fail(result.error==='unavailable'?'file':result.error);
   const job=result.job;
   if(job?.source!=='file'||job.state!=='ready'||!/^[-a-f0-9]{36}$/.test(job.ticket)||!/^[a-f0-9]{64}$/.test(job.id))throw fail('storage');
   return job
 }
 async function accept(which,file,start,localFallback=false){
   if(request)return;
   if(lab.busy())return status(messages.active,true);
   const ctrl=request=new AbortController();
   let received;
   waiting(true);
   const deadline=setTimeout(()=>ctrl.abort(),90000);
   try{
     const stageOnly=!!start||which?.action==='open'||localFallback;
     const details={source:'file',id:crypto.randomUUID(),stageOnly,visual:!stageOnly&&by('clipAuto').checked};
     if(start){
       status('Preparing your video reference…');
       const job=await stage.ready(start,ctrl.signal,item=>{
         if(request===ctrl){activeTicket=item.ticket;received=item}
       });
       if(request!==ctrl||!dialog.open||ctrl.signal.aborted)throw fail('timeout');
       links.set(job.id,job.url);
       if(links.size>16)links.delete(links.keys().next().value);
       which={action:'open',id:job.id}
     }
     if(!file){
       status(which.action==='open'?'Opening video…':'Looking for the public video…');
       const res=await post(which,ctrl.signal);
       const id=res.headers.get('x-clip-id'),site=res.headers.get('x-clip-source');
       if(!/^[a-f0-9]{64}$/.test(id)||!['instagram','pinterest','file'].includes(site)||res.headers.get('content-type')?.split(';')[0]!=='video/mp4')throw fail('unavailable');
       const blob=await res.blob();
       if(!blob.size||blob.size>100*1024**2)throw fail('size');
       details.id=id;details.source=site;
       file=new File([blob],site+'-'+id.slice(0,8)+'.mp4',{type:'video/mp4'})
     }
     if(!/\.(mp4|mov)$/i.test(file.name))throw fail('decode');
     if(ctrl.signal.aborted)throw fail('timeout');
     status('Checking motion on this device…');
     details.scan=await ClipAnalysis.scan(file,{signal:ctrl.signal});
     if(ctrl.signal.aborted||!dialog.open||request!==ctrl)throw fail('timeout');
     if(localFallback){
       const job=await saveVideo(file,ctrl.signal);
       if(ctrl.signal.aborted||!dialog.open||request!==ctrl)throw fail('timeout');
       details.id=job.id;activeTicket=job.ticket
     }
     if(lab.busy())throw fail('active');
     if(!await lab.add(file,details,ctrl.signal))throw fail('decode');
     if(request!==ctrl)return;
     stage.seen(activeTicket);dialog.close();by('labSourceArea').scrollIntoView({block:'nearest'});
   }catch(e){
     if(request===ctrl&&dialog.open){
       const code=ctrl.signal.aborted?'timeout':e?.code;
       if(received?.url&&(code==='restricted'||code==='unavailable')&&!lab.busy()){
         // The link was received. Keep the editing controls accessible, but
         // never substitute an earlier clip, a still frame or a login page.
         activeTicket='';
         lab.link({ticket:received.ticket,url:received.url,error:code});
         dialog.close();
         return
       }
       if(code==='restricted'||code==='unavailable'){
         by('clipAuto').closest('label').hidden=true;
         fileOption(true)
       }
       if(code==='unrecognized')status('New shortcut. Check the link and tap Import.',true);
       else status(Object.hasOwn(messages,code)?messages[code]:messages.offline,true);
       if(!start)by('clipUrl').focus({preventScroll:true})
     }
   }finally{
     clearTimeout(deadline);
     if(request===ctrl){request=null;waiting(false);if(dialog.open&&pending?.start)queueMicrotask(route)}
   }
 }
 function runInDialog({url,start}){
   fileOption(true);
   by('clipGuide').open=false;by('clipUrl').value=url;
   by('clipBatch').hidden=!lab.queued();
   by('clipAuto').closest('label').hidden=true;
   by('clipUrl').blur();
   accept(null,null,start)
 }
 function showIssue(issue){
   fileOption(true);
   by('clipRepair').hidden=!phone;
   by('clipAuto').closest('label').hidden=true;
   status(messages[issue],true)
 }
 function open({phoneGuide=false,url=null,start=null,issue,upload}={}){
   if(dialog.open||request)return;
   activeTicket='';
   by('clipRepair').hidden=true;
   by('clipFixText').hidden=true;
   by('clipAuto').closest('label').hidden=!!(start||upload);
   fileOption(!!(start||upload));
   by('clipUrl').value=url||'';by('clipGuide').open=phoneGuide;
   by('clipBatch').hidden=!lab.queued();
   by('clipRecent').replaceChildren();
   status();waiting(false);
   dialog.showModal();refresh();
   if(upload)accept(null,upload,null,true);
   else if(phoneGuide)by('clipGuide').scrollIntoView({block:'start'});
   else if(url===null)by('clipUrl').focus();
   else if(issue)showIssue(issue);
   else if(start)runInDialog({url,start});
   else if(!url)status(messages.link,true);
   else by('clipSubmit').focus()
 }
 let resume;
 function route(){
   clearTimeout(resume);
   if(pending===null||!lab||request)return;
   if(lab.busy()){resume=setTimeout(route,500);return}
   if(dialog.open){
     if(pending.start){const item=pending;pending=null;runInDialog(item)}
     else if(pending.issue){const item=pending;pending=null;showIssue(item.issue)}
     return
   }
   if(document.querySelector('dialog[open]'))return;
   const action=pending;pending=null;
   if(action.recent){
     const count=++arrival;
     stage.recent(true).catch(()=>null).then(job=>{
       if(count!==arrival||pending||request||dialog.open)return;
       pending=job?{url:job.url,start:{job}}:{};route()
     });
     return
   }
   open(action)
 }
 // A launch from Shortcuts usually opens Safari. The Home Screen app and
 // desktop have separate storage, so ask the paired PC for the latest handoff.
 async function pickUp(){
   if(!lab||pending||request||dialog.open||document.hidden||!lab.active())return;
   const current=arrival;
   try{
     const job=await stage.recent();
     if(!job||current!==arrival||pending||request||dialog.open||document.hidden||!lab.active())return;
     if(lab.hasLink(job.ticket))return;
     if(lab.contains(job.id)){stage.seen(job.ticket);return}
     pending={url:job.url,start:{job}};route()
   }catch{}
 }
 function wire(){
   dialog.innerHTML='<div class="bar"><h2 id="clipTitle">Import video</h2><button id="clipClose" aria-label="Close" autofocus>'+icon('x')+'</button></div>'+
   '<div class="clipBody"><form id="clipForm"><label for="clipUrl">Instagram or Pinterest link</label>'+
   '<div class="clipInput"><input id="clipUrl" type="text" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="Paste a Reel or Pin link"><button id="clipSubmit" class="primary">Import</button></div></form>'+
   '<p id="clipBatch" hidden>This adds a video to the current batch and keeps its selections.</p>'+
   '<p id="clipStatus" role="status" hidden></p>'+
   '<div id="clipRepair" hidden><button type="button" class="secondary" id="copyClipFix">Copy shortcut fix</button>'+
   '<small>In Shortcuts, edit Send to Studio and paste this into “Describe a change”. Your Studio address stays the same.</small>'+
   '<textarea id="clipFixText" rows="5" readonly hidden aria-label="Shortcut prompt"></textarea></div>'+
   '<div class="clipFallback" id="clipFallback"><span id="clipFileHint">Public MP4 links up to 100 MB</span><button type="button" class="labLink" id="pickClip">Choose video file</button><input type="file" id="clipFile" accept=".mp4,.mov,video/mp4,video/quicktime" hidden></div>'+
   '<label class="clipAuto"><input id="clipAuto" type="checkbox"><span>Analyze manual imports with Reference AI<small>Requires automatic Reference AI. Sends six frames per import. Charges may apply.</small></span></label>'+
   '<div class="clipTray"><h3>Recent shares</h3><div id="clipRecent"></div><small>Up to 5 shared videos stay on your PC for 24 hours. Open them here on either device.</small></div>'+
   '<details id="clipGuide"><summary>'+icon('smartphone')+'<span>Add to iPhone Share Sheet</span>'+icon('chevron-down')+'</summary>'+
   '<div class="clipSetup">'+(phone?
    '<p>Use the paired browser as your default browser. Keep Tailscale connected.</p>'+
    '<button type="button" class="primary" id="copyClipPrompt">Copy shortcut prompt</button>'+
    '<small>Paste into “Describe a shortcut” on this iPhone. The prompt includes your private shortcut prefix.</small>'+
    '<textarea id="clipPrompt" rows="5" readonly hidden aria-label="Shortcut prompt"></textarea>'+
    '<div class="clipInput"><input readonly id="clipPrefix" aria-label="Shortcut prefix"><button class="secondary" id="copyClipPrefix">Copy prefix</button></div>':
    '<p>On this PC, open iPhone, enable private access and scan the pairing code. On your phone, open this guide to copy your private shortcut prefix.</p><button class="secondary" id="clipPair">Pair iPhone</button>')+
    '<ol><li>Create a shortcut named Send to Studio. Choose a purple icon. In Details, enable Show in Share Sheet and accept URLs and Text.</li>'+
    '<li>For “If there’s no input”, choose Stop and Respond. Set the message to “No link received”.</li>'+
    '<li>Add Text. Paste the prefix and insert the blue Shortcut Input variable directly after &amp;url= without spaces. Tap the variable and set its type to URL.</li>'+
    '<li>Add Open URLs with the Text result. Save the shortcut.</li></ol>'+
    (phone?'<a class="clipShortcut" href="shortcuts://create-shortcut">Create shortcut on iPhone ↗</a>':'')+
    '<p>Share a Reel or Pin and choose Send to Studio. If hidden, open View More and edit the actions to make it a favorite.</p></div></details></div>';
   document.body.append(dialog);
   const preference='studio-share-vision-v1';
   try{by('clipAuto').checked=localStorage.getItem(preference)==='yes'}catch{}
   by('clipAuto').onchange=e=>{
     try{localStorage.setItem(preference,e.target.checked?'yes':'no')}catch{}
   };
   by('clipClose').onclick=()=>dialog.close();
   dialog.addEventListener('close',()=>{
     readCount++;stage.seen(activeTicket);activeTicket='';request?.abort();request=null;by('clipUrl').value='';by('clipFile').value='';route()
   });
   by('clipForm').onsubmit=e=>{
     e.preventDefault();const url=getLink(by('clipUrl').value);
     if(!url)return status(messages.link,true);
     by('clipUrl').value=url;
     if(by('clipAuto').checked&&!by('clipAuto').closest('label').hidden)accept({action:'import',url});
     else prepare(url)
   };
   by('pickClip').onclick=()=>by('clipFile').click();
   by('clipFile').onchange=e=>{const f=e.target.files[0];if(f)accept(null,f,null,by('clipAuto').closest('label').hidden);e.target.value=''};
   if(phone){
     by('clipPrefix').value=prefix;
     const copyPrompt=(id,fieldId,label,getText)=>by(id).onclick=async()=>{
       const field=by(fieldId),button=by(id);
       field.value=getText();
       try{
         await navigator.clipboard.writeText(field.value);
         field.hidden=true;button.textContent='Copied';
         setTimeout(()=>{button.textContent=label},2500)
       }catch{field.hidden=false;field.focus();field.select()}
     };
     copyPrompt('copyClipPrompt','clipPrompt','Copy shortcut prompt',()=>shortcutPrompt(prefix,CharacterI18n.locale));
     copyPrompt('copyClipFix','clipFixText','Copy shortcut fix',()=>repair[CharacterI18n.locale]||repair.en);
     by('copyClipPrefix').onclick=async()=>{
       try{await navigator.clipboard.writeText(prefix);by('copyClipPrefix').textContent='Copied'}
       catch{by('clipPrefix').focus();by('clipPrefix').select()}
     }
   }else by('clipPair').onclick=()=>{dialog.close();by('phoneControl')?.click()};
 }
 function attach(hooks){
   lab=hooks;wire();
   by('labSourceArea').insertAdjacentHTML('afterend','<div id="clipAnalysis" hidden></div><div id="clipLinks" hidden><button id="clipImport">'+icon('link-2')+'<span>Import link</span></button><button id="clipSetup">'+icon('smartphone')+'<span>iPhone shortcut</span></button></div>');
   by('clipLinks').hidden=by('labKinds').querySelector('[data-key="video"]')?.getAttribute('aria-pressed')!=='true';
   by('clipImport').onclick=()=>open();
   by('clipSetup').onclick=()=>open({phoneGuide:true});
   window.addEventListener('pageshow',()=>{receive();void pickUp()});
   window.addEventListener('focus',()=>{if(!document.hidden)void pickUp()});
   document.addEventListener('visibilitychange',()=>{if(!document.hidden){receive();void pickUp()}});
   by('labTab').addEventListener('click',()=>void pickUp());
   document.addEventListener('close',()=>queueMicrotask(route),true);
   receive();
   if(pending!==null)route();else void pickUp()
 }
 window.StudioShare={attach,showSource};
})();
