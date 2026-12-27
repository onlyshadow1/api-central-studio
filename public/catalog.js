'use strict';
const MediaCatalog=(()=>{
 const isNew=m=>m?.newUntil>Date.now()||!!m?.tags?.includes('new');
 // Capability is independent of the category or the name of a model.
 function supportsLowModeration(model,mode){
   if(model.unavailable)return false;
   for(const entry of [mode,model]){
     if(!entry)continue;
     if(entry.lowModeration!=null)return entry.lowModeration===true;
     const flags=entry.filterPaths??entry.safetyFlags;
     if(flags!=null)return Array.isArray(flags)&&flags.length>0
   }
   return false
 }
 // Only explicit route labels and provider tags qualify. A configurable
 // prefilter does not tell us whether a host moderates its results.
 function policy(m,provider){
   if(m.tags?.some(t=>/^(uncensored|spicy)$/i.test(t))||/(?:^|[\s._-])(?:uncensored|spicy)(?:$|[\s._-])/i.test(m.id+' '+m.name))return 'open';
   if(provider==='wanapi'&&m.safetyFlags?.some(f=>['nsfw_checker','content_filter'].includes(f)))return 'switch';
   return 'standard'
 }
 const policies={open:'Uncensored / Spicy',switch:'Filter switch',standard:'Standard / unlisted'};
 // Editorial quality tiers complement measurable output and input limits.
 // Never use price, discovery date or the moderation label as a quality score.
 function capability(m){
   const id=m.id.toLowerCase().replace(/_/g,'-'),modes=m.modes||[];
   const values=key=>[m,...modes].flatMap(x=>x[key]||[]);
   const pixels=value=>{
     const v=String(value).toLowerCase();
     if(/^\d+x\d+$/.test(v)){const [w,h]=v.split('x').map(Number);return Math.sqrt(w*h)}
     if(/^\d+(\.\d+)?k$/.test(v))return parseFloat(v)*1024;
     return /^\d+p(x)?$/.test(v)?parseInt(v):0
   };
   const size=Math.max(0,...values('resolutions').map(pixels),/-4k(?:-|$)/.test(id)?4096:0);
   const refs=Math.max(0,...values('roles').map(r=>Number(r.max)||0));
   const seconds=Math.max(0,...values('durations').map(d=>Number(d)||0));
   const traits=[];
   let score=0;
   function add(points,reason){score+=points;if(reason)traits.push(reason)}
   if(m.unavailable)add(-1000,'Integration pending');
   if(/-(edit|extend|draft)$/.test(id)&&m.output==='video')add(-12,'Specialist workflow');
   if(m.tool||/enhancement|flashvsr|-layer$|face-swap|motion-transfer|object-swap|lip-sync|motion-control|avatar/.test(id))add(-100,'Specialist tool');
   if(m.output==='image'){
     if(/gpt-image-2\.6-sunburst/.test(id))add(40,'Detail-focused');
     else if(/seedream-5[.-]5|gpt-image-2\.5-sunburst|gpt-image-2\.6-flare|nano-banana-3|qwen-image-3\.0-pro/.test(id))add(33,'High-end image model');
     else if(/seedream-5[.-]0-pro|gpt-image-2|nano-banana-pro|gemini-3-pro|qwen-image-3|flux-?3|wan2\.7-image-pro/.test(id))add(23);
     else if(/moss-image-sft|chroma1-hd|krea2|z-image|qwen-image|flux2/.test(id))add(12);
   }else{
     if(/seedance-2[.-]5|wan-?3\.0.*pro|w3\.0-video.*pro|kling-4\.0|veo3-1-quality|veo-3\.1-generate|minimax-h3-max/.test(id))add(32);
     else if(/happywan|seedance-2[.-]0|wan-?3\.0|kling-3|minimax-h3|omni-flash-1\.2/.test(id))add(21);
     if(seconds)add(Math.min(seconds/5,6),seconds+'s max');
     if(values('options').some(o=>/audio|sound/i.test(o.id)))add(3,'Audio controls');
   }
   if(/(?:^|-)(prime|max|hd)(-|$)/.test(id))add(5);
   if(/(?:^|-)(flash|fast|lite|mini|turbo|lightning|schnell|draft|dmd8)(-|$)/.test(id)||m.tags?.includes('fast'))add(-10,'Speed variant');
   if(/(?:^|-)4bit(?:-|$)/.test(id))add(-3);
   if(size)add(Math.min(22,Math.log2(Math.max(1,size/400))*7),size>=2800?'High resolution':'');
   if(refs)add(Math.min(12,Math.log2(1+refs)*3),'Up to '+refs+' of one reference type');
   add(Math.min(8,2*Math.max(0,modes.length-1)),modes.length>1?modes.length+' modes':'');
   add(Math.min(4,new Set(values('ratios')).size/2));
   return {score,traits}
 }
 function groups(models,provider){
   models=models.filter(m=>m.output==='image'||m.output==='video');
   const ranked=new Map(models.map(m=>[m,capability(m).score]));
   const compare=(a,b)=>ranked.get(b)-ranked.get(a)||isNew(b)-isNew(a)||a.name.localeCompare(b.name,'en',{numeric:true})||a.id.localeCompare(b.id);
   const list=[];
   for(const output of ['image','video']){
     for(const [category,title] of Object.entries(policies)){
       for(const kind of output==='image'?['image','coreml']:['video']){
         const items=models.filter(m=>m.output===output&&(kind==='coreml')===!!m.legacyCoreML&&policy(m,provider)===category);
         if(!items.length)continue;
         const media=kind==='coreml'?'Core ML':output==='image'?'Images':'Videos';
         const heading=category==='open'?(provider==='sogni'?'Uncensored':items.every(x=>/spicy/i.test(x.id))?'Spicy':title):title;
         list.push({kind,category,label:media+' · '+heading,items:items.sort(compare)})
       }
     }
   }
   return list
 }
 function populate(select,models,selected,provider){
   const groupsList=groups(models,provider);
   select.replaceChildren(...groupsList.map(({label,items})=>{
     const group=document.createElement('optgroup');group.label=label+' · Most capable first';
     const names=new Set(),duplicates=new Set();
     for(const m of items){if(names.has(m.name))duplicates.add(m.name);names.add(m.name)}
     for(const [i,m] of items.entries()){
       const option=new Option((i+1)+'. '+(isNew(m)?'NEW · ':'')+m.name+(duplicates.has(m.name)?' · '+m.id:''),m.id);
       option.dataset.group=label;option.title=[m.id,...capability(m).traits].join(' · ');group.append(option)
     }
     return group
   }));
   select.value=models.some(m=>m.id===selected)?selected:models[0].id
 }
 function forMode(base,id){
   const mode=base.modes.find(m=>m.id===id)||base.modes[0];
   const result={...base};
   for(const key of ['ratios','resolutions','durations','options','promptMax','defaultRatio','defaultResolution','outputCounts']){
     if(mode[key]!=null)result[key]=mode[key]
   }
   return result
 }
 // Media estimates use billing settings and reference metadata. Do not price
 // intermediate editor tags or run prompt validation while typing a draft.
 function quoteInput(input){
   const {provider,model,mode,ratio,resolution,duration,outputs,lowModeration,pageUrl,documentUrl}=input;
   const options={...input.options};
   for(const field of ['sogniStyle','sogniNegative','negativePrompt'])delete options[field];
   const refs=(input.refs??[]).map(({role,kind,seconds,width,height})=>({role,kind,seconds,width,height}));
   return {provider,model,mode,ratio,resolution,duration,outputs,lowModeration,options,refs,
     pageUrl:!!pageUrl,documentUrl:!!documentUrl,prompt:''}
 }
 function matchesSearch(model,query,extra=''){
   const normalize=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[-_]+/g,' ');
   const terms=normalize(query.trim()).split(/\s+/);
   if(!terms[0])return true;
   const modes=(model.modes||[]).map(m=>[m.name,m.id].join(' ')).join(' ');
   const r2v=/reference_to_video|\br2v\b/i.test(modes+' '+model.id);
   const text=normalize([model.name,model.id,model.alias,extra,modes,r2v?'r2v reference to video referencia':''].join(' '));
   return terms.every(word=>text.includes(word))
 }
 return {groups,populate,forMode,isNew,capability,policy,policies,supportsLowModeration,quoteInput,matchesSearch}
})();
if(typeof module!=='undefined')module.exports=MediaCatalog;
