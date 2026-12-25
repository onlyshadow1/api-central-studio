'use strict';
// Public, unauthenticated discovery only. Generation endpoints are fixed in gengen-media.cjs.
const baseline=require('./public/models.js');
const {advertisedPromptMax}=require('./compatible-models.cjs');
const original=new Set(baseline.map(m=>m.id));
const retired=new Set(['gemini-omni-flash-preview','gemini-omni-1.1-flash-preview']); // API returns 410
const valid=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9._-]{0,119}$/i.test(id)&&!['constructor','prototype','__proto__'].includes(id);
const safe=s=>typeof s==='string'&&s.length<200&&!/[<>&"\x00-\x1f]/.test(s);
const select=(id,name,values)=>({id,name,values,type:'select',default:values[0]});
const seed={id:'seed',name:'Seed',type:'number',default:'',min:0,max:2147483647};
function image(id){
 let ratios=[],resolutions=[],options=[],max=14,min=0;
 if(id.startsWith('gpt-image-')){
   resolutions=['1024x1024','1024x1536','1536x1024'];
   options=[select('quality','Quality',['medium','low','high'])];max=16
 }else if(id.startsWith('gemini-')){
   ratios=['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9'];
   resolutions=id.includes('lite')?['1K']:['1K','2K','4K'];
   if(id==='gemini-nano-banana-3')resolutions.push('8K')
 }else if(id.includes('seedream'))resolutions=id.startsWith('dola-')?['1K','1.5K','2K']:['2K','3K','4K'];
 else if(id.startsWith('flux-')){max=10;resolutions=['768sq','1k','1.5k','2k','4k'];ratios=['1:1','3:2','2:3','16:9','9:16']}
 else if(id==='qwen-image-edit-spicy'){min=max=1;options=[seed]}
 else if(id==='qwen-image-3-0'){max=3;options=[seed];resolutions=['1024*1024','1536*1024','1024*1536']}
 else if(id==='z-image-spicy'){max=0;options=[seed];resolutions=['1024x1024','1536x1024','1024x1536']}
 else return null;
 const modes=[];
 if(!min)modes.push({id:'text_to_image',name:'Text to image',roles:[]});
 if(max)modes.push({id:'image_edit',name:'Image edit',urls:true,links:false,documents:false,roles:[{id:'referenceImages',kind:'image',name:'Images',min:1,max,multiple:true}]});
 return {ratios,resolutions,options,durations:[],modes,promptMax:4000,promptRequired:true}
}
function videoMode(m,modelLimit){
 if(!valid(m.id)||!safe(m.label))throw Error('Unexpected GenGen mode.');
 const roles=m.mediaSlots.map(s=>{
   if(!valid(s.key)||!valid(s.requestKey||s.key)||!safe(s.label)||!['image','video','audio'].includes(s.type))throw Error('Invalid media slot.');
   return {id:s.key,kind:s.type,name:s.label,min:s.required?1:0,max:s.max||1,multiple:s.requestMultiple??!!s.multiple,requestKey:s.requestKey||s.key}
 });
 const data={id:m.id,name:m.label,roles,requireReference:!!m.requireReference||m.id==='image_to_video',
   urls:roles.some(r=>r.multiple),documents:false,links:false,promptMax:m.id==='video_super_resolution'||m.promptMaxLength===0?0:advertisedPromptMax(m)??modelLimit??4000,
   ratios:[],resolutions:[],durations:[],options:[],paths:{}};
 for(const c of m.controls){
   if(!valid(c.key)||!safe(c.label)||!['select','number','text','boolean'].includes(c.type)||c.values?.some(v=>!safe(String(v))))throw Error('Unsupported GenGen control.');
   if(c.requestPath){
     if(!Array.isArray(c.requestPath)||!['controls','providerOptions'].includes(c.requestPath[0])||!c.requestPath.every(valid)||c.requestPath.length>4)throw Error('Invalid GenGen control path.');
     data.paths[c.key]=c.requestPath
   }
   if(c.key==='duration'){
     data.durations=c.values||Array.from({length:Math.min(600,c.max-c.min+1)},(_,i)=>i+c.min);
     if(c.valuesByResolution)data.durationLimits=c.valuesByResolution
   }else if(c.key==='ratio'||c.key==='resolution')data[c.key+'s']=c.values;
   else data.options.push({id:c.key,name:c.label,type:c.type,default:c.defaultValue??'',values:c.values,min:c.min,max:c.max,required:c.required})
 }
 return data
}
function video(id,caps){
 if(id==='byteplus-video-enhancement')return {ratios:[],resolutions:['1080p','2k','4k'],durations:[],options:[select('fps','Frame rate',['30','60'])],promptMax:0,
   modes:[{id:'video_enhancement',name:'Video enhancement',roles:[{id:'sourceVideo',name:'Source video',kind:'video',min:1,max:1}]}]};
 if(!caps)return null;
 const limit=advertisedPromptMax(caps);
 const modes=caps.modes.map(m=>videoMode(m,limit)),{ratios,resolutions,durations,options,promptMax}=modes[0];
 return {modes,ratios,resolutions,durations,options,promptMax,promptRequired:!['flashvsr','higgsfield-genjutsu'].includes(id)}
}
function compile(pricing,capabilities){
 if(pricing.currency!=='USD'||capabilities.schemaVersion!==1||capabilities.endpoint!=='/v1/contents/generations/tasks'||!capabilities.models.length)throw Error('Unsupported GenGen catalog.');
 const out=[...baseline];
 for(const row of pricing.models){
   const {id,name,modality:output,available}=row;
   if(available===false||retired.has(id)||!valid(id)||!safe(name)||!['image','video'].includes(output)||out.some(m=>m.id===id))continue;
   const spec=output==='image'?image(id):video(id,capabilities.models.find(m=>m.id===id));
   if(output==='image'&&spec)spec.promptMax=advertisedPromptMax(row)??spec.promptMax;
   // Unrecognized contracts are discoverable, but never guessed for paid requests.
   out.push({id,name,output,docs:'https://docs.gengen.farm/models/'+id,...(spec||{unavailable:true,promptMax:0,ratios:[],resolutions:[],durations:[],options:[],modes:[{id:'unsupported',name:'API update required',roles:[]}]})})
 }
 if(out.length<=baseline.length)throw Error('No additional GenGen media available.');
 return out
}
async function discover(){
 const read=async url=>{
   const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!r.ok)throw Error('GenGen catalog unavailable.');
   return r.json()
 };
 return compile(...await Promise.all([read('https://gengen.farm/api/public/pricing'),read('https://gengen.farm/v1/video/capabilities')]))
}
function install(items){
 const models=require('./gengen.cjs').models;
 const extra=items.filter(m=>!original.has(m.id));
 if(!extra.length||new Set(extra.map(m=>m.id)).size!==extra.length)throw Error('Incomplete GenGen catalog.');
 for(const m of extra){
   if(!valid(m.id)||!safe(m.name)||!['image','video'].includes(m.output)||!Array.isArray(m.modes)||!m.modes.length||
     ![m.ratios,m.resolutions,m.durations,m.options].every(Array.isArray)||!Number.isFinite(m.promptMax))throw Error('Invalid GenGen model.');
   for(const mode of m.modes){
     if(!valid(mode.id)||!Array.isArray(mode.roles)||mode.roles.some(r=>!['image','video','audio'].includes(r.kind)))throw Error('Invalid GenGen mode.');
     for(const o of mode.options||m.options){
       if(!valid(o.id)||!['boolean','select','number','text'].includes(o.type)||o.type==='select'&&!Array.isArray(o.values))throw Error('Invalid GenGen control.')
     }
   }
 }
 models.splice(0,models.length,...baseline,...extra)
}
module.exports={discover,install,compile};
