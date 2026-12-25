'use strict';
// Build an ordinary Playground draft. This module never uploads, quotes or submits.
const CharacterModels=(()=>{
 const node=typeof module!=='undefined'&&module.exports;
 const catalog=node?require('./catalog.js'):MediaCatalog;
 const prefs=node?require('./model-preferences.js'):ModelPreferences;
 const labels=node?require('./reference-labels.js'):ReferenceLabels;
 const order=node?require('./reference-order.js'):ReferenceOrder;
 const MiB=1024**2;
 const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',bmp:'image/bmp',mp4:'video/mp4',mov:'video/quicktime'};
 const priority=[
   'apipod/wan3.0-pro-spicy-r2v','apipod/wan3.0-pro-r2v','apipod/wan3.0-r2v',
   'apipod/seedance-2.5-r2v','gengen/dreamina-seedance-2-5-260628','gengen/wan-3.0',
   'openai/gpt-image-2.6-sunburst','apipod/gpt-image-2.6-sunburst','gengen/gemini-nano-banana-3'
 ];
 function rank({provider,spec}){
   const index=priority.indexOf(provider.id+'/'+spec.id);
   return index<0?priority.length:index;
 }
 function choiceFor(provider,spec,mode,kind){
   if(!['image','video'].includes(kind)||spec.output!==kind||spec.unavailable||mode.unavailable||
     !labels.promptLimit(spec,mode)||!Array.isArray(mode.roles))return;
   // WanAPI requires public URLs. Single-image animation, keyframes, layering
   // and extend-only routes cannot use the whole character reference set.
   if(provider.id==='wanapi'||spec.isUpscale||spec.tool||
     /(?:^|[-_ ])(?:extend|extension|layer|layers|draft|avatar|upscale|object[-_]swap)(?:$|[-_ ])/i.test(spec.id+' '+mode.id))return;
   const role=(id,type)=>mode.roles.find(r=>r.id===id&&r.kind===type&&r.max>0&&!r.urlOnly);
   const imageRole=role('referenceImages','image');
   if(!imageRole||imageRole.max<2||imageRole.multiple===false)return;
   // Some editing modes require a separate source slot. Omitting that slot
   // and sending the clip as an extra reference makes validation fail.
   const sourceRole=role('sourceVideo','video');
   const videoRole=kind==='video'?(sourceRole?.min?sourceRole:role('referenceVideos','video')):null;
   if(kind==='video'&&(!videoRole||videoRole.min>1))return;
   if(mode.roles.some(r=>r.min>0&&r!==imageRole&&r!==videoRole))return;
   if((mode.options||spec.options||[]).some(o=>o.required&&(o.default==null||o.default==='')))return;
   const id=[provider.id,spec.id,mode.id].map(encodeURIComponent).join('/');
   const label=provider.name+' · '+spec.name+(spec.modes.length>1?' · '+mode.name:'');
   return {id,provider,spec,mode,imageRole,videoRole,label,spicy:catalog.policy(spec,provider.id)==='open',
     low:catalog.supportsLowModeration(catalog.forMode(spec,mode.id),mode)};
 }
 function list(providers,sourceKind='video'){
   const rows=[];
   for(const p of providers)for(const spec of p.models||[])for(const mode of spec.modes||[]){
     const entry=choiceFor(p,spec,mode,sourceKind);
     if(entry)rows.push(entry);
   }
   // A provider can advertise the same title for distinct routes (Seedance
   // 2.5 and 2.5 X, for example). Only those rows need a technical suffix.
   const counts=new Map();
   for(const row of rows)counts.set(row.label,(counts.get(row.label)||0)+1);
   for(const row of rows)if(counts.get(row.label)>1)
     row.label+=' · '+row.spec.id+(row.spec.modes.length>1?' / '+row.mode.id:'');
   return rows.sort((a,b)=>rank(a)-rank(b)||a.label.localeCompare(b.label,'en',{numeric:true}));
 }
 function media(file,role,provider){
   const {kind}=role;
   if(!(file instanceof Blob)||!file.size||!file.name)throw Error('Choose a nonempty '+kind+' file.');
   const ext=file.name.match(/\.([^.]+)$/)?.[1].toLowerCase();
   const type=mime[ext];
   if(typeof type!=='string'||!type.startsWith(kind+'/')||
      (file.type&&file.type!=='application/octet-stream'&&!file.type.startsWith(kind+'/'))||
      (ext==='bmp'&&(provider.custom||['sogni','openai'].includes(provider.id))))
     throw Error(kind==='video'?'Use an MP4 or MOV video.':'Use a PNG, JPEG or WebP image.');
   const max=role.maxBytes||(kind==='image'?20:100)*MiB;
   if(file.size>max)throw Error(file.name+' exceeds the '+Number((max/MiB).toFixed(2))+' MB '+kind+' limit.');
   return {role:role.id,kind,file,name:file.name,mime:type};
 }
 function clipLength(seconds,provider,spec){
   if(!Number.isFinite(seconds)||seconds<=0)throw Error('Could not read the video length. Try another clip.');
   if((spec.nativeTags||spec.id.startsWith('wan-3'))&&(seconds<1||seconds>15))
     throw Error('Use a 1–15 second clip for this model or choose a different model.');
   if(provider.id==='apipod'&&spec.id.startsWith('happywan')&&(seconds<2||seconds>45))
     throw Error('Use a 2–45 second clip for HappyWan.');
 }
 function fit(values,separator,target){
   let best,distance=Infinity;
   for(const value of values){
     const [w,h]=String(value).split(separator).map(Number);
     if(!(w>0&&h>0))continue;
     const delta=Math.abs(Math.log((w/h)/target));
     if(delta<distance){best=value;distance=delta}
   }
   return best;
 }
 function settingsFor(provider,spec,mode,source,low){
   const model=catalog.forMode(spec,mode.id);
   const video=source.kind==='video';
   const target=source.width>0&&source.height>0?source.width/source.height:9/16;
   const ratio=fit(model.ratios,':',target);
   const resolution=fit(model.resolutions,'x',target)||
     (video?'1080p':model.resolutions.find(v=>/^2k$/i.test(v)));
   const defaults={mode:mode.id,outputs:1,ratio,resolution,duration:video?Math.round(source.seconds):undefined,
     options:{generateAudio:false,promptExtend:false}};
   // The provider has separate controls for prompt expansion and routing.
   // Keep hand-written directions intact without guessing at unlisted options.
   if(provider.id==='apipod'){
     const choose=(id,value)=>{
       const field=model.options.find(o=>o.id===id);
       if(field?.type==='select'&&field.values?.includes(value))defaults.options[id]=value;
     };
     if(spec.id.startsWith('minimax-h3')){
       choose('pod_prompt_expansion_mode','disabled');
       if(model.options.some(o=>o.id==='pod_context_ir_enabled'&&o.type==='boolean'))
         defaults.options.pod_context_ir_enabled=false;
     }
     if(/^happywan(-prime)?$/.test(spec.id))choose('pod_reference_task_type','reference');
     if(spec.id.startsWith('qwen-image-'))choose('pod_prompt_extend_mode','direct');
   }
   const settings=prefs.resolve(defaults,model);
   const durations=mode.durationLimits?.[settings.resolution]||model.durations;
   if(video&&durations.length&&!durations.includes(settings.duration))
     settings.duration=prefs.resolve(defaults,{...model,durations}).duration??durations[0];
   return {provider:provider.id,model:spec.id,...settings,...(low===true&&catalog.supportsLowModeration(model,mode)?{lowModeration:true}:{})};
 }
 function prepare(choice,{source,images=[],prompt,low}={}){
   if(!source?.file)throw Error('Choose a source image or video.');
   if(!choice?.provider?.models||!choice.mode||choice.spec?.output!==source.kind)throw Error('Choose a compatible model for this source.');
   // Catalog refreshes can replace model objects while the composer is open.
   const provider=choice.provider;
   const spec=provider.models.find(m=>m.id===choice.spec.id);
   const mode=spec?.modes.find(m=>m.id===choice.mode.id);
   const current=mode&&choiceFor(provider,spec,mode,source.kind);
   if(!current)throw Error('This model is no longer available for these files. Choose another model.');
   const {videoRole,imageRole}=current;
   if(!Array.isArray(images))throw Error('Check the selected reference images.');
   const pictures=videoRole?images:[source.file,...images];
   if(pictures.length<(imageRole.min||0))throw Error('Add at least '+imageRole.min+' reference image'+(imageRole.min===1?'':'s')+' for this model.');
   if(pictures.length>imageRole.max)throw Error('This model accepts up to '+imageRole.max+' images'+(videoRole?'':' including the source')+'. Remove some references or choose another model.');
   const refs=[];
   if(videoRole){
     clipLength(source.seconds,provider,spec);
     refs.push({...media(source.file,videoRole,provider),seconds:source.seconds});
   }
   for(const file of pictures)refs.push(media(file,imageRole,provider));
   if((provider.id==='openai'||provider.custom)&&refs.reduce((sum,r)=>sum+r.file.size,0)>128*MiB)
     throw Error('Use up to 128 MB of local files per edit.');
   if(typeof prompt!=='string'||!prompt.trim())throw Error('Enter a prompt for this draft.');
   const style=order.tagStyle(mode.tagFormat??spec.tagFormat)??(['openai','sogni'].includes(provider.id)?'sogni':spec.nativeTags===true);
   prompt=order.convert(prompt,style).prompt;
   const final=labels.resolvePrompt(provider.id,spec,{mode:mode.id,refs,prompt});
   if(final.prompt.length>final.max)throw Error('Shorten the prompt by '+(final.prompt.length-final.max)+' characters for this model.');
   const settings=settingsFor(provider,spec,mode,source,low);
   return {settings,prompt,refs,followFiles:true,advanced:false};
 }
 return {list,prepare};
})();
if(typeof module!=='undefined')module.exports=CharacterModels;
