'use strict';
const baseline=require('./public/models.js'),models=[...baseline,...require('./gengen-models.json')];
const media=require('./gengen-media.cjs');
const extra=id=>!baseline.some(m=>m.id===id)&&models.find(m=>m.id===id);
const {build,status,normalize}=require('./wan.cjs'), {quote}=require('./prices.cjs'),{upload,balance}=require('./account.cjs');
const base='https://gengen.farm/api/gengen/v1';
async function api(route,body,k){
 if(!/^\/(?:contents\/generations\/tasks|(?:wan-face-swaps|images|z-images|qwen-images|qwen-image-edits)\/generations|video\/enhancements)(?:\/[a-zA-Z0-9%._:-]+)?$/.test(route))throw Error('Unknown endpoint');
 const res=await fetch(base+route,{redirect:'error',method:body?'POST':'GET',headers:{Authorization:'Bearer '+k,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(body?600000:90000)});
 const data=await res.json().catch(()=>null);
 if(!res.ok||!data)throw Error(data?.error?.message||(typeof data?.error==='string'&&data.error)||data?.message||('GenGen returned '+res.status+'. Check your dashboard before retrying.'));
 return data;
}

module.exports={
 id:'gengen',name:'GenGen',models,
 docs:'https://docs.gengen.farm/models/',
 keyPlaceholder:'gengen_live_…',keyHelp:'https://gengen.farm/dashboard?section=apiKeys',
 validateKey(value){
   if(!/^gengen_live_[\w.-]+$/.test(value))throw Error('Enter your complete gengen_live_ workspace key.');
 },
 redact(message){return message.replace(/gengen_live_[^\s"']+/g,'[private]')},
 balance,upload,quote,
 build(input){const m=extra(input.model);return m?media.build(m,input):build(input)},
 validateTask(model,id){const m=extra(model);return m?media.status(m,id):status(model,id)},
 async poll(model,id,key){
   const m=extra(model);
   if(!m)return normalize(model,await api(status(model,id),null,key));
   if(media.synchronous(m))return media.receipt(m,id,key);
   return media.normalize(m,await api(media.status(m,id),null,key),key)
 },
 async generate(model,request,key){
   const m=extra(model),data=await api(request.path,request.body,key);
   return m?media.normalize(m,data,key):normalize(model,data)
 }
};
