'use strict';
// Shares the editor's provider list, draft switch and account connection logic.
const ProviderSetup=(()=>{
 const targets={openrouter:'https://openrouter.ai/api/v1',direct:'https://api.openai.com/v1'};
 const formats=[['openrouter','OpenRouter'],['direct','OpenAI · Direct catalog'],['compatible','Other · OpenAI-compatible API']];
 const kinds=[['image','Generate images'],['both','Generate & edit images'],['edit','Edit images'],['video','Generate videos'],['video-ref','Video with image input']];
 function choices(pairs,value){return pairs.map(([id,name])=>opt(id,name,id===value)).join('')}
 function attach(container){
   const action=document.createElement('button');
   action.type='button';action.className='service addProvider';action.id='addProvider';
   action.innerHTML='<span><b>Add provider</b><small>Connect another image or video API</small></span>'+icon('plus');
   action.onclick=()=>setup();
   if(container)container.append(action);
   else $('warning').before(action)
 }
 function addRow(entry={}){
   const row=document.createElement('fieldset');row.className='manualModel';
   row.innerHTML='<legend>Model settings</legend><div class="providerPair"><label>Model ID<input data-field="id" list="availableModelIds" required placeholder="Exact provider ID" value="'+esc(entry.id)+'"></label>'+
    '<label>Supported tasks<select data-field="kind">'+choices(kinds,entry.kind)+'</select></label></div>'+
    '<div class="providerPair"><label>Sizes, optional<input data-field="sizes" placeholder="1024x1024, 1024x1536" value="'+esc(entry.sizes?.join(', '))+'"></label>'+
    '<label>Durations in seconds<input data-field="durations" placeholder="4, 8, 12" value="'+esc(entry.durations?.join(', '))+'"></label>'+
    '<label><span>Price in USD per <span data-unit></span></span><input data-field="rate" type="number" min="0" step="any" placeholder="Optional" value="'+esc(entry.rate)+'"></label>'+
    '<label>Prompt limit (characters)<input data-field="promptMax" type="number" min="1" step="1" max="'+Number.MAX_SAFE_INTEGER+'" placeholder="Automatic" value="'+esc(entry.promptMax)+'"></label>'+
    '<label>Prompt references<select data-field="tagFormat">'+choices([['','Image 1'],['@Image1','@Image1'],['@image_1','@image_1'],['@image1','@image1']],entry.tagFormat)+'</select></label></div>'+
    '<button type="button" class="danger">Remove from list</button>';
   const kind=row.querySelector('[data-field=kind]');
   kind.onchange=()=>{
     const video=kind.value.startsWith('video');
     row.querySelector('[data-field=durations]').parentElement.hidden=!video;
     row.querySelector('[data-unit]').textContent=video?'second':'image'
   };
   kind.onchange();
   row.querySelector('button').onclick=()=>row.remove();
   $('manualRows').append(row);
   return row
 }
 function manualModels(){
   return all('#manualRows .manualModel').map(row=>{
     const get=name=>row.querySelector('[data-field='+name+']').value.trim();
     const list=name=>get(name).split(/[,\s]+/).filter(Boolean);
     return {id:get('id'),kind:get('kind'),sizes:list('sizes'),durations:get('kind').startsWith('video')?list('durations').map(Number):[],
       rate:get('rate')?Number(get('rate')):undefined,promptMax:get('promptMax')?Number(get('promptMax')):undefined,
       tagFormat:get('tagFormat')||undefined}
   })
 }
 function applyCatalog(target,update,reset){
   Object.assign(target,update.provider);
   checks=checks.filter(c=>c.id!==target.id);
   if(!target.custom.manualOnly)checks.push({id:target.id,source:'live',checked:Date.now(),added:0});
   if(provider!==target)return;
   renderCatalog();
   if(reset)setModel({model:model.id},true,true);
   else if(provider.models.find(m=>m.id===model.id)?.unavailable){$('generate').disabled=true;estimate()}
   else refreshPromptLimit();
   $('modelSearch')?.oninput()
 }
 async function check(automatic=false){
   if(checking||busy)return;
   if(!connected||provider.custom.manualOnly)return setup(provider);
   const target=provider;
   checking=true;renderCatalog();
   try{
     const update=await post('provider-update',{provider:target.id});
     applyCatalog(target,update,false);
     if(update.added||!automatic)notify(update.added?update.added+' new model'+(update.added===1?'':'s')+' added.':'Model list updated.')
   }catch(e){if(!automatic)notify(e.message+' Kept your saved list.')}
   finally{checking=false;renderCatalog()}
 }
 function setup(target){
   if(busy||!draft.canSwitch())return notify('Wait for this draft to save before changing providers.');
   const config=target?.custom,manage=!!config;
   const title=manage?target.name+' settings':'Add provider';
   const label=manage?'Save & refresh models':'Connect & save';
   modal(title,'<form id="providerSetup" autocomplete="off">'+
     (manage?'<p>'+esc(formats.find(([value])=>value===config.protocol)[1])+' · '+target.models.filter(m=>!m.unavailable).length+' available models</p>':
      '<label>Provider<select id="providerType" required><option value="">Choose a provider or API format</option>'+choices(formats)+'</select></label>')+
     '<div id="providerFields" hidden>'+
     (manage?'':'<label id="providerLabel">Display name, optional<input id="providerAlias" maxlength="64" placeholder="Use provider name"></label>'+
       '<div id="endpointFields"><label>API base URL<input id="providerBase" type="url" placeholder="https://api.example.com/v1" spellcheck="false"></label>'+
       '<label>API key header<select id="providerAuth">'+choices([['bearer','Authorization · Bearer'],['x-api-key','x-api-key'],['api-key','api-key'],['key','Authorization · Key']])+'</select></label></div>')+
     '<p id="providerHelp"></p><p id="destination"></p>'+
     '<label>API key<input id="providerSecret" type="password" autocomplete="new-password" spellcheck="false" maxlength="8192" placeholder="'+(manage&&connected?'Leave blank to keep saved key':'Paste a key for this provider')+'" '+(manage&&connected?'':'required')+'></label>'+
     '<p>Windows encrypts this key for your account. Only connect services you trust. Setup does not generate media.</p>'+
     '<details id="modelSetup"><summary>Manual models and pricing</summary>'+
     '<p>Enter exact model IDs when discovery is unavailable or to override a model’s options. Use only sizes and fixed rates the provider supports. Leave the prompt limit blank to use the provider’s limit or the app default.</p>'+
     '<label class="switch" id="manualLabel"><input type="checkbox" id="manualOnly" '+(config?.manualOnly?'checked':'')+'>Skip /models and use only this list</label>'+
     '<p id="manualWarning" hidden>The key will be saved without verification. Check the domain and model IDs before generating.</p>'+
     '<datalist id="availableModelIds"></datalist><div id="manualRows"></div><button type="button" class="secondary" id="addModel">'+icon('plus')+' Add model</button></details>'+
     '<div class="actions">'+(manage&&(connected||saved)?'<button type="button" class="danger" id="forget">Disconnect & forget key</button>':'')+
     '<button class="primary" id="saveProvider" type="submit">'+label+'</button></div></div></form>');
   if(manage)attach();
   const form=$('providerSetup'),btn=$('saveProvider'),secret=$('providerSecret');
   $('dialog').scrollTop=0;
   const type=()=>config?.protocol||$('providerType').value;
   const url=()=>config?.baseUrl||targets[type()]||$('providerBase').value.trim();
   function destination(){
     const output=$('destination');
     try{
       const u=new URL(url());
       output.textContent='Key destination · '+u.hostname+u.pathname;
     }catch{output.textContent='Enter the public HTTPS base URL, including any version path.'}
   }
   function show(){
     const chosen=type(),generic=chosen==='compatible';
     $('providerFields').hidden=!chosen;
     if(!chosen)return;
     if(!manage){
       $('endpointFields').hidden=!generic;$('providerBase').required=generic;
       $('providerAlias').placeholder=generic?'Use API hostname':'Use provider name'
     }
     $('providerHelp').textContent=generic?'Use a service that supports OpenAI-style image or video requests. Include the version path and leave off /models.':'API Central will look for supported image and video models in the provider’s catalog.';
     $('modelSetup').hidden=chosen==='openrouter';
     for(const field of $('modelSetup').querySelectorAll('input, select'))field.disabled=chosen==='openrouter';
     $('manualLabel').hidden=!generic;
     $('manualWarning').hidden=!generic||!$('manualOnly').checked;
     btn.textContent=$('manualWarning').hidden?label:'Save without verification';
     destination()
   }
   const suggest=ids=>{$('availableModelIds').replaceChildren(...ids.map(id=>new Option(id,id)))};
   if(!manage){
     $('providerType').onchange=()=>{secret.value='';$('providerAlias').value='';$('warning').hidden=true;suggest([]);$('manualRows').replaceChildren();$('manualOnly').checked=false;show()};
     $('providerBase').oninput=()=>{secret.value='';suggest([]);destination()}
   }else{
     suggest(target.models.filter(m=>!m.unavailable).map(m=>m.id));
   }
   $('manualOnly').onchange=show;
   for(const m of config?.manual||[])addRow(m);
   $('modelSetup').open=!!config?.manual.length;
   $('addModel').onclick=()=>addRow().querySelector('input').focus();
   if($('forget'))$('forget').onclick=async()=>{
     try{
       await post('disconnect',{},null,target.id);
       if(provider!==target)return;
       accountRevision++;saved=false;walletUI(null);close();notify('Key removed. Saved models and drafts are still available.')
     }catch(e){if(form.isConnected)warn(e.message)}
   };
   show();
   form.onsubmit=async event=>{
     event.preventDefault();
     if(busy||form.inert||!type())return;
     if(!draft.canSwitch())return warn('Wait for the draft to finish saving.');
     const input={key:secret.value.trim(),manual:type()==='openrouter'?[]:manualModels(),manualOnly:type()==='compatible'&&$('manualOnly').checked};
     if(!manage)Object.assign(input,{protocol:type(),name:$('providerAlias').value.trim(),baseUrl:url(),auth:$('providerAuth').value});
     else input.provider=target.id;
     form.inert=true;btn.textContent='Saving…';$('warning').hidden=true;
     try{
       const update=await post(manage?'provider-update':'provider-add',input);
       if(update.ids){
         if(!form.isConnected)return;
         suggest(update.ids);
         $('modelSetup').open=true;
         if(!$('manualRows').childElementCount)addRow();
         warn(update.message);
         form.inert=false;$('manualRows').querySelector('input').focus();
         return
       }
       secret.value='';
       const next=update.provider;
       if(manage)applyCatalog(target,update,form.isConnected&&provider===target&&!busy);
       else providers.push(next);
       if(!form.isConnected||!$('dialog').open)return notify(next.name+' saved in Providers.');
       close();
       if(manage)await loadAccount();
       else switchProvider(next);
       const n=next.models.filter(m=>!m.unavailable).length;
       notify(next.name+' saved · '+n+' model'+(n===1?'':'s')+(next.custom.manualOnly?' · Key unverified':''))
     }catch(e){
       if(form.isConnected){
         if(/manual|model ID/i.test(e.message))$('modelSetup').open=true;
         warn(e.message);$('warning').scrollIntoView({block:'nearest'})
       }else notify(e.message)
     }finally{form.inert=false;if(form.isConnected)show()}
   }
 }
 return {attach,setup,check}
})();
