'use strict';
// OpenRouter's dedicated Images and Videos APIs expose typed media capabilities.
// https://openrouter.ai/docs/guides/overview/multimodal/image-generation
// https://openrouter.ai/docs/api_reference/videos
const {isIP}=require('node:net');
const {bindReferences}=require('./reference-bindings.cjs');
const {advertisedPromptMax}=require('./compatible-models.cjs');
const {forMode}=require('./public/catalog.js');
const base='https://openrouter.ai/api/v1';
const auth='bearer';
const list=x=>Array.isArray(x)?x:[];
const unique=(v,filter)=>[...new Set(list(v).filter(filter))].slice(0,256);
const strings=v=>unique(v,x=>typeof x==='string'&&/^[\w.:-]{1,32}$/.test(x));
const role=(id,name,kind,min,max)=>({id,name,kind,min,max,...(kind==='image'?{}:{urlOnly:true})});
const mode=(id,name,roles)=>({id,name,roles,urls:!!roles.length,links:false,documents:false});
const number=(id,name,min,max,step=1)=>({type:'number',id,name,min,max,step,default:''});
const select=(id,name,values)=>({type:'select',id,name,values,default:''});
const safeSlug=id=>typeof id==='string'&&/^[\w-][\w.-]{0,63}\/[\w-][\w.:-]{0,126}$/.test(id);
const validMoney=x=>Number.isFinite(x)&&x>=0;

function validateKey(key){
  if(typeof key!=='string'||!/^sk-or-[A-Za-z0-9_-]{8,512}$/.test(key))
    throw Error('Enter an OpenRouter API key beginning with sk-or-.');
}
async function verify(key,request){
  validateKey(key);
  const {data}=await request(base+'/key',{base,auth,key});
  if(!data||typeof data!=='object'||Array.isArray(data)||
     !('limit_remaining' in data||'usage' in data||'label' in data))
    throw Error('OpenRouter could not verify the API key.');
  if(data.is_management_key||data.is_provisioning_key)throw Error('Use an OpenRouter generation key.');
  return data;
}
async function balance(key,request){
  const data=await verify(key,request);
  // Organization keys may generate without permission to read account credits.
  const credits=await request(base+'/credits',{base,auth,key}).catch(()=>null);
  const {total_credits,total_usage}=credits?.data??{};
  if(!validMoney(total_credits)||!validMoney(total_usage))return {verified:true};
  const usd=Math.max(0,total_credits-total_usage);
  const keyRemainingUsd=Number.isFinite(data.limit_remaining)?Math.max(0,data.limit_remaining):null;
  return {usd,keyRemainingUsd,availableUsd:Math.min(usd,keyRemainingUsd??usd)};
}

function imageSpec(spec,p,inputs){
  const ranges=p.input_references??inputs.get('image')?.references;
  const min=Number.isInteger(ranges?.min)?Math.max(0,ranges.min):0;
  const max=Number.isInteger(ranges?.max)?Math.min(16,ranges.max):0;
  const roles=max>0?[role('referenceImages','Images','image',min,max)]:[];
  if(min>max)spec.unavailable=true;
  const editOnly=inputs.has('image')&&!inputs.has('text');
  if(editOnly){spec.promptMax=0;spec.promptRequired=false;spec.tool=true}
  spec.modes.push(mode(min?'edit':'generate',min?'Edit image':max?'Generate or edit':'Text to image',roles));
  const formats=strings(p.output_format?.values);
  const raster=formats.filter(x=>['png','jpeg','webp'].includes(x));
  if(formats.length&&!raster.length)spec.unavailable=true;
  if(raster.length)spec.options.push({...select('routerFormat','File format',raster),default:raster[0]});
  const backgrounds=strings(p.background?.values);
  if(backgrounds.length)spec.options.push(select('routerBackground','Background',backgrounds));
  if(p.output_compression)spec.options.push(number('routerCompression','JPEG / WebP compression',0,100));
}

// Frame positions do not imply support for arbitrary reference images. Prefer
// published bounds, then known route limits, then the shared upload limit.
function referenceLimit(id,inputs,frames){
  const max=inputs.get('image')?.references?.max;
  if(Number.isInteger(max))return Math.min(max,16);
  if(!inputs.has('image'))return 0;
  if(frames.length&&/^(runway\/gen-4\.5|minimax\/hailuo-3-max|google\/veo-3\.1-lite|x-ai\/grok-imagine-video-1\.5(-lite)?)$/.test(id))return 0;
  if(id==='x-ai/grok-imagine-video')return 7;
  if(id.startsWith('google/veo-'))return 3;
  if(id.startsWith('bytedance/seedance-2.0'))return 9;
  return 16;
}

function videoSpec(spec,m,p,inputs,typed){
  const required=list(m.required_input_modalities);
  const frames=strings(m.supported_frame_images??inputs.get('image')?.role?.values);
  const tasks=strings(m.supported_tasks??p.task?.values);
  const upscale=!!m.upscale_factor||!!p.upscale_factor||/upscal/.test(spec.id);
  const avatar=required.includes('audio');
  spec.promptRequired=required.includes('text');
  if(upscale||avatar)spec.promptMax=0;
  if(upscale)spec.tool=true;
  if(typeof m.generate_audio==='boolean')spec.audioDefault=m.generate_audio;
  // generate_audio at model level is a default, even for always-on models.
  if(p.generate_audio||(!typed&&m.generate_audio===true))
    spec.options.push({id:'generateAudio',name:'Generate Audio',type:'boolean',default:m.generate_audio!==false});
  const factor=m.upscale_factor??p.upscale_factor;
  if(Number.isFinite(factor?.min)&&Number.isFinite(factor?.max))
    spec.options.push(number('routerScale','Upscale factor',factor.min,factor.max,0.1));
  const levels=unique(m.creativity??p.creativity?.values,x=>Number.isInteger(x)&&x>=0&&x<100);
  if(levels.length)spec.options.push(select('routerCreativity','Creativity',levels.map(String)));
  spec.rates={};
  for(const [sku,amount] of Object.entries(m.pricing_skus??{})){
    if(/^[a-z][a-z_0-9]{1,80}$/.test(sku)&&['string','number'].includes(typeof amount)&&/^\d{1,7}(\.\d{1,15})?$/.test(String(amount)))
      spec.rates[sku]=Number(amount);
  }
  if(spec.id.startsWith('bytedance/seedance-2.0'))
    spec.videoSizes=strings(m.supported_sizes??p.size?.values).filter(x=>/^\d{2,5}x\d{2,5}$/.test(x));
  const source=role('sourceVideo','Source video URL','video',1,1);
  if(upscale){spec.modes.push(mode('upscale','Upscale video',[source]));return}
  if(!tasks.length||tasks.includes('generate')){
    const roles=[];
    // A required frame (e.g. Mischief) must travel via frame_images.
    const needsFrame=required.includes('image')&&frames.length;
    if(!needsFrame){
      const limit=referenceLimit(spec.id,inputs,frames);
      if(limit>0)roles.push(role('referenceImages','Images','image',+required.includes('image'),avatar?1:limit));
      if(required.includes('video'))roles.push(source);
      else if(inputs.has('video')&&!(tasks.length&&spec.id.startsWith('x-ai/')))
        roles.push(role('referenceVideos','Video URLs','video',0,3));
      if(inputs.has('audio'))roles.push(role('referenceAudios','Audio URLs','audio',+avatar,avatar?1:3));
      const title=roles.some(r=>r.min)?'Generate with references':roles.length?'Generate with optional references':'Text to video';
      spec.modes.push(mode('generate',title,roles));
      if(tasks.includes('generate'))spec.modes[0].task='generate';
    }
    if(frames.length&&!required.includes('video')&&!avatar){
      const slots=[];
      if(frames.includes('first_frame'))slots.push(role('firstFrame','First frame','image',1,1));
      if(frames.includes('last_frame'))slots.push(role('lastFrame','Last frame','image',slots.length?0:1,1));
      if(slots.length)spec.modes.push(mode('frames','Image to video',slots));
    }
  }
  for(const task of ['edit','extend'])if(tasks.includes(task)){
    const variant={...mode(task,task==='edit'?'Edit video':'Extend video',[source]),task};
    if(spec.id.startsWith('x-ai/')){
      variant.ratios=[];variant.resolutions=[];variant.options=[];
      variant.durations=task==='extend'?[2,3,4,5,6,7,8,9,10]:[];
    }
    spec.modes.push(variant);
  }
}

function modelSpec(m,output){
  if(!safeSlug(m?.id))return;
  const name=typeof m.name==='string'?m.name.replace(/[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,120):'';
  const inputs=new Map(list(m.input_modalities??m.architecture?.input_modalities)
    .map(x=>typeof x==='string'?[x,{}]:[x?.type,x?.supported_inputs??{}]));
  const typed=list(m.output_modalities).find(x=>x?.type===output)?.supported_parameters;
  const p={...m.supported_parameters,...typed};
  const spec={id:m.id,name:name||m.id,output,modes:[],options:[],promptMax:advertisedPromptMax(p)??advertisedPromptMax(m)??20000,promptRequired:true,
    docs:'https://openrouter.ai/'+m.id,
    ratios:strings(m.supported_aspect_ratios??p.aspect_ratio?.values),
    resolutions:strings(m.supported_resolutions??p.resolution?.values),
    durations:unique(m.supported_durations??p.duration?.values,x=>x===-1||Number.isInteger(x)&&x>0&&x<=3600)};
  if(spec.resolutions.length)spec.defaultResolution=spec.resolutions[0];
  const qualities=strings(m.supported_qualities??p.quality?.values);
  if(qualities.length)spec.options.push(select('routerQuality','Quality',qualities));
  if(p.seed||m.seed===true)spec.options.push(number('routerSeed','Seed',0,2147483647));
  if(output==='image')imageSpec(spec,p,inputs);
  else videoSpec(spec,m,p,inputs,typed);
  if(spec.modes.length)return spec;
}

async function endpoints(id,request){
  if(!safeSlug(id))return [];
  const response=await request(base+'/images/models/'+id+'/endpoints',{base,timeoutMs:7000});
  return response?.id===id?list(response.endpoints):[];
}
async function discover(key,request){
  await verify(key,request);
  const groups=await Promise.all(['image','video'].map(async output=>{
    const {data}=await request(base+'/'+output+'s/models',{base});
    if(!Array.isArray(data)||!data.length||data.length>5000)throw Error('OpenRouter returned an invalid '+output+' catalog.');
    const models=data.map(row=>modelSpec(row,output)).filter(Boolean);
    if(!models.length)throw Error('No usable OpenRouter '+output+' models found.');
    return models;
  }));
  const models=[...new Map(groups.flat().map(m=>[m.id,m])).values()];
  // Passthrough parameters are listed only in per-endpoint records. Failure to
  // read optional capabilities must never enable a switch or block discovery.
  const candidates=models.filter(m=>m.output==='image'&&/^(openai|black-forest-labs)\//.test(m.id));
  for(let i=0;i<candidates.length;i+=5)await Promise.all(candidates.slice(i,i+5).map(async m=>{
    const routes=await endpoints(m.id,request).catch(()=>[]);
    const supported=routes.filter(e=>e?.provider_slug==='openai'&&list(e.allowed_passthrough_parameters).includes('moderation')
       ||/^black-forest-labs(?:\/us-3)?$/.test(e?.provider_slug)&&list(e.allowed_passthrough_parameters).includes('safety_tolerance'));
    if(supported.length){
      m.lowModeration=true;
      m.moderationRoutes=[...new Set(supported.map(e=>e.provider_slug))];
    }
  }));
  return models;
}

function parameters(spec,input){
  const mode=spec.modes.find(m=>m.id===(input.mode??spec.modes[0].id));
  if(spec.unavailable||!mode)throw Error('Choose a supported OpenRouter model and mode.');
  if(![1,2,3,4].includes(input.outputs??1))throw Error('Choose between one and four outputs.');
  const active=forMode(spec,mode.id);
  const params={model:spec.id};
  if(mode.task)params.task=mode.task;
  for(const [name,wire,values] of [['ratio','aspect_ratio',active.ratios],
    ['resolution','resolution',active.resolutions],['duration','duration',active.durations]]){
    if(!values.length)continue;
    const value=input[name]??values[0];
    if(!values.includes(value))throw Error('Select a supported '+name+'.');
    params[wire]=value;
  }
  const keys={routerFormat:'output_format',routerBackground:'background',routerSeed:'seed',routerScale:'upscale_factor',
    routerCreativity:'creativity',routerCompression:'output_compression',generateAudio:'generate_audio',routerQuality:'quality'};
  for(const field of active.options){
    let value=input.options?.[field.id]??field.default;
    if(value==='')continue;
    const invalid=()=>Error('Choose a valid '+field.name+'.');
    if(field.type==='boolean'&&typeof value!=='boolean')throw invalid();
    if(field.type==='select'&&!field.values.includes(value))throw invalid();
    if(field.type==='number'){
      if(!['string','number'].includes(typeof value)||!String(value).trim())throw invalid();
      value=Number(value);
      if(!Number.isFinite(value)||value<field.min||value>field.max||field.step===1&&!Number.isInteger(value))throw invalid();
    }
    params[keys[field.id]]=field.id==='routerCreativity'?Number(value):value;
  }
  if(params.background==='transparent'&&params.output_format==='jpeg')throw Error('Choose PNG or WebP for transparency.');
  if(input.lowModeration===true){
    if(!spec.lowModeration||!spec.moderationRoutes?.length)throw Error('This model has no low moderation option.');
    params.provider={options:Object.fromEntries(spec.moderationRoutes.map(slug=>[slug,
      slug==='openai'?{moderation:'low'}:{safety_tolerance:input.refs?.length?4:5}]))};
  }
  return {mode,params};
}

function reference(ref){
  const {kind,role,file}=ref;
  if(file instanceof Blob){
    if(kind!=='image'||!file.size||!['image/png','image/jpeg','image/webp'].includes(file.type))
      throw Error('Use PNG, JPEG or WebP images and public HTTPS links for video or audio.');
    return {kind,role,file};
  }
  let url;
  if(typeof ref.url==='string'&&ref.url.length<=16384)try{url=new URL(ref.url)}catch{}
  if(url?.protocol!=='https:'||url.username||url.password||!url.hostname.includes('.')||
     /(^|\.)(local|localhost|internal)$/.test(url.hostname)||isIP(url.hostname))
    throw Error('Use a public HTTPS '+kind+' URL.');
  return {kind,role,url:url.href};
}
async function payload({params,refs}){
  const body={...params};
  for(const ref of refs){
    const type=ref.kind+'_url';
    const url=ref.url??'data:'+ref.file.type+';base64,'+Buffer.from(await ref.file.arrayBuffer()).toString('base64');
    const item={type,[type]:{url}};
    if(ref.role==='firstFrame'||ref.role==='lastFrame'){
      item.frame_type=ref.role==='firstFrame'?'first_frame':'last_frame';
      (body.frame_images??=[]).push(item);
    }else (body.input_references??=[]).push(item);
  }
  return body;
}

const unknown={unknown:true,usd:null,detail:'OpenRouter sets the final price by route, usage and output. Check the model pricing before confirming.'};
function estimate(amount,outputs,detail){
  return validMoney(amount)?{usd:Number((amount*outputs).toFixed(9)),detail:detail+' × '+outputs+' output'+(outputs===1?'':'s')+'. OpenRouter sets the final charge.'}:unknown;
}
function tokenEstimate(spec,params,outputs,suffix){
  // https://openrouter.ai/bytedance/seedance-2.0
  // Derive an estimate only for a unique catalog size with this short edge
  // and ratio. Other models need not use the same tokenization.
  const edge=params.resolution==='4K'?2160:parseInt(params.resolution,10);
  const [x,y]=String(params.aspect_ratio).split(':').map(Number);
  const sizes=spec.videoSizes.map(s=>s.split('x').map(Number))
    .filter(([w,h])=>Math.min(w,h)===edge&&Math.abs(w/h-x/y)<0.005);
  if(sizes.length!==1)return unknown;
  const [w,h]=sizes[0],rate=spec.rates['video_tokens'+suffix]??spec.rates.video_tokens;
  const tokens=w*h*params.duration*24/1024;
  return estimate(tokens*rate,outputs,'Approximately '+Math.ceil(tokens)+' output tokens at $'+(rate*1e6)+'/million');
}
function videoQuote(spec,params,refs,outputs){
  const {rates}=spec;
  if(!(params.duration>0)||refs.some(r=>r.kind!=='image')||rates.reference_images&&refs.length||
    rates.reference_input_images&&refs.length||params.task==='extend'||params.task==='edit')return unknown;
  const audio=(params.generate_audio??spec.audioDefault)?'_with_audio':'_without_audio';
  const suffix=params.resolution?'_'+params.resolution.toLowerCase():'';
  if(spec.videoSizes?.length&&rates.video_tokens)return tokenEstimate(spec,params,outputs,suffix);
  const price=(name)=>rates[name+suffix]??rates[name];
  const cents=price('cents_per_video_output_second')??price('cents_per_second_output');
  const rate=price('duration_seconds'+audio)??price('duration_seconds')??price('video_output_seconds')??cents/100;
  const inputs=(rates.cents_per_image_input??0)*refs.length/100;
  return estimate(rate*params.duration+inputs,outputs,'($'+rate+'/s × '+params.duration+'s'+(inputs?' + $'+inputs+' inputs':'')+')');
}
function imageQuote(routes,params,count,outputs){
  // Only quote simple flat prices shared by all routes. Token, megapixel and
  // undocumented combinations must never appear as a zero-dollar generation.
  const prices=routes.map(route=>{
    const lines=list(route?.pricing);
    if(!lines.length||lines.some(p=>p?.unit!=='image'||!validMoney(p.cost_usd)))return;
    const output=lines.filter(p=>p.billable==='output_image');
    const extra=lines.filter(p=>['input_image','input_reference'].includes(p.billable));
    if(output.length+extra.length!==lines.length||extra.some(p=>p.variant))return;
    const match=output.filter(p=>!p.variant&&output.length===1||p.variant&&p.variant===params.resolution?.toLowerCase());
    if(match.length!==1)return;
    return match[0].cost_usd+extra.reduce((sum,p)=>sum+p.cost_usd*count,0);
  });
  return prices.length&&prices.every(x=>x===prices[0])?estimate(prices[0],outputs,'$'+prices[0]+' per image'):unknown;
}

function videoContent(task,job){
  // The signed URLs redirect. Use the authenticated, non-redirecting endpoint
  // only when its origin, path and output index match the completed task.
  const prefix='/videos/'+task+'/content?index=';
  const url=job.unsigned_urls?.[0];
  if(typeof url!=='string'||!url.startsWith(base+prefix)||!/^\d{1,3}$/.test(url.slice((base+prefix).length)))
    throw Error('OpenRouter returned an invalid video download URL.');
  return url.slice(base.length);
}

function createOpenRouter({id,models,results,request}){
  const {createMediaTasks}=require('./custom-media.cjs');
  const jobs=createMediaTasks({id,name:'OpenRouter',models,base,auth,results,request,videoContent});
  const pricing=new Map();
  function modelFor(name){
    const spec=models.find(m=>m.id===name);
    if(!spec)throw Error('Select an OpenRouter model.');
    return spec;
  }
  function build(input){
    const spec=modelFor(input.model);
    const {mode,params}=parameters(spec,input);
    const {prompt}=bindReferences(id,spec,input);
    if((typeof prompt!=='string'||!prompt.trim())&&spec.promptRequired)throw Error('Enter a prompt.');
    if(typeof prompt==='string'&&prompt.trim())params.prompt=prompt;
    const refs=(input.refs??[]).map(reference);
    if(refs.length>16)throw Error('Use up to 16 references.');
    for(const role of mode.roles)if(refs.filter(r=>r.role===role.id).length<role.min)
      throw Error('Add the required reference for '+role.name+'.');
    if(!params.prompt&&!refs.length)throw Error('Add a prompt or a reference.');
    return {params,refs};
  }
  async function quote(input){
    const spec=modelFor(input.model);
    const {params}=parameters(spec,input);
    const refs=input.refs??[],outputs=input.outputs??1;
    if(!Array.isArray(refs)||refs.length>16)throw Error('Use up to 16 references.');
    if(spec.output==='video')return videoQuote(spec,params,refs,outputs);
    if(spec.id.endsWith(':free'))return estimate(0,outputs,'Free model');
    let entry=pricing.get(spec.id);
    if(!entry||entry.until<Date.now()){
      entry={until:Date.now()+900000,routes:endpoints(spec.id,request).catch(()=>{pricing.delete(spec.id);return []})};
      pricing.set(spec.id,entry);
    }
    return imageQuote(await entry.routes,params,refs.length,outputs);
  }
  async function generate(model,prepared,key){
    validateKey(key);
    if(model!==prepared.params.model)throw Error('Model changed. Review the generation again.');
    const body=await payload(prepared);
    return modelFor(model).output==='video'?jobs.generateVideo(model,body,key):jobs.generateImage(model,'/images',body,key);
  }
  return {build,quote,generate,poll:jobs.poll,validateTask:jobs.validateTask,validateKey,balance:key=>balance(key,request)};
}
module.exports={discover,createOpenRouter};
