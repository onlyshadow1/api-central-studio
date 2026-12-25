'use strict';
// Image-specific controls share the existing draft, model and reference stores.
function needsSogniConsent(){
 return !!model?.consentRequired||['seedream-5-5-uncensored','seedream-5-0-pro-uncensored'].includes(model?.id)
}
function usesPremiumSpark(){return model?.premiumOnly??true}
function showSparkCost(q){
 if(!usesPremiumSpark()||!wallet||!Number.isFinite(q.credits))return;
 const shortage=Number((q.credits-wallet.spark).toFixed(8));
 if(shortage<=0)return;
 const issue=$('sogniIssue');
 issue.textContent='You need '+shortage+' more Premium Spark. This request costs up to '+q.credits+
   ' Premium Spark and you have '+wallet.spark+'. Regular Spark cannot be used for this model.';
 issue.hidden=false
}
function sogniAccess(){
 const box=$('sogniAccess');
 box.hidden=provider.id!=='sogni';
 if(box.hidden||!model)return;
 const selected=provider.models.find(m=>m.id===model.id)||model;
 const needs=needsSogniConsent(),offline=selected.availableNetworks?.length===0;
 $('sogniNetwork').textContent=['Images only',usesPremiumSpark()?'Premium Spark':'Spark',selected.network].filter(Boolean).join(' · ');
 $('sogniAgreement').hidden=!needs;
 const messages=[];
 if(offline)messages.push('No active workers for this model. Refresh the catalog to check again.');
 if(!connected)messages.push('Connect a Sogni key to see your Spark balance.');
 else if(!wallet)messages.push('Checking Sogni access…');
 else{
   if(needs)messages.push(wallet.consentAccepted===true?'Model agreement accepted.':wallet.consentAccepted===false?'Accept the model agreement in Sogni Create, then refresh access.':'Check your model agreement in Sogni Create.');
   if(wallet.keyType!=='original')messages.push('Your developer key must allow this model. Check its permissions in the Sogni dashboard.');
 }
 const status=$('sogniStatus');
 status.textContent=messages.join('\n');status.hidden=!messages.length;
 status.classList.toggle('warning',offline||needs&&wallet?.consentAccepted===false);
 $('sogniRefresh').textContent=connected?'Refresh balance':'Connect key';
 $('sogniRefresh').onclick=()=>connected?refresh():account()
}
function sogniFields(){
 $('sogniPixels').hidden=true;
 if(provider.id!=='sogni')return;
 const layers=mode.id==='layers',custom=!layers&&($('sogniWidth')?.value||$('sogniHeight')?.value);
 for(const o of model.options){
   const node=$(o.id),hidden=!!o.modes&&!o.modes.includes(mode.id);
   node.closest('label').hidden=hidden;node.disabled=hidden;
 }
 for(const id of ['ratio','resolution','outputs']){
   const node=$(id);if(!node)continue;
   node.closest('label').hidden=layers||!!custom&&id!=='outputs'
 }
 $('params').hidden=layers;
 if(!layers){
   const dims=custom?[$('sogniWidth').value||'…',$('sogniHeight').value||'…']:model.sizes?.[$('resolution')?.value]?.[model.ratios.indexOf($('ratio')?.value)];
   if(Array.isArray(dims)){$('sogniPixels').hidden=false;$('sogniPixels').textContent=dims.join(' × ')+' px · '+(custom?'Custom size':'Per image')}
 }
 const split=layers||mode.id==='decompose';
 if(!model.unavailable)$('generate').querySelector('span').textContent=split?'Split into layers':'Generate image';
 const images=mode.roles.find(r=>r.kind==='image'),max=images?.max||0;
 $('promptBlock').hidden=!tagsEnabled();
 $('sogniHint').textContent=split?'Add one source image.':max===1?(images.min?'Add one reference image.':'One optional reference image.') :max?'Add up to '+max+' images.'+(mode.urls?' Type @ to insert an image reference.':''):'';
 $('prompt').dataset.hint=layers?'Optional · name the parts you want to separate…':max&&mode.urls?'Describe your image. Use @image1 to refer to a thumbnail…':'Describe your image…';
 const format=$('sogniFormat'),bg=$('sogniBackground');
 if(!layers&&format&&bg){
   const transparent=/^(transparent|auto)$/i.test(bg.value);
   for(const opt of format.options)if(/^jpe?g$/i.test(opt.value))opt.disabled=transparent;
   if(transparent&&/^jpe?g$/i.test(format.value)){
     format.value='PNG';preferred=ModelPreferences.remember(preferred,settings(),format.id)
   }
 }
}

