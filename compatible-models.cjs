'use strict';

// Allow model namespaces and version tags, but never URL paths, markup or
// property names that have special behavior in an object-based lookup table.
function validId(id){
  return typeof id==='string'&&id.length<=256&&!id.includes('..')&&
    /^[a-z0-9_][a-z0-9_.-]*(?:[/:][a-z0-9_][a-z0-9_.-]*)*$/i.test(id)&&
    !id.split(/[/:]/).some(part=>part==='prototype'||Object.hasOwn(Object.prototype,part))
}
const kinds=['image','both','edit','video','video-ref'];
const tags=['@Image1','@image_1','@image1'];
const size=value=>typeof value==='string'&&/^[1-9]\d{0,4}x[1-9]\d{0,4}$/i.test(value.trim())?
  value.trim().toLowerCase():null;
const positiveInteger=value=>Number.isSafeInteger(value)&&value>0?value:null;
const advertisedInteger=value=>positiveInteger(typeof value==='string'&&/^\d+$/.test(value)?Number(value):value);

// Only named prompt limits and the prompt field's own length constraints
// describe characters. Context windows and token limits use different units.
const promptLimitKeys=['maxPromptCharacters','maxPromptChars','promptMaxCharacters','promptMaxChars',
  'promptCharacterLimit','promptCharLimit','promptLimitCharacters','promptLimitChars',
  'maxPromptLength','promptMaxLength','promptLengthLimit','promptMax']
  .flatMap(key=>[key,key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())]);
function advertisedPromptMax(model){
  for(const source of [model,model?.capabilities,model?.limits,model?.capabilities?.limits]){
    if(!source||typeof source!=='object')continue;
    for(const key of promptLimitKeys){
      const limit=advertisedInteger(source[key]);
      if(limit)return limit
    }
    for(const schema of [source,source.schema,source.inputSchema,source.input_schema,source.requestSchema,
      source.request_schema,source.parameters,source.supportedParameters,source.supported_parameters]){
      const prompt=schema?.properties?.prompt??schema?.prompt;
      const limit=advertisedInteger(prompt?.maxLength)||advertisedInteger(prompt?.max_length);
      if(limit)return limit
    }
  }
}

function normalizeManual(manual=[]){
  if(!Array.isArray(manual))throw Error('Provide a list of manual models.');
  const seen=new Set(),result=[];
  for(const model of manual){
    const id=typeof model?.id==='string'?model.id.trim():'';
    if(!validId(id))throw Error('Use a valid model ID with letters, numbers, dots, dashes, underscores, slashes or colons.');
    if(seen.has(id))throw Error('List each manual model only once.');
    seen.add(id);
    const {kind,rate,tagFormat}=model;
    if(!kinds.includes(kind))throw Error('Choose a supported image or video mode.');
    const entry={id,kind};
    for(const [field,parse] of [['sizes',size],['durations',positiveInteger]]){
      const list=model[field];
      if(list===undefined)continue;
      if(!Array.isArray(list)||Array.from(list).some(value=>!parse(value)))
        throw Error(field==='sizes'?'Use image or video sizes like 1024x1024.':'Use positive whole seconds for video durations.');
      if(field==='durations'&&list.length&&!kind.startsWith('video'))
        throw Error('Only video models accept durations.');
      if(list.length)entry[field]=[...new Set(list.map(parse))]
    }
    if(model.promptMax!==undefined){
      if(!positiveInteger(model.promptMax))throw Error('Enter a positive whole number of characters for the manual prompt limit.');
      entry.promptMax=model.promptMax
    }
    if(rate!==undefined){
      if(!Number.isFinite(rate)||rate<=0)throw Error('Enter a positive USD price per image or video second.');
      entry.rate=rate
    }
    if(tagFormat!==undefined){
      if(!tags.includes(tagFormat))throw Error('Select a supported image tag format.');
      entry.tagFormat=tagFormat
    }
    result.push(entry)
  }
  return result
}

// An ID-only /models response has no parameter schema. Use defaults only
// for recognizable media IDs actually advertised by this provider.
function known(id){
  const name=id.split('/').pop().toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/,'');
  if(/^gpt-image-(?:1(?:\.5|-mini)?|2(?:\.[56]-(?:sunburst|flare))?)$/.test(name)){
    const sizes=['1024x1024','1024x1536','1536x1024'];
    if(name.startsWith('gpt-image-2'))sizes.push('864x1536','1536x864','1152x2048','2048x1152','2160x3840','3840x2160');
    return {kind:'both',sizes,gpt:true}
  }
  if(/^sora-2(-pro)?$/.test(name)){
    const sizes=['720x1280','1280x720'];
    if(name==='sora-2-pro')sizes.push('1024x1792','1792x1024');
    return {kind:'video-ref',sizes,durations:[4,8,12]}
  }
  return {}
}
function values(value){
  if(Array.isArray(value))return value;
  if(typeof value==='string')return [value];
  if(value&&typeof value==='object')return Object.keys(value).filter(k=>value[k]===true);
  return []
}
function words(...fields){
  return new Set(fields.flatMap(values).filter(v=>typeof v==='string')
    .map(value=>value.toLowerCase().trim().replace(/[ -]/g,'_')))
}
const any=(set,...keys)=>keys.some(k=>set.has(k));
function discoverKind(model,defaults){
  const a=model.architecture,c=model.capabilities;
  const endpoints=[model.endpoint,model.endpoints,model.supported_endpoints,c?.endpoints]
    .flatMap(field=>typeof field?.path==='string'?[field]:values(field))
    .map(v=>typeof v==='object'?v?.path:v).filter(v=>typeof v==='string'&&v)
    .map(v=>v.trim().toLowerCase().replace(/^post\s+/,'').replace(/^\/?(?:v1\/)?/,'').replace(/\/$/,''));
  const routes=new Set(endpoints);
  const input=words(model.input_modalities,a?.input_modalities,c?.input_modalities,model.modalities?.input);
  const output=words(model.output_modalities,a?.output_modalities,c?.output_modalities,model.modalities?.output);
  if(typeof a?.modality==='string'&&a.modality.includes('->')){
    const [before,after]=a.modality.toLowerCase().split('->');
    before.split('+').forEach(v=>input.add(v.trim()));
    after.split('+').forEach(v=>output.add(v.trim()))
  }
  const hints=words(model.type,model.task,model.mode,c,a?.type,c?.type);
  const videoRef=any(input,'image','images')||any(hints,'image_to_video','input_reference','video_reference','video_ref')||
    (!input.size&&defaults.kind==='video-ref');
  const mode=(generate,edit,video)=>{
    if(video)return generate||edit?undefined:videoRef?'video-ref':'video';
    return generate?(edit?'both':'image'):edit?'edit':undefined
  };
  // Only the three routes implemented by the adapter may be selected.
  // A multimodal chat model may have image inputs but no image output.
  if(routes.size)return mode(any(routes,'images/generations','image_generation'),
    any(routes,'images/edits','image_edit'),any(routes,'videos','video_generation'));
  if(any(hints,'chat','chat_completion','chat_completions','audio','vision','embedding','embeddings','text','text_generation','moderation'))
    return;
  const image=any(output,'image','images'),video=any(output,'video','videos');
  if(output.size&&!image&&!video)return;
  const edits=any(hints,'edit','image_edit','image_editing','image_to_image','images/edits','both');
  const generates=any(hints,'image_generation','text_to_image','images/generations','both');
  const imageModel=image||any(hints,'image','images');
  const videoModel=video||any(hints,'video','videos','video_generation','text_to_video','image_to_video','video_ref');
  if(edits||generates)return mode(generates,edits,videoModel);
  if(imageModel||videoModel)return mode(imageModel,imageModel&&(any(input,'image','images')||
    (!input.size&&defaults.kind==='both')),videoModel);
  return defaults.kind
}
function choices(list,parse,defaults=[]){
  if(!Array.isArray(list))return defaults;
  return [...new Set(list.map(parse).filter(Boolean))]
}
function spec(entry,defaults,lowModeration){
  const {id,kind}=entry,video=kind.startsWith('video'),modes=[];
  const add=(action,name,refs)=>modes.push({id:action,name,documents:false,links:false,urls:refs,
    roles:refs?[{id:'referenceImages',kind:'image',name:'Images',min:video?0:1,max:video?1:16,maxBytes:49*1024**2}]:[]});
  if(video)add('generate','Generate video',kind==='video-ref');
  else{
    if(kind!=='edit')add('generate','Generate image',false);
    if(kind!=='image')add('edit','Edit image',true)
  }
  const result={id,name:id,output:video?'video':'image',modes,promptRequired:true,promptMax:entry.promptMax??32000,
    ratios:[],resolutions:entry.sizes??defaults.sizes??[],durations:video?(entry.durations??defaults.durations??[]):[],
    options:!video&&defaults.gpt?[{id:'quality',type:'select',name:'Quality',values:['auto','low','medium','high'],default:'auto'}]:[]};
  if(defaults.gpt&&result.resolutions.includes('1024x1024'))result.defaultResolution='1024x1024';
  if(lowModeration)result.lowModeration=true;
  if(entry.tagFormat)result.tagFormat=entry.tagFormat;
  if(entry.rate!==undefined)result.rate=entry.rate;
  return result
}
function listedModels(data){
  return Array.isArray(data)?data:Array.isArray(data?.data)?data.data:Array.isArray(data?.models)?data.models:[]
}
function modelIDs(data){
  return [...new Set(listedModels(data).map(row=>typeof row==='string'?row:row?.id).filter(validId))].slice(0,5000)
}
function compatibleModels(data,manual=[]){
  const models=new Map();
  const overrides=new Map(normalizeManual(manual).map(entry=>[entry.id,entry]));
  const list=listedModels(data);
  for(const item of list){
    const model=typeof item==='string'?{id:item}:item;
    if(!validId(model?.id)||models.has(model.id)||model.enabled===false||model.available===false||model.deprecated===true||
      ['disabled','retired','unavailable','deleted'].includes(model.status))continue;
    const {id,capabilities:c}=model,defaults=known(id),kind=discoverKind(model,defaults);
    // A manual task can identify a media model even when its catalog entry
    // advertises only the ID and limit. Keep the saved override itself blank.
    const override=overrides.get(id);
    if(!kind&&!override)continue;
    const promptMax=advertisedPromptMax(model);
    if(override)override.promptMax??=promptMax;
    if(!kind)continue;
    const entry={id,kind,promptMax};
    entry.sizes=choices(model.sizes??model.supported_sizes??model.resolutions??c?.sizes,size,defaults.sizes);
    entry.durations=choices(model.durations??model.supported_durations??c?.durations,advertisedInteger,defaults.durations);
    const tag=model.tag_format??model.tagFormat??c?.tag_format;
    if(tags.includes(tag))entry.tagFormat=tag;
    const low=model.lowModeration===true||model.low_moderation===true||any(words(c),'low_moderation','lowmoderation')||
      any(words(model.moderation_levels,c?.moderation_levels,model.moderation,c?.moderation),'low');
    const video=kind.startsWith('video');
    const rate=video?model.usd_per_second??model.pricing?.usd_per_second:model.usd_per_image??model.pricing?.usd_per_image;
    if(Number.isFinite(rate)&&rate>0)entry.rate=rate;
    models.set(id,spec(entry,defaults,low))
    const limit=model.max_input_images??c?.max_input_images;
    if(Number.isInteger(limit)&&limit>0)for(const m of models.get(id).modes)for(const role of m.roles)role.max=Math.min(limit,role.max);
  }
  for(const entry of overrides.values()){
    const defaults=known(entry.id);
    const video=entry.kind.startsWith('video'),prior=models.get(entry.id);
    const compatible=defaults.kind?.startsWith('video')===video;
    const sameOutput=prior&&prior.output===(video?'video':'image');
    // A local rate or tag override shouldn't discard advertised capabilities.
    if(sameOutput){
      entry.sizes??=prior.resolutions;
      entry.durations??=prior.durations;
      entry.tagFormat??=prior.tagFormat
    }
    const revised=spec(entry,compatible?defaults:{},sameOutput&&prior.lowModeration);
    if(sameOutput){
      if(prior.rate&&revised.rate===undefined)revised.rate=prior.rate;
      for(const mode of revised.modes)for(const role of mode.roles){
        const match=prior.modes.find(m=>m.id===mode.id)?.roles.find(r=>r.id===role.id);
        if(match)role.max=match.max
      }
    }
    models.set(entry.id,revised)
  }
  return [...models.values()]
}
module.exports={compatibleModels,normalizeManual,modelIDs,advertisedPromptMax};
