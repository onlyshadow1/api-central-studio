'use strict';
const $=id=>document.getElementById(id), all=q=>[...document.querySelectorAll(q)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const icon=n=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICONS[n]+'</svg>';
all('[data-i]').forEach(i=>i.innerHTML=icon(i.dataset.i));
let model,mode,refs=[],price,revision=0,busy=false,connected=false,saved=false,wallet,focusJob=null,scene=0,toastTimer,activeRole;
const historyItems=JSON.parse(localStorage.getItem('jobs')||'[]'),presets=JSON.parse(localStorage.getItem('presets')||'[]');
// One stable file order per draft. refs is just the current model's visible subset.
let preferred={},draftRefs=[];
function notify(s){clearTimeout(toastTimer);$('toast').textContent=s;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,5200)}
let reconnectTimer=null,checkingServer=false;
function serverOffline(){
 $('serverIssue').hidden=false;
 if(reconnectTimer===null&&!checkingServer)reconnectTimer=setTimeout(checkServer,5000)
}
async function checkServer(){
 if(checkingServer)return;
 clearTimeout(reconnectTimer);reconnectTimer=null;
 if(busy||!provider){serverOffline();return}
 checkingServer=true;$('retryServer').disabled=true;
 const version=accountRevision;
 try{
   // Only retry a read. A lost response may already have created a paid job.
   const info=await post('info');
   if(version!==accountRevision)return;
   $('serverIssue').hidden=true;
   saved=info.saved;connected=info.connected;
   if(connected){$('keyLabel').textContent='API key';await refresh();if(version===accountRevision&&!wallet)estimate()}
   else walletUI(null);
 }catch{/* Keep the current editor intact while the local launcher starts. */}
 finally{
   checkingServer=false;$('retryServer').disabled=false;
   if(!$('serverIssue').hidden)serverOffline()
 }
}
$('retryServer').onclick=checkServer;
// A Wi-Fi change can interrupt provider reads while the local server stays up.
// Coalesce notifications and wait for the editor to be idle. Never replay work.
let networkTimer=null;
function networkReturned(){
 clearTimeout(networkTimer);
 networkTimer=setTimeout(function recheck(){
   networkTimer=null;
   if(!provider||document.hidden||navigator.onLine===false)return;
   if(busy||checkingServer){networkTimer=setTimeout(recheck,5000);return}
   if(connected||saved||!$('serverIssue').hidden)void checkServer();
   else if(!price||price.offline)void estimate()
 },1500)
}
async function post(path,data={},mime,host=data.provider||provider.id,files){
 let body=mime?data:JSON.stringify(data);
 const headers={'X-Studio':'1','X-Provider':host};
 if(files){
   const form=new FormData();
   form.append('input',body);
   files.forEach((file,i)=>{if(file)form.append('image'+i,file,'reference')});
   body=form;
 }else headers['Content-Type']=mime||'application/json';
 let res,json;
 try{
   res=await fetch('/'+path,{method:'POST',headers,body});
   json=await res.json()
 }catch(err){
   if(err.name==='SyntaxError')throw Error('The local server returned an invalid response. Check the API Central address.');
   serverOffline();
   throw Object.assign(Error(path==='generate'?'Connection lost during submission. Check your provider history before retrying.':'Cannot reach the local API Central server. Keep this tab open and start API Central from the desktop shortcut.'),{localOffline:true})
 }
 if(!res.ok)throw Error(json.error||'Local request failed.');return json
}
function modal(title,body){$('title').textContent=title;$('dialogBody').innerHTML=body+'<p id="warning" role="alert" hidden></p>';if(!$('dialog').open)$('dialog').showModal()}
function warn(s){$('warning').hidden=false;$('warning').textContent=s}
const close=()=>$('dialog').close();$('close').onclick=close;$('dialog').onclose=()=>$('dialogBody').replaceChildren();
const usd=n=>'$'+n.toFixed(n<.01?4:2),num=n=>Number(n.toFixed(2)).toLocaleString('en-US',{maximumFractionDigits:2});
const dollars=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6});
const wanBalance=b=>b?.spark!=null?num(b.spark)+' Premium Spark · '+num(b.freeSpark)+' regular Spark · '+num(b.totalSpark)+' total Spark'+(usesPremiumSpark()?' · Premium Spark required.':''):typeof provider!=='undefined'&&provider?.id==='apipod'?'APIPod balance '+dollars(b.usd):'Account '+dollars(b.usd)+' · '+(b.keyRemainingUsd===null?'No key limit':dollars(b.keyRemainingUsd)+' remaining on this key');
function walletUI(b){wallet=b;connected=!!b;meter(b);if(typeof sogniAccess==='function')sogniAccess();$('keyLabel').textContent=b?'API key':'Add API key';$('balance').title=b?.model?'View OpenAI credit grants':b?.availableUsd!=null?wanBalance(b)+' · Refresh':typeof provider!=='undefined'&&provider?.custom&&b?'Manage provider connection':b?b.wallets.map(w=>w.billingScope+' · '+w.availableCredits+' available of '+w.totalCredits+' credits · '+w.reservedCredits+' reserved').join(' / ')+' · Refresh':'Connect your provider account';estimate()}
let balanceRequest=0,completionTimer,settlementTimer;
async function refresh(reason){
 if(!connected)return account();
 const version=accountRevision;
 if(reason==='completed'){
   // A batch can finish on the same polling tick. Read the wallet once.
   clearTimeout(completionTimer);clearTimeout(settlementTimer);
   completionTimer=setTimeout(()=>{
     if(connected&&version===accountRevision)refresh('settle')
   },100);
   return
 }
 const request=++balanceRequest;
 const current=()=>connected&&version===accountRevision&&request===balanceRequest;
 try{
   const b=await post('balance');
   if(!current())return;
   const before=balanceReading(wallet),after=balanceReading(b);
   const start=balanceMotion?.values||before?.values;
   walletUI(b);
   if(!before||!after||before.scope!==after.scope)return;
   const changed=after.values.some((v,i)=>v!==before.values[i]);
   if(changed||reason==='settle')animateBalance(start,after);
   // Some providers post the debit after the result. One extra read only.
   if(!changed&&reason==='settle'){
     settlementTimer=setTimeout(()=>{if(current())refresh()},3500)
   }
 }catch(e){
   if(!current())return;
   notify(e.message);wallet=null;meter(null);
   if(provider.id==='openai'){$('openaiStatus').textContent='Could not verify Sunburst access';$('balance').title='View OpenAI credit grants';return}
   $('amount').textContent='Unavailable';$('total').textContent='Refresh';$('balance').title='Retry balance check'
 }
}
function account(){
 if(location.protocol==='https:')return notify('Manage API keys on your PC.');
 if(provider.custom)return ProviderSetup.setup(provider);
 const isOpenAI=provider.id==='openai';
 const accountHelp=isOpenAI?'<p>Choose the organization with your <a href="https://platform.openai.com/settings/organization/billing/credit-grants" target="_blank" rel="noreferrer">ChatGPT credit grant ↗</a>. Create a project key there with Models read and Images write access. Connecting checks Sunburst access without generating an image.</p>'+
   (wallet?.organization?'<p>Organization '+esc(wallet.organization)+'</p>':''):'';
 const target=provider;modal(target.name+' API key',(isOpenAI?accountHelp:wallet?.availableUsd!=null?'<p>'+esc(wanBalance(wallet))+'</p>':wallet?'<p>'+wallet.wallets.map(w=>esc(w.billingScope)+' · '+num(w.availableCredits)+' available credits · '+num(w.reservedCredits)+' reserved').join('<br>')+'</p>':'')+'<label>'+(isOpenAI?'OpenAI project key':'Workspace key')+'<input id="secret" type="password" autocomplete="off" placeholder="'+esc(target.keyPlaceholder||'API key')+'"></label><label class="switch"><input type="checkbox" id="remember" '+(saved?'checked':'')+'>Remember on this Windows account</label><p>The local server sends your key only to '+esc(target.name)+'. Windows encrypts saved keys. Otherwise, the key stays in memory until the server stops.</p><a href="'+esc(target.keyHelp)+'" target="_blank" rel="noreferrer">Get '+(isOpenAI?'an ':'a ')+esc(target.name)+' key '+icon('external-link')+'</a><div class="actions">'+(connected||saved?'<button id="forget" class="danger">Disconnect & forget</button>':'')+'<button class="primary" id="connect">Connect key</button></div>');
 ProviderSetup.attach();
 $('secret').focus();$('secret').onkeydown=e=>{if(e.key==='Enter')$('connect').click()};
 $('connect').onclick=async e=>{const btn=e.currentTarget;btn.disabled=true;btn.textContent='Connecting…';try{const save=$('remember').checked;const b=await post('connect',{key:$('secret').value,save},null,target.id);if(target.id==='openai')window.studioVision?.refresh();if(provider!==target)return;accountRevision++;saved=save;walletUI(b);close();notify('Connected to '+target.name);resume()}catch(err){if($('warning'))warn(err.message)}finally{btn.disabled=false;btn.textContent='Connect key'}};
 if($('forget'))$('forget').onclick=async()=>{await post('disconnect',{},null,target.id);if(target.id==='openai')window.studioVision?.refresh();if(provider!==target)return;accountRevision++;saved=false;walletUI(null);close()}
}
$('balance').onclick=()=>provider.id==='openai'&&connected
 ?window.open('https://platform.openai.com/settings/organization/billing/credit-grants','_blank','noopener,noreferrer'):refresh();
$('account').onclick=$('openaiKey').onclick=account;
const opt=(value,text,chosen)=>'<option value="'+esc(value)+'" '+(chosen?'selected':'')+'>'+esc(text)+'</option>';
let providers=[],provider,providerMemory={},accountRevision=0;
const owner=s=>s.provider||'gengen';
const service=s=>providers.find(p=>p.id===owner(s));
const modelFor=s=>service(s)?.models.find(m=>m.id===s.model);
const providerTitle=s=>service(s)?.name||owner(s);
const costCredits=q=>Number.isFinite(q.credits)?' · ≈ '+num(q.credits)+(provider.id==='sogni'?(usesPremiumSpark()?' Premium Spark':' Spark'):' credits'):'';
let checking=false,checks=[];
function showNewModel(){
 const current=provider.models.find(m=>m.id===$('model').value);
 const option=$('model').selectedOptions[0];
 $('modelRank').textContent=option?.dataset.group||'';
 $('selectedNew').hidden=!MediaCatalog.isNew(current);
 $('newReason').textContent=current?.tags?.includes('new')?'New on '+provider.name:'Added to API Central this week'
}
function renderCatalog(){
 $('catalogBar').hidden=false;
 $('browseModels').textContent='Browse '+provider.models.length+(provider.models.length===1?' model':' models');
 $('checkModels').hidden=provider.id==='openai';
 const check=checks.find(c=>c.id===provider.id)??(provider.custom?.checkedAt?{checked:provider.custom.checkedAt}:null);
 $('checkModels').disabled=checking;
 $('catalogState').textContent=provider.custom?.manualOnly?'Manual models':checking?'Checking models…':check?.source==='live'?'Up to date':check?.source==='partial'?'Some models could not be updated':check?.source==='memory'?'Updated · not saved':'Using saved list';
 $('checkModels').title=provider.custom?.manualOnly?'Manage manual models':(check?.checked?'Last checked '+new Date(check.checked).toLocaleString()+' · ':'')+'Check for new models';
 MediaCatalog.populate($('model'),provider.models,provider.models.some(m=>m.id===model?.id)?model.id:provider.models[0].id,provider.id);showNewModel()
}
async function checkModels(){
 if(location.protocol==='https:')return;
 if(checking)return;
 checking=true;renderCatalog();
 try{
   const update=await post('catalog-refresh');
   checks=update.checks;
   for(const p of providers){
     const fresh=update.providers.find(f=>f.id===p.id);
     if(!fresh?.models?.length||p.custom)continue;
     // Keep an open draft's controls stable until the next explicit selection.
     p.models=fresh.models;
     if(p===provider){
       if(!p.models.some(m=>m.id===model.id))p.models.push(model);
       else refreshPromptLimit()
     }
   }
   const added=checks.reduce((sum,c)=>sum+c.added,0);
   if(added)notify(added+' new model'+(added===1?'':'s')+' added to API Central.');
 }catch{checks=[]}
 finally{checking=false;renderCatalog();if(provider.id==='sogni')sogniAccess();$('modelSearch')?.oninput();checkAddedProvider()}
}
function checkAddedProvider(){
 if(location.protocol==='https:')return;
 if(provider?.custom&&!provider.custom.manualOnly&&connected&&Date.now()-provider.custom.checkedAt>6*3600000)
   ProviderSetup.check(true)
}
$('checkModels').onclick=()=>provider.custom?ProviderSetup.check():checkModels();
function selectService(p){
 if(!p)throw Error('This provider is unavailable. Your saved inputs are unchanged.');
 if(provider===p)return;
 $('openaiAccess').hidden=p.id!=='openai';
 $('estimateLabel').textContent=p.id==='openai'?'Output estimate':'Estimated cost';
 provider=p;accountRevision++;connected=saved=false;wallet=null;meter(null);
 $('keyLabel').textContent='Add API key';$('balance').title='Connect your '+p.name+' account';
 $('providerName').textContent=p.name;$('total').title='';sogniAccess();
 renderCatalog();
 loadAccount()
}
async function loadAccount(){
 const version=++accountRevision;
 try{
   const info=await post('info');if(version!==accountRevision)return;
   saved=info.saved;connected=info.connected;
   if(connected){$('keyLabel').textContent='API key';refresh();resume();checkAddedProvider()}
   else if(saved)notify('Reconnect your saved '+provider.name+' key.')
 }catch{if(version===accountRevision)notify('Could not check the provider connection.')}
}
$('provider').oncontextmenu=e=>{e.preventDefault();$('provider').click()};
$('provider').onclick=()=>{
 if(busy||!draft.canSwitch())return notify('Wait for the draft to finish saving before switching.');
 modal('API provider','<p>Switch services in this draft. Your prompt, media, presets and history stay in this browser. Each service uses its own API key.</p><div id="services">'+providers.map((p,i)=>'<button class="service" data-service="'+i+'" aria-pressed="'+(p===provider)+'"><span><b>'+esc(p.name)+'</b><small>'+((p.id==='openai'?'GPT Image 2.6 Sunburst · Direct API':p.models.length+(p.id==='sogni'?' image models':' models'))+(p.models.some(MediaCatalog.isNew)?' · NEW':''))+(p.custom?' · '+esc(new URL(p.custom.baseUrl).hostname):'')+(p===provider?(connected?' · Connected':' · Selected'):'')+'</small></span>'+icon(p===provider?'check':'chevron-right')+'</button>').join('')+'</div><p>Each provider keeps its own settings. References that a model cannot use stay in your draft.</p>');
 if(location.protocol!=='https:')ProviderSetup.attach($('services'));
 all('[data-service]').forEach(b=>b.onclick=()=>{
   close();switchProvider(providers[+b.dataset.service])
 })
};
function switchProvider(next){
   if(!next||next===provider||busy||!draft.canSwitch())return;
   providerMemory={...providerMemory,[provider.id]:{model:model.id,preferred}};
   const previous=providerMemory[next.id];
   preferred=previous?.preferred||(next.custom||['sogni','openai'].includes(next.id)?{}:preferred);
   if(next.custom&&!previous&&draftRefs.some(r=>r.role==='referenceImages'&&!r.empty)&&
      next.models[0].modes.some(m=>m.id==='edit'&&m.roles.some(r=>r.id==='referenceImages')))preferred={mode:'edit'};
   setModel({provider:next.id,model:previous?.model||next.models[0].id},true,true);
   draft.save()
}

function setModel(s={},keepPreferences=false,convertTags=false){
 selectService(s.provider?service(s):provider||providers[0]);
 const selected=provider.models.find(m=>m.id===(s.model||$('model').value));
 model=selected||provider.models[0];$('model').value=model.id;
 if(!selected&&s.model)notify('The saved model is outside the current media catalog. Your prompt and references are kept. Check the selected model before generating.');
 if(!keepPreferences)preferred=ModelPreferences.remember({},s);

 showNewModel();model=MediaCatalog.forMode(model,preferred.mode);
 s=ModelPreferences.resolve(preferred,model);
 if(provider.custom||provider.id==='sogni'||provider.id==='openai'){
   for(const o of model.options){
     const v=s.options[o.id];
     if(!['openaiWidth','openaiHeight'].includes(o.id)&&o.type==='number'&&v!==''&&(Number(v)<o.min||Number(v)>o.max)||o.type==='select'&&!o.values.some(x=>String(x)===String(v)))s.options[o.id]=o.default
   }
 }
 $('mode').innerHTML=model.modes.map(m=>opt(m.id,m.name,s.mode===m.id)).join('');
 $('docs').href=model.docs?.startsWith('https://')?model.docs:provider.docs+encodeURIComponent(model.id);
 $('prompt').placeholder=model.nativeTags?'Describe your shot using @Image1, @Video1 or @Audio1…':'Describe the result you want…';
 // A new selection, restored draft or preset always starts at standard settings.
 const selectable=MediaCatalog.supportsLowModeration(model,model.modes.find(m=>m.id===s.mode)||model.modes[0]);
 $('moderationControl').hidden=$('lowModeration').disabled=!selectable;
 $('lowModeration').checked=false;
 $('moderation').textContent=provider.id==='openai'?'OpenAI applies its image policies. Files go directly to OpenAI after confirmation.':provider.id==='sogni'?'Sogni account settings, model access and provider policies apply.':
   provider.id==='wanapi'?'WanAPI requires your own content review.':selectable?'Low moderation requests a reduced filter for this model.':provider.name+' controls filtering for this model.';
 // Native maxlength would cut off pasted text before reference labels resolve.
 $('promptBlock').hidden=!tagsEnabled();
 $('generate').disabled=!!model.unavailable;
 $('generate').querySelector('span').textContent=model.unavailable?'API update required':'Generate '+model.output;
 const choices=[['ratio','Ratio',model.ratios,'16:9'],['resolution','Resolution',model.resolutions,model.resolutions.includes('2k')?'2k':model.resolutions.at(-1)],['duration','Duration',model.durations,5],['outputs',['openai','sogni'].includes(provider.id)?'Images':'Outputs',model.outputCounts||[1,2,3,4],1]];
 $('params').hidden=false;
 $('params').innerHTML=choices.map(([k,label,values,def])=>!values.length?'':'<label>'+label+'<select id="'+k+'">'+values.map(v=>opt(v,k==='duration'?v===-1?'Smart':v+'s':v==='adaptive'?'Adaptive':String(v).replace('k','K'),v===(s[k]??def))).join('')+'</select></label>').join('');
 $('pixelInputs').innerHTML=$('extras').innerHTML=$('sound').innerHTML=$('imageOptions').innerHTML='';
 $('sogniHint').hidden=$('imageOptions').hidden=!['openai','sogni'].includes(provider.id);delete $('prompt').dataset.hint;
 for(const o of model.options){
   const v=s.options?.[o.id]??o.default;
   const field=document.createElement('label'),control=document.createElement(o.type==='select'?'select':o.type==='json'?'textarea':'input');
   field.textContent=o.name;control.id=o.id;
   
   if(o.type==='select')control.innerHTML=(provider.custom&&o.default!==''||['openai','sogni'].includes(provider.id)?'':opt('','Model default',true))+o.values.map(x=>opt(x,x,String(x)===String(v))).join('');
   else if(o.type==='boolean'){field.className='switch';control.type='checkbox';control.checked=!!v}
   else{if(o.type!=='json')control.type=o.type==='number'?'number':'text';if(o.type==='number')control.step=o.step||'any';control.value=v??'';control.placeholder=o.id==='sogniStyle'?'Optional style description':o.type==='json'?'JSON array · see model docs':'Model default';if(o.min!=null)control.min=o.min;if(o.max!=null)control.max=o.max}
   field.append(control);$(['openaiWidth','openaiHeight'].includes(o.id)?'pixelInputs':o.id==='generateAudio'?'sound':(provider.id==='openai'&&['openaiQuality','openaiComplexity'].includes(o.id))||provider.id==='sogni'&&!['sogniWidth','sogniHeight'].includes(o.id)?'imageOptions':'extras').append(field)
 }
 if(!keepPreferences)preferred=ModelPreferences.remember(s,preferred);
 setMode(convertTags)
}
function setMode(convertTags=false){
 mode=model.modes.find(m=>m.id===$('mode').value);
 if(convertTags&&model.promptMax)convertPromptTags();
 syncDurations();
 selectRefs();
 if(provider.id==='sogni'||provider.id==='openai'){
   sogniAccess();meter(wallet)
 }
 imageFields();
 $('refBlock').hidden=!mode.roles.some(r=>r.max!==0);$('insert').hidden=!tagsEnabled()||$('refBlock').hidden;
 renderRefs()
}
function selectRefs(){
 const counts=new Map();
 refs=draftRefs.filter(r=>{
   const role=mode.roles.find(t=>t.id===r.role&&t.kind===r.kind);
   if(!role)return mode.urls&&(r.kind==='page'&&mode.links!==false||r.kind==='document'&&mode.documents!==false);
   const n=counts.get(role)||0;
   if(role.urlOnly&&!r.url)return false;
   if(n>=role.max)return false;
   counts.set(role,n+1);return true
 });
 const hidden=draftRefs.length-refs.length;
 $('keptMedia').hidden=!hidden;
 $('keptMedia').textContent=hidden+' reference'+(hidden===1?' is':'s are')+' saved but unavailable in this mode. Their tag numbers are reserved. Switch back to use them.'
}
function customPixels(width,height){
 const box=$('customSize'),error=$('pixelError'),use=$('useSize');
 if(!width.value&&!height.value&&width.disabled&&box.dataset.preset)[width.value,height.value]=box.dataset.preset.split('x');
 width.disabled=height.disabled=false;
 for(const field of [width,height]){
   field.required=true;
   field.setAttribute('aria-describedby','pixelHelp pixelError');
 }
 error.hidden=use.hidden=true;
 try{return SunburstSize.read(width.value,height.value)}
 catch(e){
   error.hidden=false;error.textContent=e.message;
   const suggestion=SunburstSize.suggest(width.value,height.value);
   if(suggestion){
     use.hidden=false;
     use.textContent='Use '+suggestion.join(' × ')+' px';
     use.onclick=()=>{
       [width.value,height.value]=suggestion;
       for(const field of [width,height])field.dispatchEvent(new Event('input',{bubbles:true}))
     }
   }
   return null
 }
}
function imageFields(){
 $('customSize').hidden=provider.id!=='openai'||$('resolution')?.value!=='Custom';
 sogniFields();
 if(provider.id!=='openai')return;
 const custom=$('resolution').value==='Custom';
 const ratio=$('ratio'),width=$('openaiWidth'),height=$('openaiHeight');
 ratio.closest('label').hidden=custom;
 const size=custom?customPixels(width,height):model.sizes[ratio.value][model.resolutions.indexOf($('resolution').value)];
 if(!custom&&width&&height){
   width.disabled=height.disabled=true;
   $('customSize').dataset.preset=size
 }
 $('sogniPixels').hidden=false;
 $('sogniPixels').textContent=size?size.replace('x',' × ')+' px per image'+(custom?' · '+SunburstSize.ratio(...size.split('x')):''):'Check custom dimensions';
 $('generate').querySelector('span').textContent='Edit image';
 $('sogniHint').textContent='Add 1–16 PNG, JPEG or WebP images in order. Use @image1 or #image1 in your prompt.';
 $('prompt').dataset.hint='Describe what to change in @image1 and what to keep…';
 const format=$('openaiFormat'),transparent=$('openaiBackground').value==='transparent';
 for(const opt of format.options)if(opt.value==='jpeg')opt.disabled=transparent;
 if(transparent&&format.value==='jpeg'){
   format.value='png';
   preferred=ModelPreferences.remember(preferred,settings(),format.id)
 }
}
function changeModel(id){
 setModel({model:id},true,true);
 if($('resolution')&&preferred.resolution&&preferred.resolution!==$('resolution').value)notify('Using '+$('resolution').selectedOptions[0].textContent+' for this model. Your preferred resolution is saved.');
}
$('model').onchange=()=>changeModel($('model').value);
$('mode').onchange=()=>{preferred=ModelPreferences.remember(preferred,{mode:$('mode').value},'mode');setModel({model:model.id},true,true)};
function rememberControl(e){if(e.target.closest('#params,#pixelInputs,#sound,#extras,#imageOptions'))preferred=ModelPreferences.remember(preferred,settings(),e.target.id)}
for(const event of ['input','change'])$('editor').addEventListener(event,rememberControl,true);
function syncDurations(){
 if(!mode.durationLimits||!$('duration'))return;
 const choices=mode.durationLimits[$('resolution')?.value]||model.durations;
 const wanted=Number(preferred.duration??$('duration').value);
 $('duration').innerHTML=choices.map(v=>opt(v,v===-1?'Smart':v+'s',v===wanted)).join('')
}
$('params').onchange=e=>{if(e.target.id==='resolution')syncDurations();imageFields();estimate()};
$('lowModeration').onchange=estimate;
let priceTimer;
$('editor').addEventListener('input',e=>{
 if(['openai','sogni'].includes(provider.id)&&e.target.closest('#imageOptions,#extras,#pixelInputs'))imageFields();
 if(!e.target.closest('#sound,#pixelInputs,#extras,#imageOptions'))return;
 clearPrice();priceTimer=setTimeout(estimate,350)
});
$('browseModels').onclick=()=>{
 
 modal(provider.name+' models','<input type="search" placeholder="Search by model name or ID" aria-label="Search models" id="modelSearch"><div id="modelKinds"></div><details class="rankHelp"><summary>Most capable first · How ranking works</summary><p>Within each group, API Central estimates quality and versatility from model family, output size, reference support, creation modes, and video length and audio controls. Speed variants and specialist tools generally rank lower. NEW breaks ties. These are estimates, without head-to-head testing.</p><p>Uncensored and Spicy follow provider labels. A filter switch only changes a request setting. Standard includes models without a clear label. Provider rules still apply.</p></details><div id="modelList"></div>');
 let filter='all';
 const render=()=>{
   const groups=MediaCatalog.groups(provider.models,provider.id);
   const items=groups.flatMap(g=>g.items);
   const q=$('modelSearch').value;
   const matches=(x,k)=>k==='all'||(k==='switch'?x.modes.some(m=>MediaCatalog.supportsLowModeration(x,m)):k==='new'?MediaCatalog.isNew(x):k==='coreml'?x.legacyCoreML:k==='other'?!x.legacyCoreML:MediaCatalog.policies[k]?MediaCatalog.policy(x,provider.id)===k:x.output===k);
   const kinds=['all','new','open','switch','standard',...(provider.id==='sogni'?['other','coreml']:['image','video'])];
   const labels={all:'All',new:'NEW',other:'Non-Core ML',coreml:'Core ML',open:provider.id==='sogni'?'Uncensored':'Spicy',switch:'Filter switch',standard:'Standard'};
   $('modelKinds').innerHTML=kinds.filter(k=>k==='all'||items.some(x=>matches(x,k))).map(k=>'<button data-kind="'+k+'" aria-pressed="'+(filter===k)+'">'+(labels[k]||k)+' · '+items.filter(x=>matches(x,k)).length+'</button>').join('');
   all('[data-kind]').forEach(b=>b.onclick=()=>{filter=b.dataset.kind;render()});
   $('modelList').innerHTML=groups.map(group=>{
     const rows=group.items.map((x,i)=>{
       if(!matches(x,filter)||!MediaCatalog.matchesSearch(x,q))return '';
       return '<button class="service" data-model="'+esc(x.id)+'" aria-pressed="'+(x.id===model.id)+'"><span class="position">#'+(i+1)+'</span><span><b>'+esc(x.name)+(MediaCatalog.isNew(x)?' <strong class="newBadge">NEW</strong>':'')+'</b><small>'+esc(x.id)+'</small></span></button>'
     }).join('');
     return rows?'<h3>'+esc(group.label)+'</h3>'+rows:''
   }).join('')||'<p>No matching models.</p>';
   $('modelList').scrollTop=0;
   all('[data-model]').forEach(b=>b.onclick=()=>{close();changeModel(b.dataset.model);draft.save()})
 };
 $('modelSearch').oninput=render;render();$('modelSearch').focus()
};
// A background catalog refresh must not replace the draft or reset controls.
// Update the active prompt rules without rewriting the text or rearranging files.
function refreshPromptLimit(){
 const fresh=provider.models.find(m=>m.id===model?.id);
 const current=fresh?.modes.find(m=>m.id===mode?.id);
 if(!current||fresh.unavailable)return;
 const next=MediaCatalog.forMode(fresh,current.id);
 const modelKeys=['promptMax','promptRequired','tool','tagFormat','nativeTags','trimPrompt','seedream'];
 const modeKeys=['promptMax','tagFormat','trimPrompt'];
 if(modelKeys.every(k=>model[k]===next[k])&&modeKeys.every(k=>mode[k]===current[k]))return;
 for(const key of modelKeys)model[key]=next[key];
 mode={...mode,...Object.fromEntries(modeKeys.map(k=>[k,current[k]]))};
 model.modes=model.modes.map(m=>m.id===mode.id?mode:m);
 $('promptBlock').hidden=!tagsEnabled();
 $('insert').hidden=!tagsEnabled()||$('refBlock').hidden;
 renderRefs()
}
function tagsEnabled(){return !!ReferenceLabels.promptLimit(model)}
function tagFormat(){
 return ReferenceOrder.tagStyle(mode.tagFormat??model.tagFormat)??(['openai','sogni'].includes(provider.id)?'sogni':model.nativeTags===true)
}
// Convert only on a deliberate change of reference syntax. Assigning .value
// during an input event can clear native undo and disturb the current selection.
function convertPromptTags(){
 const p=$('prompt');
   const converted=ReferenceOrder.convert(p.value,tagFormat(),p.selectionStart,p.selectionEnd);
   if(converted.prompt!==p.value){
     const top=p.scrollTop,direction=p.selectionDirection;
     p.value=converted.prompt;p.setSelectionRange(converted.start,converted.end,direction);p.scrollTop=top
   }
}
function outgoingPrompt(text,active){
 return ReferenceOrder.convert(ReferenceOrder.remap(draftRefs,active,text),tagFormat()).prompt
}
function mediaRefs(active){
 return active.filter(r=>!['page','document'].includes(r.kind))
}
function count(){
 const p=$('prompt'),counter=$('counter'),max=ReferenceLabels.promptLimit(model,mode)||0;
 draft.save();repairControls();mentions.paint();
 globalThis.studioVideoShots?.render();
 let length=p.value.length,resolved=true;
 if(max){
   const active=refs.filter(r=>!r.empty);
   const prompt=/[@#]/.test(p.value)?outgoingPrompt(p.value,active):p.value;
   // Use the same final labels as generation, including repeated mentions.
   // While files are missing, show the editor count and let mentions flag them.
   try{
     length=ReferenceLabels.resolvePrompt(provider.id,model,{mode:mode.id,refs:mediaRefs(active),prompt}).prompt.length
   }catch(err){
     if(err instanceof TypeError||err instanceof ReferenceError)throw err;
     resolved=false
   }
 }
 const extra=resolved&&max?Math.max(0,length-max):0;
 counter.textContent=length.toLocaleString('en-US')+' / '+max.toLocaleString('en-US')+(extra?' · '+extra+' over':'');
 counter.title=resolved?'Character count after formatting references for this model.':'Editor count until all references are available.';
 counter.className=extra?'over':'';
 p.setCustomValidity(extra?'Shorten the prompt by '+extra+' character'+(extra===1?'':'s')+' to fit this model.':'')
}
$('prompt').oninput=count;
function settings(){
 return {provider:provider.id,model:model.id,mode:mode.id,prompt:model.promptMax?$('prompt').value:'',ratio:$('ratio')?.value,resolution:$('resolution')?.value,duration:$('duration')?Number($('duration').value):undefined,outputs:provider.id==='sogni'&&mode.id==='layers'?1:+$('outputs').value,options:Object.fromEntries(model.options.map(o=>[o.id,o.type==='boolean'?$(o.id).checked:$(o.id).value]))}
}
function input(){
 const values=settings();
 if(!tagsEnabled())values.prompt='';
 // Only the outgoing payload gets consecutive numbers. A hidden file must
 // never lose its number in the editor or be sent in another file's place.
 const active=refs.filter(r=>!r.empty);
 const remap=text=>ReferenceOrder.remap(draftRefs,active,text);
 for(const field of secondaryPrompts()){
   values.options[field.id]=remap(field.value)
 }
 return {...values,lowModeration:$('lowModeration')?.checked===true&&!$('lowModeration').disabled,
   prompt:outgoingPrompt(values.prompt,active),
   refs:mediaRefs(active).map(({role,kind,url,seconds,wanUrl,width,height})=>
     ({role,kind,url:provider.id==='wanapi'?wanUrl||url:url,seconds,...(provider.id==='sogni'?{width,height}:{})})),
   pageUrl:refs.find(r=>r.kind==='page')?.url,documentUrl:refs.find(r=>r.kind==='document')?.url}
}
function secondaryPrompts(){
 return (model.options||[]).filter(o=>['sogniStyle','negativePrompt','sogniNegative'].includes(o.id)).map(o=>$(o.id)).filter(el=>el&&!el.disabled&&el.value)
}
function editSecondary(fn){
 for(const field of secondaryPrompts()){
   field.value=fn(field.value);
   preferred=ModelPreferences.remember(preferred,settings(),field.id)
 }
}
// Prompts and media URLs never become part of a saved price. Use the same
// active reference metadata as the quote to check for edits before review.
let quotedSettings;
function priceSettings(request){return JSON.stringify(MediaCatalog.quoteInput(request))}
// An APIPod calculator quote can round the clip up to a whole second, while
// the receipt uses a fractional duration. Compare only like-for-like pricing
// settings. Keep this lookup local and independent of the payable estimate.
const podHistoryRefs=new WeakMap();
function podTimingKey(list){
 return JSON.stringify(list.filter(r=>!r.empty).map(r=>[r.kind,r.role,r.seconds??null]).sort())
}
function podPriceKey(s){
 const keys=['generateAudio','pod_quality','pod_n','pod_max_images','pod_reference_task_type','pod_fast_mode','pod_estimateDraftSeconds'];
 return JSON.stringify([s.provider,s.model,s.mode,s.ratio,s.resolution,s.duration,...keys.map(k=>s.options?.[k])])
}
async function similarPodCharge(request,v){
 const settingsKey=podPriceKey(request),timingKey=podTimingKey(request.refs);
 let examined=0;
 for(const j of historyItems){
   if(v!==revision||examined>=6)return;
   if(j.state!=='succeeded'||!Number.isFinite(j.costUsd)||j.costUsd<0||!j.snapshotKey||
      j.refCount!==request.refs.length||!j.settings||podPriceKey(j.settings)!==settingsKey)continue;
   examined++;
   try{
     if(!podHistoryRefs.has(j))podHistoryRefs.set(j,podTimingKey((await mediaHistory.load(j)).refs));
     if(podHistoryRefs.get(j)===timingKey&&historyItems.includes(j))return j.costUsd
   }catch{ /* The live quote remains usable without a saved snapshot. */ }
 }
}
function clearPrice(){
 clearTimeout(priceTimer);
 price=null;quotedSettings=null;
 $('price').textContent='Calculating…';$('cost').title='Calculating…';
 $('priceSummary').hidden=true;$('priceSummary').textContent='';
 $('estimateLabel').textContent=provider.id==='openai'?'Output estimate':'Estimated cost';
 $('sogniIssue').hidden=true;
 return ++revision
}
async function estimate(){
 const v=clearPrice();
 if(model.unavailable){$('price').textContent='API update required';$('cost').title='This model needs a new request format before it can run.';return}
 if(provider.id==='openai'&&!$('customSize').hidden&&!$('pixelError').hidden){
   $('price').textContent='Check dimensions';$('cost').title=$('pixelError').textContent;return
 }
 try{
   const request=MediaCatalog.quoteInput(input()),q=await post('quote',request);
   if(v!==revision)return;
   quotedSettings=JSON.stringify(request);
   if(quotedSettings!==priceSettings(input()))return estimate();
   if(provider.custom&&q.unknown===true&&q.usd===null){price=q;$('price').textContent='Price unknown';$('cost').title=q.detail;return}
   if(!Number.isFinite(q.usd)||q.usd<0)throw Error('No price available.');
   if(provider.id==='apipod'){
     let summary=q.summary||(q.preDeduct?'Final cost depends on usage.':'');
     if(q.preDeduct)$('estimateLabel').textContent='Temporary hold';
     else if(model.output==='image'||model.output==='video'){
       const previous=await similarPodCharge(request,v);
       if(v!==revision)return;
       if(Number.isFinite(previous)){
         const label='Last similar charge '+dollars(previous)+(request.outputs>1?' per request':'');
         summary=[summary,label].filter(Boolean).join('\n');
         q.detail+=' '+label+'. Matched by model, price settings, reference counts and clip lengths. Final charges may vary.'
       }
     }
     $('priceSummary').textContent=summary;$('priceSummary').hidden=!summary
   }
   $('price').innerHTML=(q.smart?'≤ ':'')+(q.rate||['apipod','sogni','openai'].includes(provider.id)?dollars(q.usd):usd(q.usd))+' <small>'+(q.rate?'$'+esc(q.rate)+(q.unit==='image'?'/image':'/s')+(q.holdUsd>q.usd?' · Hold up to '+dollars(q.holdUsd):''):costCredits(q).replace(/^ · /,''))+(q.offline?' · offline':'')+'</small>';
   $('cost').title=q.detail;price=q;
   if(provider.id==='sogni')showSparkCost(q)
 }
 catch(e){if(v!==revision)return;if(!e.localOffline){$('sogniIssue').hidden=false;$('sogniIssue').textContent='Price estimate unavailable. '+e.message}$('price').textContent=e.localOffline?'Server offline':'Check settings';$('cost').title=e.message}
}
$('cost').onclick=()=>{modal($('estimateLabel').textContent,'<h2>'+esc($('price').textContent)+'</h2><p>'+esc($('cost').title)+'</p><p>'+esc(provider.name)+' sets the final charge.'+(provider.custom?'':provider.id==='openai'?' <a href="https://developers.openai.com/api/docs/guides/image-generation#calculating-costs" target="_blank" rel="noreferrer">OpenAI pricing ↗</a>':provider.id==='gengen'?' Estimates use 40 credits per dollar.':provider.id==='sogni'?' <a href="https://docs.sogni.ai/models/" target="_blank" rel="noreferrer">Sogni pricing ↗</a>':provider.id==='apipod'?' <a href="https://www.apipod.ai/pricing" target="_blank" rel="noreferrer">APIPod pricing ↗</a>':' <a href="https://wanapi.app/pricing" target="_blank" rel="noreferrer">WanAPI pricing ↗</a>')+'</p><button class="secondary" id="reprice">Refresh estimate</button>');$('reprice').onclick=()=>{close();estimate()}};
function release(r){
 globalThis.studioVideoShots?.release(r);
 if(!r.preview)return;
 if(labSource?.ref.preview===r.preview){
   labSource=null;
   if($('labSourceMedia'))example(scene);
   else $('labSourceBack')?.remove()
 }
 URL.revokeObjectURL(r.preview)
}
function clearRefs(){draftRefs.forEach(release);refs=[];draftRefs=[]}
function resetEditor(){providerMemory={};$('followFiles').checked=true;clearRefs();$('prompt').value='';$('advanced').open=false;setModel({model:provider.models[0].id});notify('Generation settings reset')}
$('reset').onclick=()=>{
 if(!draft.hasWork())return resetEditor();
 modal('Reset this draft?','<p>This clears your current prompt, settings and saved reference files from this browser. Your original files, presets and history stay intact.</p><div class="actions"><button class="secondary" id="stay">Cancel</button><button class="primary" id="resetDraft">Reset draft</button></div>');
 $('stay').onclick=close;$('resetDraft').onclick=()=>{close();resetEditor()}
};
const formats={image:'.jpg,.jpeg,.png,.webp,.bmp',video:'.mp4,.mov',audio:'.wav,.mp3'};
function tagNumber(r){return draftRefs.filter(x=>x.kind===r.kind).indexOf(r)+1}
function tag(r){return tagsEnabled()&&formats[r.kind]?ReferenceOrder.label(r.kind,tagNumber(r),tagFormat()):mode.roles.find(t=>t.id===r.role)?.name||r.kind}
function mentionSlots(){
 return draftRefs.map(r=>refs.includes(r)?r:{kind:r.kind,empty:true,held:true})
}
const mentions=attachMentions($('prompt'),mentionSlots,tagsEnabled,tag,count);
function insert(r){mentions.insert(r)}
function updateOrder(result){
 const p=$('prompt');
 draftRefs=result.refs;selectRefs();
 if(p.value!==result.prompt){
   const top=p.scrollTop,start=p.selectionStart,end=p.selectionEnd;
   p.value=result.prompt;p.setSelectionRange(start,end);p.scrollTop=top
 }
}
function addMedia(r,slot){
 if(!formats[r.kind]){draftRefs.push(r);selectRefs();return}
 updateOrder(ReferenceOrder.add(draftRefs,$('prompt').value,r,draftRefs.indexOf(refs[slot])))
}
function repairControls(){
 const area=$('repairTags'),legacy=tagsEnabled()?[...new Set(ReferenceOrder.parse($('prompt').value).filter(m=>Number.isNaN(m.n)).map(m=>m.kind))]:[];
 area.hidden=!legacy.length;
 if(!legacy.length){area.replaceChildren();return}
 area.replaceChildren();
 for(const kind of legacy){
   const token=ReferenceOrder.label(kind,'removed'),row=document.createElement('div');
   row.textContent='Relink '+token+' to ';
   const candidates=refs.filter(r=>r.kind===kind&&!r.empty);
   if(!candidates.length)row.append('a new '+kind+' below.');
   candidates.forEach(r=>{
     const b=document.createElement('button');b.type='button';b.title=r.name;b.textContent=tag(r);
     b.onclick=()=>{updateOrder(ReferenceOrder.repair(draftRefs,$('prompt').value,kind,tagNumber(r)));count()};
     row.append(b)
   });
   area.append(row)
 }
}
function swapChoices(){
 if(!tagsEnabled()||!mode.urls)return [];
 return ['image','video','audio'].map(kind=>({
   kind,files:refs.filter(r=>r.kind===kind&&!r.empty)
 })).filter(group=>group.files.length>=2)
}
function tagControls(){
 const groups=swapChoices();
 $('dragRule').hidden=$('swapTags').hidden=!groups.length;
 if(!groups.length)return;
 $('dragHint').textContent=$('followFiles').checked?'Dragging renumbers tags to keep the same files.':'Dragging changes which files the tag numbers use.';
 $('swapTags').querySelector('span').textContent=groups.length===1?'Swap '+groups[0].kind+' tags':'Swap tags'
}
$('followFiles').onchange=tagControls;
$('swapTags').onclick=()=>{
 const groups=swapChoices();if(!groups.length)return;
 function swap(x,y){
   if(!x||!y||x.kind!==y.kind||x===y)return;
   const a=tag(x),b=tag(y),p=$('prompt');
   const result=ReferenceOrder.swapTags(draftRefs,p.value,x.kind,tagNumber(x),tagNumber(y));
   const swapText=text=>ReferenceOrder.swapTags(draftRefs,text,x.kind,tagNumber(x),tagNumber(y)).prompt;
   const changedExtra=secondaryPrompts().some(field=>swapText(field.value)!==field.value);
   if(changedExtra)editSecondary(swapText);
   if(!changedExtra&&result.prompt===p.value)return notify('Neither tag appears in the prompt.');
   updateOrder(result);count();notify('Swapped '+a+' and '+b+' throughout the prompt. Files stayed in place.')
 }
 if(groups.length===1&&groups[0].files.length===2)return swap(...groups[0].files);
 modal('Swap prompt tags','<p>Choose two tags of the same type. Every occurrence swaps in the prompt. Your files stay in place.</p><div id="swapList"></div>');
 const list=$('swapList');let first;
 for(const {files} of groups)for(const r of files){
   const button=document.createElement('button');button.type='button';button.className='secondary';
   if(r.preview&&r.kind!=='audio'){
     const thumb=document.createElement(r.kind==='image'?'img':'video');
     if(r.kind==='video'){thumb.muted=true;thumb.playsInline=true;thumb.preload='metadata'}
     thumb.src=ReferenceDisplay.previewURL(r);button.append(thumb)
   }
   const label=document.createElement('span');label.textContent=tag(r)+' · '+r.name;button.append(label);
   button.onclick=()=>{
     if(first&&first!==r){close();swap(first,r);return}
     first=first?null:r;
     for(const child of list.children){child.disabled=!!first&&child.dataset.kind!==first.kind;child.setAttribute('aria-pressed',String(!!first&&child===button))}
   };
   button.dataset.kind=r.kind;list.append(button)
 }
};
function dropCard(tray,source,ev){
 const x=ev.clientX,y=ev.clientY;
 const hit=document.elementFromPoint(x,y)?.closest('#thumbs article[data-slot]');
 if(hit)return hit;
 // Small gaps between adjacent cards are valid drop targets, too.
 let nearest=null,dist=13;
 for(const item of tray.querySelectorAll('article[data-slot]')){
   if(item===source)continue;
   const box=item.getBoundingClientRect();
   const d=Math.hypot(Math.max(box.left-x,0,x-box.right),Math.max(box.top-y,0,y-box.bottom));
   if(d<dist){dist=d;nearest=item}
 }
 return nearest
}

function renderCards(){
 tagControls();
 const tray=$('thumbs');tray.replaceChildren();
 const movable=r=>tagsEnabled()&&mode.urls&&formats[r?.kind];
 function reorder(from,to){
   if(from===to||!movable(refs[from])||!movable(refs[to]))return;
   const before=tag(refs[from]),old=$('prompt').value,follow=$('followFiles').checked;
   const moved=ReferenceOrder.move(refs,old,from,to,false).refs;
   let i=0;
   const next=draftRefs.map(r=>refs.includes(r)?moved[i++]:r);
   if(follow)editSecondary(text=>ReferenceOrder.remap(draftRefs,next,text));
   updateOrder({refs:next,prompt:follow?ReferenceOrder.remap(draftRefs,next,old):old});renderRefs();
   const after=tag(refs[to]);
   if(before!==after)notify(follow?before+' moved to '+after+'. '+(old!==$('prompt').value?'Prompt tags updated.':'No matching tags to change.'):'Files moved. Prompt numbers stayed in place.')
 }
 refs.forEach((r,i)=>{
   const card=document.createElement('article'),b=document.createElement('button');
   b.className='thumb '+r.kind+(r.empty?' vacant':'');b.type='button';
   b.title=r.name+(movable(r)?' · Drag or use Alt + ← / → to reorder':'');
   b.innerHTML=(r.empty?'<div class="tile">'+icon('plus')+'Replace</div>':r.preview&&r.kind==='image'?'<img draggable="false" alt="" referrerpolicy="no-referrer" src="'+esc(r.preview)+'">':r.preview&&r.kind==='video'?'<video draggable="false" muted playsinline preload="metadata" src="'+esc(ReferenceDisplay.previewURL(r))+'"></video>':'<div class="tile">'+icon(r.kind==='audio'?'audio-lines':r.kind==='video'?'video':r.kind==='image'?'image':'link-2')+'</div>')+'<span>'+esc(tag(r))+(r.seconds?' · '+Number(r.seconds.toFixed(2))+'s':'')+'</span>';
   tray.append(card);card.append(b);
   const role=mode.roles.find(t=>t.id===r.role);
   if(role&&tagsEnabled()&&mode.roles.some(t=>t.kind===r.kind&&t.id!==role.id)){
     const text=document.createElement('small');text.textContent=role.name;card.append(text);text.className='slotName';b.title=role.name+' · '+b.title
   }
   const visual=b.querySelector('img,video');
   const audio=r.kind==='audio'&&r.preview&&!r.empty;
   if(visual||audio){
     if(r.kind==='image'&&r.file&&!r.width&&provider.id==='sogni'){
       visual.onload=()=>{
         if(!visual.isConnected||!refs.includes(r))return;
         r.width=visual.naturalWidth;r.height=visual.naturalHeight;
         if(model.isUpscale)estimate()
       }
     }
     b.title='Preview '+b.title;
     b.setAttribute('aria-label','Preview '+tag(r)+' · '+r.name);
     if(tagsEnabled()&&formats[r.kind]){
       const label=b.querySelector('span'),add=document.createElement('button');
       add.type='button';add.className='insertTag '+r.kind;add.textContent=label.textContent;
       add.title='Insert '+tag(r)+' into prompt';add.onclick=()=>insert(r);
       label.remove();card.append(add);b.classList.add('hasTag')
     }
   }
   b.onclick=()=>{if(r.empty)pick(role,i);else if(visual)openViewer(visual);else if(audio)openAudio(r);else if(tagsEnabled()&&formats[r.kind])insert(r);else notify(r.name)};
   if(r.empty){
     if(r.kind==='image')b.pasteSlot=r;
     b.ondragover=e=>{e.preventDefault();b.classList.add('target')};
     b.ondragleave=()=>b.classList.remove('target');
     b.ondrop=e=>{e.preventDefault();b.classList.remove('target');addFiles([...e.dataTransfer.files],role,i)}
   }
   const x=document.createElement('button');x.className='remove';x.type='button';x.innerHTML=icon('x');
   x.setAttribute('aria-label',r.empty?'Remove empty slot and its tags':'Remove reference');card.append(x);
   x.onclick=()=>{
     function discard(){
       release(r);
       if(formats[r.kind]){
         const p=$('prompt').value;
         const all=[p,...secondaryPrompts().map(el=>el.value)].join('\n');
         const next=ReferenceOrder.remove(draftRefs,all,draftRefs.indexOf(r)).refs;
         if(next.length!==draftRefs.length)editSecondary(text=>ReferenceOrder.remap(draftRefs,next,text));
         updateOrder({refs:next,prompt:next.length===draftRefs.length?p:ReferenceOrder.remap(draftRefs,next,p)})
       }
       else{draftRefs=draftRefs.filter(x=>x!==r);selectRefs()}
       renderRefs()
     }
     if(!r.empty)return discard();
     const matches=({kind,n})=>kind===r.kind&&n===tagNumber(r);
     const removeTag=text=>ReferenceOrder.replace(text,(token,kind,n)=>matches({kind,n})?'':token);
     if(![$('prompt'),...secondaryPrompts()].some(field=>ReferenceOrder.parse(field.value).some(matches)))return discard();
     modal('Remove empty slot?','<p>This also removes every '+esc(tag(r))+' mention from this prompt. To keep the mentions, cancel and choose Replace.</p><div class="actions"><button id="keepSlot" class="secondary">Cancel</button><button class="secondary danger" id="discardSlot">Remove slot and tags</button></div>');
     $('keepSlot').onclick=close;$('discardSlot').onclick=()=>{close();$('prompt').value=removeTag($('prompt').value);editSecondary(removeTag);discard()}
   };
   if(!movable(r))return;
   card.dataset.slot=i;b.classList.add('movable');
   b.onkeydown=e=>{
     if(!e.altKey||!['ArrowLeft','ArrowRight'].includes(e.key))return;
     e.preventDefault();const dir=e.key==='ArrowLeft'?-1:1;
     let j=i+dir;while(refs[j]&&!movable(refs[j]))j+=dir;
     if(refs[j]){reorder(i,j);tray.children[j].querySelector('button').focus()}
   };
   b.onpointerdown=e=>{
     if(!e.isPrimary||e.button!==0)return;
     const startX=e.clientX,startY=e.clientY;
     let target=null,ghost=null;
     b.setPointerCapture(e.pointerId);
     function drag(ev){
       if(!ghost&&Math.hypot(ev.clientX-startX,ev.clientY-startY)<6)return;
       if(!ghost){
         ghost=b.cloneNode(true);ghost.classList.add('drag-ghost');ghost.setAttribute('aria-hidden','true');ghost.tabIndex=-1;
         document.body.append(ghost);b.classList.add('dragging')
       }
       ghost.style.left=ev.clientX+'px';ghost.style.top=ev.clientY+'px';
       const hit=dropCard(tray,card,ev);
       if(target!==hit){target?.classList.remove('drop-target');target=hit;if(target!==card)target?.classList.add('drop-target')}
     }
     function end(ev){
       if(ev.type==='pointerup')drag(ev);
       b.onpointermove=b.onpointerup=b.onpointercancel=b.onlostpointercapture=null;
       target?.classList.remove('drop-target');ghost?.remove();b.classList.remove('dragging');
       if(!ghost)return;
       b.addEventListener('click',stopClick,true);setTimeout(()=>b.removeEventListener('click',stopClick,true),150);
       if(ev.type==='pointerup'&&target&&refs[i]===r)reorder(i,Number(target.dataset.slot))
     }
     function stopClick(ev){ev.preventDefault();ev.stopImmediatePropagation()}
     b.onpointermove=drag;b.onpointerup=b.onpointercancel=b.onlostpointercapture=end
   }
 })
}

function hostedRefs(){
 const host=$('hostedRefs');host.hidden=provider.id!=='wanapi'||!mode.roles.length;
 host.replaceChildren();if(host.hidden)return;
 const files=refs.filter(r=>r.file),missing=files.filter(r=>!r.wanUrl);
 host.textContent='WanAPI needs direct public links. Local files stay in your draft.';
 if(files.length){
   const button=document.createElement('button');button.type='button';
   button.textContent=missing.length?'Link '+missing.length+' local file'+(missing.length===1?'':'s'):'Edit file links';
   button.onclick=linkFiles;host.append(button)
 }
}
function linkFiles(){
 const files=refs.filter(r=>r.file);
 modal('Link local references','<p>Paste a direct public HTTPS link to each matching file. WanAPI reads these links. The originals stay in your draft with their current tags.</p>'+
 files.map((r,i)=>'<label>'+esc(tag(r))+' · '+esc(r.name)+'<input type="url" placeholder="https://…" id="wanUrl'+i+'" value="'+esc(r.wanUrl||'')+'"></label>').join('')+
 '<button class="primary" id="saveLinks">Save links</button>');
 $('saveLinks').onclick=()=>{
   try{
     const links=files.map((r,i)=>{
       const value=$('wanUrl'+i).value.trim();if(!value)return '';
       const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)throw Error('Use a public HTTPS link.');
       return u.href
     });
     files.forEach((r,i)=>{r.wanUrl=links[i]});close();renderRefs()
   }catch(e){warn(e.message)}
 }
}

function renderRefs(){count();hostedRefs();
 window.studioVision?.playground(refs.filter(r=>r.file&&r.kind==='image'&&!r.empty).map(r=>r.file));
 renderCards();
 $('tagTip').hidden=!$('thumbs').querySelector('.insertTag');
 $('pasteRef').hidden=!mode.roles.some(t=>t.kind==='image'&&t.max>0);
 // Separate targets distinguish a source clip from additional references of the same type.
 const uniqueKinds=new Set(mode.roles.map(t=>t.kind)).size===mode.roles.length;
 const uploads=ReferenceDisplay.uploadRoles(mode,refs);
 const mixed=uniqueKinds&&mode.urls&&uploads.length>1;
 const roles=mixed?[...uploads,null]:uploads;
 $('drops').innerHTML=roles.map(t=>t?
   '<button type="button" class="drop '+t.kind+'">'+icon(t.kind==='audio'?'audio-lines':t.kind==='video'?'video':'image-plus')+
   '<span>'+esc(ReferenceDisplay.attachmentName(t,mode.roles))+'</span><small>'+refs.filter(r=>!r.empty&&r.role===t.id).length+' / '+(t.multiple===false?1:t.max)+'</small></button>':
   '<button type="button" class="drop mixed">'+icon('cloud-upload')+'<span>Drop files here or <strong>browse</strong></span></button>').join('');
 all('#drops .drop').forEach((b,i)=>{
   if(roles[i]?.kind==='image')b.pasteRole=roles[i];
   b.onclick=()=>pick(roles[i]);
   b.ondragover=e=>{e.preventDefault();b.classList.add('over')};
   b.ondragleave=()=>b.classList.remove('over');
   b.ondrop=e=>{e.preventDefault();b.classList.remove('over');addFiles([...e.dataTransfer.files],roles[i])}
 });estimate()
}
let activeSlot,pickerMode,insertSelection;
function pick(role,slot,selection){
 if(role?.urlOnly)return $('urlBtn').click();
 const field=$('file');
 pickerMode=mode;activeSlot=slot;activeRole=role;insertSelection=selection;
 const mime={image:'image/png,image/jpeg,image/webp',video:'video/mp4,video/quicktime',audio:'audio/wav,audio/mpeg'};
 const kinds=role?[role.kind]:[...new Set(ReferenceDisplay.uploadRoles(mode,refs).map(t=>t.kind))];
 field.accept=provider.custom||['openai','sogni'].includes(provider.id)?'.jpg,.jpeg,.png,.webp,'+mime.image:
   kinds.map(k=>formats[k]+','+mime[k]).join(',');
 field.multiple=!role||role.multiple!==false&&role.max>1&&slot===undefined;
 field.click()
}
$('file').onchange=e=>{
 const files=[...e.target.files];e.target.value='';
 if(pickerMode!==mode||busy)return notify('The editor changed. Please add the file again.');
 addFiles(files,activeRole,activeSlot,insertSelection)
};
function checkRole(t){if(!t)throw Error('Choose a supported image, video or audio format.');if(refs.filter(x=>!x.empty&&x.role===t.id).length>=(t.multiple===false?1:t.max))throw Error('Limit reached for '+t.name+'.')}
async function addFiles(files,role,slot,selection){
 draft.importing(1);
 try{
   const videos=[],added=await importFiles(files,role,slot,videos);
   // Only the prompt's explicit insertion action edits prose. A replacement
   // already has a reserved number, so never duplicate its existing mention.
   if(selection&&selection.mode===mode&&selection.text===$('prompt').value&&!busy){
     let range=selection;
     for(const r of added)if(refs.includes(r)){
       insertReferenceAt(r,range);range=null
     }
   }
   for(const ref of videos)void globalThis.studioVideoShots?.analyze(ref)
 }finally{draft.importing(-1)}
}
async function importFiles(files,role,slot,videos){
 const at=mode,added=[];
 for(const f of files){
 let preview;
 try{
 const ext='.'+f.name.split('.').pop().toLowerCase(),kind=Object.keys(formats).find(k=>formats[k].split(',').includes(ext)),t=role||mode.roles.find(x=>x.kind===kind);
 if(t?.urlOnly)throw Error('Use Add URL for this reference.');
 if((provider.custom||['openai','sogni'].includes(provider.id))&&(kind!=='image'||ext==='.bmp'))throw Error('Choose a PNG, JPG or WebP image.');
 checkRole(t);if(kind!==t.kind)throw Error('Choose a matching '+t.kind+' file.');
 const cap=t.maxBytes?t.maxBytes/1024**2:kind==='image'?20:kind==='audio'?15:model.id==='wan-animate'?200:100;if(f.size>cap*1024**2)throw Error('Maximum file size is '+cap+' MB.');
 preview=URL.createObjectURL(f);let seconds,width,height;
 if(kind==='image'&&provider.id==='sogni'&&model.isUpscale){
   const img=new Image();img.src=preview;
   try{await img.decode();width=img.naturalWidth;height=img.naturalHeight}catch{}
 }
 if(kind!=='image'){
 const media=document.createElement(kind);media.preload='metadata';seconds=await new Promise((resolve,reject)=>{media.onloadedmetadata=()=>resolve(media.duration);media.onerror=()=>reject(Error('Cannot read the media duration. Try an MP4 or a URL.'));media.src=preview});
 if(!Number.isFinite(seconds)||seconds<=0)throw Error('Cannot determine the duration.');
 if((provider.id==='wanapi'?!model.wanFamily:model.nativeTags||model.id.startsWith('wan-3'))&&(seconds<1||seconds>15))throw Error('Reference clips must be 1–15 seconds.')
 }
 if(at!==mode||busy)throw Error('The editor changed. Please add the file again.');
 checkRole(t);
 const ref={role:t.id,kind,file:f,name:f.name,preview,seconds,width,height,mime:f.type||({'.mov':'video/quicktime','.mp4':'video/mp4','.wav':'audio/wav','.mp3':'audio/mpeg','.jpg':'image/jpeg'})[ext]||'image/'+ext.slice(1)};
 const replacing=refs.some(r=>r.empty&&r.kind===kind&&r.role===t.id);
 addMedia(ref,slot);if(!replacing)added.push(ref);
 if(kind==='video')videos.push(ref);
 preview=null;slot=undefined;draft.save()
 if(kind==='image')window.studioVision?.imported(f)
 }catch(e){if(preview)URL.revokeObjectURL(preview);notify(f.name+' · '+e.message)}
 }
 renderRefs();return added
}
function insertReferenceAt(r,selection){
 if(selection)$('prompt').setSelectionRange(selection.start,selection.end);
 insert(r)
}
$('insert').onclick=()=>{
 const media=refs.filter(r=>!r.empty&&formats[r.kind]),roles=ReferenceDisplay.uploadRoles(mode,refs),p=$('prompt');
 if(!media.length&&!roles.length)return $('urlBtn').click();
 const selection={mode,text:p.value,start:p.selectionStart,end:p.selectionEnd};
 modal('Insert reference','<div id="pickRefs"></div><div id="pickUploads"></div>');
 for(const r of media){
   const b=document.createElement('button'),label=document.createElement('b'),name=document.createElement('small');
   b.type='button';b.className='reference '+r.kind;
   label.textContent=tag(r);name.translate=false;name.textContent=r.name;
   b.append(ReferenceDisplay.thumbnail(r),label,name);
   b.onclick=()=>{close();insertReferenceAt(r,selection)};
   $('pickRefs').append(b)
 }
 for(const t of roles){
   const b=document.createElement('button');b.type='button';b.className='secondary '+t.kind;
   b.innerHTML=icon('plus')+esc(ReferenceDisplay.attachmentName(t,mode.roles));
   b.onclick=()=>{close();pick(t,undefined,selection)};
   $('pickUploads').append(b)
 }
};
function addReferenceURL(t,u,seconds,slot,info){
 checkRole(t);
 if(!formats[t.kind]&&refs.some(r=>!formats[r.kind]))throw Error('Use one document or web page at a time.');
 const ref={role:t.id,kind:t.kind,name:u.hostname,url:u.href,seconds,...info};
 if(ref.linkPreview)ref.preview=u.href;
 addMedia(ref,slot);renderRefs()
}
$('urlBtn').onclick=()=>{
 const roles=[...mode.roles];if(mode.urls&&mode.documents!==false)roles.push({id:'document',name:'Document',kind:'document',max:1});if(mode.urls&&mode.links!==false)roles.push({id:'page',name:'Web page',kind:'page',max:1});
 modal('Add a reference URL','<label>Reference type<select id="role">'+roles.map((t,i)=>opt(i,t.name)).join('')+'</select></label><label>Public link<input id="url" type="url" placeholder="https://…"></label><label id="secLabel" hidden>Length in seconds<input id="sec" type="number" min="0.01" step="any"></label><button class="primary" id="addLink">Add reference</button>');
 const chosen=()=>roles[+$('role').value];$('role').onchange=()=>{$('secLabel').hidden=!['video','audio'].includes(chosen().kind)};$('role').onchange();
 $('addLink').onclick=()=>{try{
   const seconds=$('secLabel').hidden?undefined:+$('sec').value;
   if(seconds!==undefined&&!(seconds>0))throw Error('Enter the clip length.');
   addReferenceURL(chosen(),ReferencePaste.publicURL($('url').value),seconds);close()
 }catch(e){warn(e.message)}}
};
function choosePasteRole(roles){
 return new Promise(resolve=>{
   let chosen;
   modal('Paste into References','<p>Where should the image go?</p>'+roles.map((r,i)=>
     '<button type="button" class="secondary" data-paste-role="'+i+'">'+esc(r.name)+'</button>').join(''));
   $('dialog').addEventListener('close',()=>resolve(chosen),{once:true});
   all('[data-paste-role]').forEach((button,i)=>button.onclick=()=>{chosen=roles[i];close()})
 })
}
function canPasteReference(){
 return !document.body.classList.contains('labActive')&&mode&&!busy&&!$('editor').inert&&!$('dialog').open&&!$('viewer').open&&!$('visionModal')?.open&&!$('pasteRef').disabled
}
async function pasteReferences(data,target){
 if(!canPasteReference())return;
 const at=mode,roles=ReferencePaste.roles(at,refs);
 if(!roles.length)return notify($('pasteRef').hidden?'This mode does not accept image references.':'All image slots are full.');
 const empty=target?.pasteSlot;
 const selected=target?.pasteRole||roles.find(t=>t.id===empty?.role);
 const current=()=>mode===at&&!busy&&!$('editor').inert&&!$('dialog').open&&!$('viewer').open;
 $('pasteRef').disabled=true;draft.importing(1);
 try{
   const item=data||await ReferencePaste.read(navigator.clipboard);
   if(!item)return notify('Copy an image or direct HTTPS image link first.');
   if(!current())return notify('The editor changed. Paste again.');
   const role=selected||(roles.length===1?roles[0]:await choosePasteRole(roles));
   if(!role)return;
   checkRole(role);
   const files=item.files?.map(ReferencePaste.imageFile);
   const url=files?null:ReferencePaste.publicURL(item.url);
   const info=url?await ReferencePaste.imageInfo(url):null;
   if(!current()||(empty&&!refs.includes(empty)))return notify('The editor changed. Paste again.');
   const slot=empty?refs.indexOf(empty):undefined;
   const before=refs.filter(r=>!r.empty).length;
   if(files)await addFiles(files,role,slot);
   else addReferenceURL(role,url,undefined,slot,info);
   const added=refs.filter(r=>!r.empty).length-before;
   if(added===(files?.length||1))notify(added===1?'Image added to References':added+' images added to References')
 }catch(e){notify(e.message||'Could not paste the image. Try Ctrl+V in References.')}
 finally{draft.importing(-1);$('pasteRef').disabled=false}
}
$('pasteRef').onclick=()=>pasteReferences();
document.addEventListener('paste',e=>{
 if(!canPasteReference())return;
 const item=ReferencePaste.fromEvent(e);
 if(!item)return;
 e.preventDefault();pasteReferences(item,e.target.closest?.('button'))
});
const scenes=[
 ['Above the clouds','A lone hiker stands on a rocky ridge above a misty valley. The camera slowly pushes forward as golden light breaks through drifting clouds, revealing layers of distant mountains.','Slow push-in','Golden hour','Cinematic'],
 ['Midnight passage','Glide down an empty city street after midnight. Violet and cyan signs flicker in the rain, their reflections stretching across the wet pavement as the camera moves past.','Tracking shot','Neon','Night'],
 ['Still waters','Follow a wooden boat across a clear alpine lake. The oars ripple the turquoise water as the camera rises slowly to reveal sunlit cliffs.','Aerial reveal','Daylight','Travel'],
 ['Coastal colors','Track the coastline beneath a pastel hillside village. Small waves wash against the rocks as warm afternoon light moves across the painted houses.','Wide shot','Afternoon','Coastal'],
 ['The night sky','Hold a wide, steady view of a snow-capped mountain. The Milky Way rotates slowly overhead, bright stars tracing the sky as dawn begins to glow on the horizon.','Time-lapse','Starlight','Wide shot']
];
// Lab drafts keep their source first, before the character, wardrobe and scene
// images. Share the editor's local URL until that file is released.
let labSource=null;
function previewDraftSource(batch){
 const ref=draftRefs[0];
 labSource=batch&&ref?.file&&ref.preview&&!ref.empty&&['image','video'].includes(ref.kind)?{ref,batch}:null;
 if(!labSource)return example(scene);
 showDraftSource()
}
function showDraftSource(){
 if(!labSource)return;
 const {ref,batch}=labSource,video=ref.kind==='video';
 cameraFlow.clear();focusJob=null;
 const screen=$('screen'),caption=$('caption'),media=document.createElement(video?'video':'img');
 media.id='labSourceMedia';
 if(video){
   media.controls=true;media.muted=true;media.playsInline=true;media.preload='metadata';
   media.onloadedmetadata=()=>{
     if(media.isConnected&&media.paused&&!media.currentTime&&media.duration>0)
       media.currentTime=Math.min(.01,media.duration/2)
   }
 }else media.alt='Reference image';
 const badge=document.createElement('div');
 badge.className='badge';badge.style.cssText='position:absolute;top:12px;left:12px;pointer-events:none';
 badge.innerHTML=icon(video?'video':'image')+' SOURCE REFERENCE';
 screen.replaceChildren(media,badge);
 const title=(video?'Reference video':'Reference image')+(batch.total>1?' · '+batch.index+' of '+batch.total:'');
 caption.innerHTML='<div class="line"><h2>'+esc(title)+'</h2><button id="examples" type="button">Examples</button></div>'+
   '<p translate="no">'+esc(ref.name||ref.file.name||'')+'</p><p>Generate this draft to see the result here.</p>';
 $('examples').onclick=()=>example(scene);
 media.onerror=()=>{
   if(!media.isConnected)return;
   const message=document.createElement('div');message.className='state';
   message.textContent='This browser could not preview the reference. The file is still in your draft.';
   media.replaceWith(message);message.id='labSourceMedia'
 };
 media.src=ref.preview
}
function example(n=0){
 cameraFlow.clear();
 scene=(n+scenes.length)%scenes.length;focusJob=null;
 const [name,prompt,...tags]=scenes[scene];
 $('screen').innerHTML='<img class="still" src="scene'+scene+'.jpg" alt="'+name+'"><div class="shade"><div class="badge">'+icon('image')+' EXAMPLE FRAME</div><div class="line"><h3>'+name+'</h3><div class="arrows"><button id="prev" aria-label="Previous example">'+icon('chevron-left')+'</button><button id="next" aria-label="Next example">'+icon('chevron-right')+'</button></div></div></div>';
 $('prev').onclick=()=>example(scene-1);$('next').onclick=()=>example(scene+1);
 $('caption').innerHTML='<div class="strip">'+scenes.map((s,i)=>'<button title="'+s[0]+'" class="'+(i===scene?'chosen':'')+'"><img src="scene'+i+'.jpg" alt="'+s[0]+'"></button>').join('')+'</div><div class="line"><h2>Example prompt</h2><button id="use">Use prompt '+icon('arrow-up-right')+'</button></div><p>'+esc(prompt)+'</p><div class="tags">'+tags.map(t=>'<span>'+t+'</span>').join('')+'</div>';
 all('.strip button').forEach((b,i)=>b.onclick=()=>example(i));
 if(labSource){
   const back=document.createElement('button');
   back.id='labSourceBack';back.type='button';back.className='secondary';
   back.textContent='Back to reference';back.onclick=showDraftSource;
   $('caption').prepend(back)
 }
 $('use').onclick=()=>{if(!model.promptMax)changeModel(provider.models[0].id);$('prompt').value=prompt;count();$('prompt').focus()}
}
// Keep the editor and its object URLs intact while a separate player is open.
function openAudio(ref){
 const dialog=$('viewer');
 if(!ref.preview||dialog.open)return;
 const media=document.createElement('audio');
 media.controls=true;media.preload='metadata';media.setAttribute('aria-label',ref.name);
 $('viewerStatus').textContent='';
 media.onerror=()=>{if(media.isConnected){media.hidden=true;$('viewerStatus').textContent='Preview unavailable. Check the file or original link.'}};
 $('viewerMedia').replaceChildren(media);dialog.showModal();media.src=ref.preview
}
function openViewer(source){
 const dialog=$('viewer'),host=$('viewerMedia'),status=$('viewerStatus');
 if(!source||dialog.open)return;
 const video=source.tagName==='VIDEO',media=document.createElement(video?'video':'img');
 const start=video?source.currentTime:0;
 status.textContent='Loading preview…';
 function fit(){
   const w=video?media.videoWidth:media.naturalWidth,h=video?media.videoHeight:media.naturalHeight;
   if(!w||!h||!media.isConnected)return;
   media.style.width='min(94vw, '+(86*w/h)+'dvh)';
   status.textContent=''
 }
 media.onerror=()=>{if(media.isConnected){media.hidden=true;status.textContent='Preview unavailable. Check the file or original link.'}};
 if(video){
   source.pause();media.controls=true;media.playsInline=true;
   media.onloadedmetadata=()=>{fit();if(start>0&&start<media.duration)media.currentTime=start};
 }else{media.alt=source.alt||'Image preview';media.onload=fit}
 host.replaceChildren(media);dialog.showModal();
 media.src=source.currentSrc||source.src;
 if(video)media.play().catch(()=>{}); // Native controls remain available if autoplay is blocked.
}
$('dismissViewer').onclick=()=>$('viewer').close();
$('viewer').onclick=e=>{if(e.target===$('viewer'))$('viewer').close()};
$('viewer').onclose=()=>{
 const host=$('viewerMedia'),player=host.querySelector('video,audio');
 host.replaceChildren();
 if(player){player.pause();player.removeAttribute('src');player.load()}
};
function expandScreen(){
 const media=$('screen').querySelector('img,video');
 if(media)openViewer(media);
 else if(document.fullscreenElement)document.exitFullscreen();
 else $('screen').requestFullscreen()
}
$('expand').onclick=expandScreen;
$('screen').onclick=e=>{
 if(e.target.closest('button,a')||!$('screen').querySelector('img,video'))return;
 if(usesPlayerControls(e))return;
 e.preventDefault();expandScreen()
};
function usesPlayerControls(e){
 // Native video controls share the video's event target in Chromium.
 return e.target.tagName==='VIDEO'&&e.target.controls&&e.clientY>=e.target.getBoundingClientRect().bottom-56
}
function enableListPreview(media){
 media.tabIndex=0;media.title='Open large preview';media.setAttribute('aria-haspopup','dialog');
 if(media.tagName==='IMG')media.setAttribute('role','button');
 media.onclick=e=>{if(!usesPlayerControls(e)){e.preventDefault();openViewer(media)}};
 media.onkeydown=e=>{if(e.key==='Enter'||(e.key===' '&&media.tagName==='IMG')){e.preventDefault();openViewer(media)}}
}
let tab='preview',listVersion=0;
const cameraFlow=createCameraFlow({host:$('cameraFlow'),pending:$('cameraPending'),post,showJob,owner,output:s=>modelFor(s)?.output});
const listUrls=new Set(),archiving=new Set();
function redraw(item){
 if(tab!=='preview')switchTab(tab);
 else if(item===focusJob)showJob(item)
}
async function archiveResult(item,force=false,offer=true){
 if(item.text&&!item.url)return;
 if(!item.id||item.state!=='succeeded'||archiving.has(item.uid))return;
 archiving.add(item.uid);
 const task={provider:owner(item.settings),model:item.settings.model,id:item.id,count:item.urls?.length||1};
 try{
   let result=await post('archive-check',task);
   if((!result.url||result.complete===false)&&(connected||force||task.provider!==provider.id))result=await post('archive',task);
   if(result.urls)item.localUrls=result.urls;
   if(result.url)item.localUrl=result.url;
   if(result.complete===false&&result.urls.some(Boolean))throw Error('Some images could not be saved. Retry in History to save the missing images.');
   if(!result.url)throw Error('Reconnect your API key to save the result.');
   item.archiveError='';
 }catch(e){item.archiveError=e.message||'Could not save the result.'}
 finally{
   archiving.delete(item.uid);
   try{await mediaHistory.save(item)}catch{notify('History update failed. Check browser storage.')}
   redraw(item)
   if(offer&&item.localUrl&&(tab!=='preview'||item!==focusJob))cameraFlow.offer(item)
 }
}
async function recoverOutputs(){
 for(const j of historyItems.slice()){
   const missingLayers=owner(j.settings)==='sogni'&&j.urls?.length>1&&j.urls.some((_,i)=>!j.localUrls?.[i]);
   if(j.state==='succeeded'&&(!j.localUrl||missingLayers)&&!j.archiveError&&historyItems.includes(j))await archiveResult(j,false,false)
 }
}
async function drawSources(item,slot,version){
 if(!item.snapshotKey||!item.refCount)return;
 try{
   const data=await mediaHistory.load(item);
   if(version!==listVersion||!slot.isConnected)return;
   for(const r of data.refs.filter(r=>!r.empty)){
     const box=document.createElement('span');box.title=r.name||r.kind;
     if(r.file&&['image','video'].includes(r.kind)){
       const media=document.createElement(r.kind==='image'?'img':'video');
       const url=URL.createObjectURL(r.file);listUrls.add(url);media.src=url;
       if(r.kind==='video'){media.muted=true;media.preload='metadata';media.playsInline=true}
       else media.alt=r.name;
       box.append(media);enableListPreview(media)
     }else box.innerHTML=icon(r.kind==='audio'?'audio-lines':'link-2');
     slot.append(box)
   }
 }catch{slot.textContent='Saved references unavailable'}
}
function saveHistoryPreset(item){
 const info=item.snapshotKey?'Keeps the original prompt, settings and all saved references in order.':'This older entry has no saved references. Only its prompt and settings can be restored.';
 modal('Save as preset','<label>Preset name<input id="presetName" maxlength="72"></label><p>'+info+(item.localUrl?' The saved result stays available as a preview.':'')+'</p><div class="actions"><button id="cancelPreset">Cancel</button><button class="primary" id="store">Save preset</button></div>');
 const name=$('presetName'),save=$('store');
 name.value=(item.name||'My preset').slice(0,72);name.select();
 name.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)save.click()};
 $('cancelPreset').onclick=close;
 save.onclick=async()=>{
   if(!name.value.trim())return warn('Enter a name for this preset.');
   save.disabled=true;
   try{
     const preset=await mediaHistory.presetFrom(item,name.value.trim());
     presets.unshift(preset);
     if(save.isConnected)close();
     if(tab==='presets')switchTab(tab);
     notify('Preset saved. Open it from Presets.')
   }catch(e){if(save.isConnected){warn(e.message||'Could not save this preset.');save.disabled=false}}
 }
}
// Each paid request creates one job, even when a single request yields
// multiple images. Keep its own estimate or hold separate from final usage.
function podJobQuote(total,requests){
 const estimatedUsd=Number.isFinite(total.perRequestUsd)?total.perRequestUsd:Number((total.usd/requests).toFixed(8));
 return {estimatedUsd,preDeduct:total.preDeduct===true}
}
function jobCost(item){
 if(owner(item.settings)!=='apipod')return '';
 const parts=[];
 if(item.state==='succeeded')parts.push(Number.isFinite(item.costUsd)?'APIPod reported '+dollars(item.costUsd):'Final cost unavailable');
 if(Number.isFinite(item.estimatedUsd))parts.push((item.preDeduct?'Temporary hold ':'Estimated ')+dollars(item.estimatedUsd));
 if(item.state==='running')parts.push('Final cost pending');
 if(item.state==='failed')parts.push('Final cost unavailable');
 return parts.length?'<p class="jobCost">'+esc(parts.join(' · '))+'</p>':''
}
function canCheckResult(j){
 return j.state==='failed'&&!!j.id&&!!j.settings.model&&!j.localUrl
}
function taskTimedOut(j){
 return j.state==='failed'&&/timed?[\s_-]*out/i.test(j.error||'')
}
function failureTitle(j){
 if(!j.id)return 'No task ID returned';
 return taskTimedOut(j)?providerTitle(j.settings)+' timed out':'Generation failed'
}
function resultCheckButton(j){
 const button=document.createElement('button');
 button.type='button';
 const checking=polling.has(j.uid);
 button.disabled=checking||!canCheckResult(j);
 button.textContent=checking?'Checking…':'Check result';
 button.title=canCheckResult(j)?'Look up the original '+providerTitle(j.settings)+' task without starting another generation':
   'No task ID is available for a status check.';
 button.onclick=()=>track(j,true);
 return button
}
function switchTab(t){
 const version=++listVersion;
 for(const url of listUrls)URL.revokeObjectURL(url);listUrls.clear();
 tab=t;all('[data-tab]').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));$('list').hidden=tab==='preview';$('expand').hidden=$('preview').hidden=tab!=='preview';$('list').replaceChildren();if(tab==='preview')return;
 const jobs=tab==='history',items=jobs?historyItems:presets;
 if(!items.length){
   $('list').innerHTML='<div class="state">'+icon(jobs?'history':'bookmark')+'<h2>'+(jobs?'No generations yet':'No saved presets')+'</h2><p>'+(jobs?'Generated media, prompts and reference files will appear here.':'Save a prompt with its reference files and settings to use it again.')+'</p></div>';return
 }
 for(const item of items){
   const row=document.createElement('article'),s=item.settings;
   const state=jobs?(item.text&&!item.url?'Saved in History':item.localUrl?'Saved on PC':item.state==='succeeded'?(item.archiveError?'Original link only':'Saving result…'):item.state):'Preset';
   const desc=[providerTitle(s),owner(s)==='openai'&&s.resolution==='Custom'?s.options.openaiWidth+' × '+s.options.openaiHeight+' px':[s.ratio,s.resolution].filter(Boolean).join(' · '),s.duration===-1?'Smart':s.duration?s.duration+'s':'',item.snapshotKey?(item.refCount+' references'):'Older entry · no saved inputs'].filter(Boolean).join(' · ');
   const result=jobs?item:item.result;
   const visual=result?.localUrl?(modelFor(s)?.output==='image'?'<img class="result-still" alt="Generated result" src="'+esc(result.localUrl)+'">':'<video class="result-still" muted controls preload="metadata" playsinline src="'+esc(result.localUrl)+'"></video>'):'';
   row.innerHTML='<div class="line"><b>'+esc(item.name)+'</b><small>'+esc(state)+'</small></div>'+(jobs?jobCost(item):'')+visual+'<p>'+esc(s.prompt?.slice(0,165)||s.mode)+'</p><small>'+esc(desc)+'</small><div class="archive-refs"></div><small>'+esc(new Date(item.time).toLocaleString())+'</small><div class="actions">'+(jobs?'<button data-view>View result</button>':'')+(item.archiveError?'<button data-retry>Retry local save</button>':'')+'<button data-load>Open as draft</button>'+(item.state==='running'||archiving.has(item.uid)?'':'<button aria-label="Remove from this browser" data-delete>'+icon('trash-2')+'</button>')+'</div>';
   $('list').append(row);drawSources(item,row.querySelector('.archive-refs'),version);
   if(visual)enableListPreview(row.querySelector('.result-still'));
   if(jobs){
     row.querySelector('[data-view]').onclick=()=>showJob(item);
     const cameraAction=cameraFlow.historyButton(item);
     if(cameraAction)row.querySelector('[data-view]').after(cameraAction);
     if(item.state==='failed'){
       row.querySelector('.line small').textContent=failureTitle(item);
       row.querySelector('[data-view]').after(resultCheckButton(item))
     }
     const save=document.createElement('button');
     save.type='button';save.dataset.savePreset='';save.innerHTML=icon('bookmark-plus')+'Save as preset';
     save.onclick=()=>saveHistoryPreset(item);
     row.querySelector('[data-load]').before(save)
   }
   if(item.archiveError)row.querySelector('[data-retry]').onclick=()=>archiveResult(item,true);
   row.querySelector('[data-load]').onclick=()=>draft.fromHistory(item.name,()=>mediaHistory.load(item));
   const remove=row.querySelector('[data-delete]');
   if(remove&&location.protocol==='https:'&&(result?.localUrl||result?.localUrls?.some(Boolean)))remove.hidden=true;
   if(remove)remove.onclick=()=>{
     modal('Remove saved entry?','<p>API Central removes media only when no other saved entry uses it. Drafts and exported files stay intact.</p><div class="actions"><button id="keepEntry" class="secondary">Cancel</button><button class="danger secondary" id="removeEntry">Remove entry</button></div>');
     $('keepEntry').onclick=close;
     $('removeEntry').onclick=async()=>{
       try{
         if(archiving.has(item.uid))throw Error('Wait until the local save finishes.');
         if(polling.has(item.uid))throw Error('Wait until the status check finishes.');
         if((result?.localUrl||result?.localUrls?.some(Boolean))&&!await mediaHistory.sharesResult(item))await post('archive-delete',{provider:owner(s),id:result.id,model:s.model,count:result.urls?.length||result.count||1});
         await mediaHistory.remove(item);
         cameraFlow.forget(item);
         const i=items.indexOf(item);if(i!==-1)items.splice(i,1);
         if(jobs&&provider.id==='apipod')void estimate();
         if(focusJob===item)example(scene);close();switchTab(tab)
       }catch(e){warn(e.message)}
     }
   }
 }
}
all('[data-tab]').forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));
$('save').onclick=()=>{
 modal('Save preset','<label>Preset name<input id="presetName" maxlength="72" placeholder="My camera setup"></label><p>Save an independent copy of the prompt, reference files and settings in this browser.</p><button class="primary" id="store">Save preset</button>');
 $('store').onclick=async e=>{
   const btn=e.currentTarget;btn.disabled=true;let snap;
   try{
     const name=$('presetName').value.trim()||model.name;
     const data=captureEditor();snap=await mediaHistory.snapshot(data);
     const item={uid:crypto.randomUUID(),group:'presets',time:Date.now(),settings:data.settings,name,...snap};
     await mediaHistory.save(item,true);presets.unshift(item);close();switchTab('presets')
   }catch{if(snap)await mediaHistory.remove(snap).catch(()=>{});if($('warning'))warn('Could not save the preset. Check available browser storage.')}finally{btn.disabled=false}
 }
};
function showJob(j,reviewCamera=false){
 focusJob=j;switchTab('preview');
 cameraFlow.show(j,0,j.urls?.length>1?(j.settings.mode==='layers'?'base image':'image 1'):'',reviewCamera);
 const video=modelFor(j.settings)?.output!=='image',url=j.state==='succeeded'?(j.localUrl||j.url):'';
 $('screen').innerHTML=j.state==='succeeded'?(video?'<video controls playsinline src="'+esc(url)+'"></video>':'<img src="'+esc(url)+'" alt="Generated image">'):'<div class="state">'+(j.state==='running'?'<i class="spin">'+icon('loader-circle')+'</i>':icon('triangle-alert'))+'<h2>'+(j.state==='running'?'Generating '+(video?'video':'image')+'…':'Generation failed')+'</h2><p>'+esc(j.error||j.note||'You can track this task in History.')+'</p></div>';
 $('caption').innerHTML='<div class="line"><h2>'+esc(j.name)+'</h2><button id="examples">Examples</button></div>'+jobCost(j)+'<p>'+esc(j.settings.prompt)+'</p><p>'+esc(j.id)+'</p>'+(url?'<br><a class="secondary" target="_blank" rel="noreferrer" href="'+esc(url)+'" download>'+icon('download')+'Open / save original</a><p>'+esc(j.localUrl?'Saved on this PC.':j.archiveError?'Local save failed. The original link may expire. Retry in History.':'Saving a local copy…')+'</p>':'');
 if(j.state==='failed'){
   $('screen').querySelector('h2').textContent=failureTitle(j);
   const actions=document.createElement('div'),check=resultCheckButton(j),hint=document.createElement('p');
   actions.className='actions resultRecovery';
   check.className='secondary';actions.append(check);
   const load=document.createElement('button');
   load.type='button';load.textContent='Open as draft';
   load.onclick=()=>draft.fromHistory(j.name,()=>mediaHistory.load(j));
   actions.append(load);
   hint.textContent=canCheckResult(j)?'Check result looks up the original task. It won’t start another generation.':
     'Check '+providerTitle(j.settings)+' history before trying again. A new generation may be billed separately.';
   $('caption').querySelector('.line').after(actions,hint)
 }
 if(j.text&&!url){const pre=document.createElement('pre');pre.className='textResult';pre.textContent=j.text;$('screen').replaceChildren(pre)}
 if(j.urls?.length>1&&owner(j.settings)==='sogni'){
   const group=document.createElement('div'),layers=j.settings.mode==='layers';
   group.style.cssText='display:grid;gap:8px;margin-top:14px;max-height:350px;overflow:auto';
   if(j.archiveError)$('caption').querySelector('p:last-of-type').textContent=j.archiveError;
   for(const [i,remote] of j.urls.entries()){
     const layer=layers&&i>0?j.layers?.[i-1]:null,local=j.localUrls?.[i]||(!i&&j.localUrl);
     const row=document.createElement('div'),preview=document.createElement('button'),download=document.createElement('a');
     row.className='line';preview.style.cssText='min-width:0;overflow-wrap:anywhere;text-align:left';
     const name=layers?(i?'Layer '+i+(layer?.name?' · '+layer.name:''):'Base image'):'Image '+(i+1);
     preview.textContent=name;preview.title=layer?.description||'Preview '+name;
     preview.onclick=()=>{const img=document.createElement('img');img.src=local||remote;img.alt=name;$('screen').replaceChildren(img);cameraFlow.show(j,i,layers?(i?'layer '+i:'base image'):'image '+(i+1))};
     download.href=local||remote;download.target='_blank';download.rel='noreferrer';download.className='secondary';
     download.textContent=local?'Save':'Original';
     if(local)download.download=(layers?(i?'layer-'+i:'base'):'image-'+(i+1))+'.'+local.split('.').at(-1);
     row.append(preview,download);group.append(row)
   }
   $('caption').append(group)
 }else if(j.urls?.length>1)for(const [i,u] of j.urls.entries()){const a=document.createElement('a');a.href=u;a.target='_blank';a.rel='noreferrer';a.className='secondary';a.textContent='Original '+(i+1);$('caption').append(a)}
 if(owner(j.settings)==='openai'&&j.state==='succeeded'&&$('screen').querySelector('img')){
   const photo=$('screen').querySelector('img'),note=document.createElement('p');
   $('caption').append(note);
   const displaySize=()=>{
     if(!photo.naturalWidth)return;
     const s=j.settings;
     const expected=s.resolution==='Custom'?s.options.openaiWidth+'x'+s.options.openaiHeight:
       modelFor(s)?.sizes?.[s.ratio]?.[modelFor(s).resolutions.indexOf(s.resolution)];
     const actual=photo.naturalWidth+'x'+photo.naturalHeight;
     note.textContent='Image size · '+actual.replace('x',' × ')+' px';
     if(expected&&expected!==actual){
       note.textContent+=' · Requested '+expected.replace('x',' × ')+' px';
       note.className='sizeMismatch'
     }
   };
   if(photo.complete)displaySize();else photo.addEventListener('load',displaySize,{once:true})
 }
 if(Number.isFinite(j.usageUsd)&&owner(j.settings)==='openai'){
   const note=document.createElement('p');
   note.textContent='OpenAI usage at standard rates · '+dollars(j.usageUsd)+' before credits or discounts';
   $('caption').append(note)
 }
 $('examples').onclick=()=>example(scene)
}


function updateJob(j,update){
 Object.assign(j,{error:'',url:'',urls:[]},update,{note:''});
 // A pending cost can be a reservation. Never inherit it when a final
 // status has no reported charge, including when resuming an older job.
 if(owner(j.settings)==='apipod'&&(j.state!=='succeeded'||!Number.isFinite(update.costUsd)))delete j.costUsd
}
const polling=new Set();
async function track(j,recheck=false){
 if(polling.has(j.uid))return;
 if(recheck){
   if(!canCheckResult(j)||!historyItems.includes(j))return
 }else if(j.state!=='running'||(owner(j.settings)===provider.id&&!connected))return;
 polling.add(j.uid);
 try{
   if(recheck)redraw(j);
   const update=await post('status',{provider:owner(j.settings),model:j.settings.model,id:j.id});
   if(recheck&&(!historyItems.includes(j)||!canCheckResult(j)))return;
   const name=providerTitle(j.settings);
   if(update.id!==j.id)throw Error(name+' returned a different task ID.');
   updateJob(j,update);
   if(recheck)notify(name+(j.state==='succeeded'?' returned the original result.':
     j.state==='running'?' is still processing the original task.':
     taskTimedOut(j)?' still reports a timeout. No result is available.':' still reports a failed task. No result is available.'));
   try{await mediaHistory.save(j)}catch{notify('History update failed. Check browser storage.')}
   if(j.state==='succeeded')archiveResult(j)
 }catch(e){
   if(recheck)notify('Could not check this task. '+e.message);
   else j.note=/timed?[\s_-]*out/i.test(e.message)?'Status check timed out. Checking the same task again shortly.':'Checking again shortly. '+e.message
 }finally{
   polling.delete(j.uid);
   if(focusJob===j&&tab==='preview')showJob(j);else if(tab==='history')switchTab(tab)
 }
 if(recheck&&j.state==='failed')return;
 if(j.state==='running')setTimeout(()=>track(j),j.note?18000:6500);
 else if(connected&&provider.id===owner(j.settings)&&provider.id!=='openai')refresh(j.state==='succeeded'?'completed':'failed')
}
function resume(){recoverOutputs();historyItems.filter(j=>j.state==='running').forEach(j=>track(j))}
function referenceReview(active,labels){
 if(!labels?.length||!tagsEnabled())return '';
 const rows=active.map((r,i)=>{
   let name=r.name;
   if(!r.file&&r.url)try{name=decodeURIComponent(new URL(r.url).pathname.split('/').pop())||name}catch{}
   return '<li><span class="reviewThumb"></span><b class="'+r.kind+'" translate="no">'+esc(tag(r))+'</b><span class="reviewName" translate="no">'+esc(name)+'</span><span class="reviewWire" translate="no">→ '+esc(labels[i])+'</span></li>'
 });
 return '<div class="refReview"><strong>References in this request</strong><ol>'+rows.join('')+'</ol></div>'
}
$('editor').onsubmit=async e=>{
 e.preventDefault();if(busy)return;
 if(globalThis.studioVideoShots?.pending())return notify('Wait for video analysis to finish.');
 if(provider.id==='openai'&&!$('customSize').hidden&&!$('pixelError').hidden)return notify($('pixelError').textContent);
 if(!$('promptBlock').hidden&&mentions.missing())return notify('Check the missing reference '+mentions.missing()+' before generating.');
 if(provider.id==='wanapi'&&refs.some(r=>r.file&&!r.wanUrl))return linkFiles();
 if(!connected)return account();
 if(provider.id==='sogni'&&needsSogniConsent()&&wallet?.consentAccepted===false)return notify('Complete the Sogni model agreement, then refresh access.');
 if(!price||price.offline){$('cost').click();return}
 const snapshot=input(),total=price;
 if(quotedSettings!==priceSettings(snapshot)){
   void estimate();return notify('Settings changed. Review the updated estimate before generating.')
 }
 if(snapshot.provider==='openai'){
   const sizes=refs.filter(r=>!r.empty&&r.file).map(r=>r.file.size);
   if(sizes.some(n=>!n||n>49*1024**2))return notify('Each image must be between 1 byte and 49 MB.');
   if(sizes.reduce((n,s)=>n+s,0)>128*1024**2)return notify('Use up to 128 MB of files per edit.');
   if(snapshot.refs.some(r=>r.url)&&sizes.some(n=>Math.ceil(n/3)*4+23>20971520))return notify('When mixing links with local images, keep files under 15 MB or use all files.');
 }
 const active=refs.filter(r=>!r.empty&&formats[r.kind]);
 const changed=()=>total!==price||JSON.stringify(snapshot)!==JSON.stringify(input())||refs.filter(r=>!r.empty&&formats[r.kind]).some((r,i)=>r!==active[i]);
 let review;
 const provisional={...snapshot,showReferences:true,refs:snapshot.refs.map(r=>({...r,url:r.url||'https://example.org/local-file'}))};
 try{review=await post('validate',provisional)}catch(err){notify(err.message);if(provider.id==='sogni'&&err.message.includes('Premium Spark'))refresh();return}
 if(changed())return notify('The inputs or estimate changed. Review the request again.');
 if(active.length){
   if(!review?.ok||!Array.isArray(review.labels)||review.labels.length!==active.length)
     return notify('Could not verify the reference order.');
   try{
     const expected=ReferenceLabels.referenceSlots(provider.id,model,snapshot).labels;
     if(expected.some((label,i)=>label!==review.labels[i]))return notify('Could not verify the reference order.')
   }catch(err){return notify(err.message)}
 }
 const n=snapshot.outputs;
 modal('Review generation','<h2>'+esc(model.name)+'</h2><p>'+esc(total.detail)+'</p>'+referenceReview(active,review.labels)+(provider.custom?'<p>Destination · '+esc(provider.custom.baseUrl)+'</p>':'')+'<h2>'+(total.unknown?'Price unknown':(provider.id==='openai'?'Estimated output cost ':provider.id==='apipod'&&total.preDeduct?'Temporary hold ':total.smart?'Up to ':'Estimated ')+(total.rate||['apipod','sogni','openai'].includes(provider.id)?dollars(total.usd):usd(total.usd))+costCredits(total))+'</h2><p>'+n+' paid '+(n===1?'request':'requests')+' will be sent to '+esc(provider.name)+'. The final charge may vary.</p>'+(snapshot.lowModeration?'<p>Low moderation requested. Provider rules still apply.</p>':'')+(provider.id==='openai'?'<p>OpenAI applies eligible free credits first. Purchased credits can be used if those run out or expire. <a href="https://platform.openai.com/settings/organization/billing/credit-grants" target="_blank" rel="noreferrer">Check credit grants ↗</a></p>':provider.id==='wanapi'?'<p>WanAPI rules and upstream checks still apply. Use your own input and output moderation. Only the supplied links and generation settings, including the prompt, go to WanAPI.</p>':refs.some(r=>r.file)?'<p>Selected files will upload to '+esc(provider.name)+'.'+(provider.id==='gengen'?' Anyone with their links can access them for 24 hours.':'')+'</p>':'')+(total.unknown?'<label class="chargeWarning"><input type="checkbox" id="confirmPrice">I accept the provider’s charge without a price estimate.</label>':'')+'<div class="actions"><button class="secondary" id="cancel">Cancel</button><button class="primary" id="pay">Confirm & generate</button></div>');
 if(active.length)all('.refReview .reviewThumb').forEach((slot,i)=>{
   const thumb=ReferenceDisplay.thumbnail(active[i]),visual=thumb.querySelector('img,video');
   if(!visual&&!(active[i].kind==='audio'&&active[i].preview))return slot.append(thumb);
   const button=document.createElement('button');
   button.type='button';button.setAttribute('aria-label','Preview '+tag(active[i])+' · '+active[i].name);
   button.append(thumb);button.onclick=()=>visual?openViewer(visual):openAudio(active[i]);
   slot.append(button)
 });
 if(total.unknown){$('pay').disabled=true;$('confirmPrice').onchange=()=>$('pay').disabled=!$('confirmPrice').checked}
 $('cancel').onclick=close;$('pay').onclick=async()=>{
 if(total.unknown&&!$('confirmPrice')?.checked||busy||snapshot.provider!==provider.id)return;
 if(changed()){close();return notify('The inputs changed. Review the request again.')}
 close();busy=true;$('provider').disabled=true;$('editor').inert=true;$('generate').disabled=true;const label=$('generate').querySelector('span');let sent=0,snap;
 try{
 const data=captureEditor(),s=data.settings,name=model.name;let idx=0;
 label.textContent='Saving inputs…';snap=await mediaHistory.snapshot(data);
 // Use the exact reference objects validated before confirmation.
 const files=provider.custom||snapshot.provider==='openai'?active.map(r=>r.file):null;
 if(!files)for(const r of active){
 if(r.file&&snapshot.provider!=='wanapi'){label.textContent='Uploading…';snapshot.refs[idx].url=(await post('upload?name='+encodeURIComponent(r.name),r.file,r.mime)).url}idx++
 }
 for(let i=0;i<n;i++){
 label.textContent='Sending '+(i+1)+' / '+n;
 let result;
 try{
   result=await post('generate',{...snapshot,estimate:total.usd,...(total.unknown?{acceptUnknownPrice:true}:{})},null,snapshot.provider,files);sent++
 }catch(err){
   // Preserve the original inputs if a submission may have reached the
   // provider without returning a receipt. Never repeat a paid request.
   if(!/timed?[\s_-]*out|submission status unknown|connection lost during submission/i.test(err.message))throw err;
   result={state:'failed',id:'',url:'',error:err.message};
 }
 const j={...result,...snap,uid:crypto.randomUUID(),group:'history',name,settings:s,time:Date.now()};
 if(snapshot.provider==='apipod'){
   Object.assign(j,podJobQuote(total,n));
   if(j.state!=='succeeded')delete j.costUsd
 }
 historyItems.unshift(j);await mediaHistory.save(j,true);showJob(j);
 if(j.state==='running')track(j);
 else{
   if(connected&&provider.id!=='openai')refresh(j.state==='succeeded'?'completed':'failed');
   if(j.state==='failed')break;
   if(j.state==='succeeded')archiveResult(j)
 }
 }
 }catch(err){
   if(!sent&&snap)await mediaHistory.remove(snap).catch(()=>{});
   if(snapshot.provider==='apipod'||/price changed or unavailable|confirm the unknown charge/i.test(err.message)){
     // A recheck can reject the approved price. Don't leave it usable if
     // the balance refresh below also fails. Never retry the submission.
     clearPrice();$('price').textContent='Refresh estimate';$('cost').title=err.message
   }
   notify((sent?sent+' submitted. ':'')+err.message+' Check '+provider.name+' before retrying.');
   if(connected&&provider.id!=='openai')refresh('failed')
 }
 finally{busy=false;$('provider').disabled=false;$('editor').inert=false;$('generate').disabled=false;label.textContent='Generate '+model.output;imageFields()}
 }
};
function meter(b){
 stopBalanceMotion();
 const reading=balanceReading(b);
 if(reading)paintBalance(reading,reading.values);
 if(typeof provider!=='undefined'&&provider?.custom){
   if($('fill').parentElement)$('fill').parentElement.style.display='none';
   if(!reading)$('amount').textContent=b?.manual?'Unverified':b?'Key saved':'Provider';
   $('total').textContent=b?new URL(provider.custom.baseUrl).hostname:'Connect key';
   $('total').title=b?provider.custom.baseUrl:'';
   $('balance').setAttribute('aria-label',reading?$('amount').textContent+' · Refresh':b?'Refresh provider status':'Connect provider');return
 }
 if(typeof provider!=='undefined'&&provider?.id==='openai'){
   $('fill').parentElement.style.display='none';
   $('amount').textContent=b?'Credit grants ↗':'OpenAI';
   $('total').textContent=b?'View in dashboard':'Connect key';
   $('balance').setAttribute('aria-label',b?'View OpenAI credit grants':'Connect an OpenAI project key');
   $('openaiStatus').textContent=b?'Sunburst access verified':'OpenAI · Direct API';
   $('openaiKey').textContent=b?'Manage key':'Connect key';
   return
 }
 if(typeof provider!=='undefined'&&provider?.id==='sogni'){
   if($('fill').parentElement)$('fill').parentElement.style.display='none';
   if(!reading){$('amount').textContent=usesPremiumSpark()?'Premium Spark':'Spark';$('total').textContent='Connect key'}
   $('balance').setAttribute('aria-label',b?wanBalance(b)+' · Refresh':'Connect Sogni to view balance');return
 }
 const wan=typeof provider!=='undefined'&&['wanapi','apipod'].includes(provider?.id);
 if($('fill').parentElement)$('fill').parentElement.style.display=wan?'none':'';
 if(wan){
   if(!reading){$('amount').textContent='USD balance';$('total').textContent='Connect key'}
   $('balance').setAttribute('aria-label',b?wanBalance(b)+' · Refresh':'Connect '+(provider.name||'WanAPI')+' to view balance');return
 }
 const w=b?.wallets[0],available=w?.availableCredits,total=w?.totalCredits;
 if(!reading){$('amount').textContent='Available balance';$('total').textContent='— cr · $—'}
 $('fill').style.width=(total>0?Math.max(0,Math.min(100,available/total*100)):0)+'%';
 $('balance').setAttribute('aria-label','Available balance '+$('amount').textContent+' '+$('total').textContent+' · Refresh');
}
// Only the text is animated. The wallet, estimates, tooltip and accessible
// name always use the exact response, including during an interrupted count.
let balanceMotion;
function balanceReading(b){
 if(!b)return;
 const p=typeof provider==='undefined'?null:provider;
 if(p?.id==='openai')return;
 if(p?.id==='sogni'){
   const premium=usesPremiumSpark();
   return {
     scope:premium?'premium':'spark',
     values:premium?[b.spark,b.availableUsd,b.freeSpark]:[b.totalSpark,b.usd,b.spark],
     format:([amount,approx,other])=>[num(amount)+(premium?' Premium Spark':' total Spark'),
       '≈ '+dollars(approx)+' · '+num(other)+(premium?' regular Spark':' Premium Spark')]
   }
 }
 if(Number.isFinite(b.availableUsd))return {
   scope:p?.id,values:p?.custom?[b.availableUsd]:[b.availableUsd,b.usd],
   format:([available,account])=>[dollars(available)+' available',account==null?null:dollars(account)+' account']
 };
 const w=b.wallets?.[0];
 if(w)return {
   scope:w.billingScope,values:[w.availableCredits,w.totalCredits],
   format:([a,t])=>[num(a)+' cr · ≈ '+usd(a/40),'of '+num(t)+' cr · ≈ '+usd(t/40)]
 }
}
function paintBalance(reading,values){
 const [amount,total]=reading.format(values);
 $('amount').textContent=amount;
 if(total!=null)$('total').textContent=total
}
function stopBalanceMotion(){
 if(!balanceMotion)return;
 if(balanceMotion.frame!=null)cancelAnimationFrame(balanceMotion.frame);
 for(const effect of balanceMotion.effects)effect.cancel();
 balanceMotion=null
}
function animateBalance(start,reading){
 if(document.hidden||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches||
    typeof requestAnimationFrame!=='function'||typeof $('balance').animate!=='function')return;
 const end=reading.values;
 const debit=end[0]<start[0],accent=debit?'255,185,116':'81,230,209';
 const motion=balanceMotion={values:start,effects:[]};
 const tint='rgba('+accent+',.13)';
 motion.effects.push($('balance').animate([
   {backgroundColor:'transparent',boxShadow:'0 0 0 0 transparent'},
   {backgroundColor:tint,boxShadow:'0 0 0 6px '+tint,offset:.14},
   {backgroundColor:'transparent',boxShadow:'0 0 0 9px transparent'}
 ],{duration:1150,easing:'ease-out'}));
 motion.effects.push($('amount').animate([
   {color:'rgb('+accent+')',transform:'translateY(0)'},
   {color:'rgb('+accent+')',transform:'translateY('+(debit?2:-2)+'px)',offset:.2},
   {color:'#51e6d1',transform:'translateY(0)',offset:.75},
   {color:'#f2f4f6',transform:'translateY(0)'}
 ],{duration:1050,easing:'ease-out'}));
 motion.effects[0].onfinish=()=>{if(balanceMotion===motion&&motion.frame==null)balanceMotion=null};
 if(start.every((v,i)=>v===end[i]))return;
 // Avoid extra fractional digits appearing only on the intermediate frames.
 const digits=Math.max(...start.concat(end).map(v=>dollars(v).split('.')[1].length));
 const began=performance.now();
 function tick(now){
   if(balanceMotion!==motion)return;
   const progress=Math.min(1,Math.max(0,(now-began)/850));
   if(progress===1){motion.frame=null;motion.values=end;paintBalance(reading,end);return}
   const eased=progress*(2-progress);
   motion.values=end.map((v,i)=>Number((start[i]+(v-start[i])*eased).toFixed(digits)));
   paintBalance(reading,motion.values);
   motion.frame=requestAnimationFrame(tick)
 }
 tick(began)
}
function captureEditor(){return {settings:settings(),providerMemory,followFiles:$('followFiles').checked,preferred,prompt:$('prompt').value,advanced:$('advanced').open,refs:[...draftRefs]}}
const draft=createDraftStore({
 form:$('editor'),indicator:$('draftStatus'),
 capture:captureEditor,
 restore:(data,batch)=>{
   $('followFiles').checked=data.followFiles!==false;
   clearRefs();
   draftRefs=data.refs.map(r=>r.file?{...r,preview:URL.createObjectURL(r.file)}:r.linkPreview?{...r,preview:r.url}:r);
   $('prompt').value=data.prompt;
   $('advanced').open=data.advanced;
   preferred=data.preferred||ModelPreferences.remember({},data.settings);
   providerMemory=data.providerMemory||{};
   setModel({...data.settings,provider:owner(data.settings)},!!data.preferred);
   if(data.settings.lowModeration===true&&!$('lowModeration').disabled){$('lowModeration').checked=true;estimate()}
   previewDraftSource(batch)
 }
});
const mediaHistory=new HistoryStore(draft.library);
async function startup(){
 // Retry only the initial local catalog read, before opening the draft library.
 for(;;){
   try{
     const res=await fetch('/providers.json',{cache:'no-store',signal:AbortSignal.timeout(10000)});
     if(!res.ok)throw Error('Cannot load local catalog');
     window.studioCameraAvailable=res.headers.get('X-Camera-Available')==='1';
     providers=await res.json();
     $('serverIssue').hidden=true;
     break
   }catch(error){
     if(!['TypeError','TimeoutError','AbortError'].includes(error.name))throw error;
     $('serverIssue').hidden=false;
     await new Promise(resolve=>setTimeout(resolve,5000))
   }
 }
 if(!providers.length)throw Error('Missing provider list');
 setModel({model:providers[0].models[0].id});example();
 await draft.init();
 try{await mediaHistory.init(historyItems,presets)}catch{notify('Could not open local History storage. Check available disk space.')}
 window.characterLabReady=true;
 window.dispatchEvent(new Event('characterlabready'));
 if(tab!=='preview')switchTab(tab);
 $('provider').disabled=false;
 if(new URLSearchParams(location.search).get('provider')==='openai'){
   history.replaceState(null,'',location.pathname);
   switchProvider(providers.find(p=>p.id==='openai'));
   if(provider.id==='openai'){
     await loadAccount();
     if(!connected&&!$('dialog').open)account()
   }
 }
 resume();checkModels()
}
window.addEventListener('online',networkReturned);
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&(!wallet||price?.offline||!$('serverIssue').hidden))networkReturned()
});
startup().catch(()=>notify('Could not load API Central. Check the local server and refresh.'));
setInterval(()=>{if((provider?.id!=='openai'||!wallet)&&connected&&!document.hidden&&!busy&&!checkingServer&&navigator.onLine!==false)refresh()},90000);
