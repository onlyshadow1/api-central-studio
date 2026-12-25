'use strict';
const {advertisedPromptMax}=require('./compatible-models.cjs');
// Sogni image catalog parameters are translated into the same option schema
// used by API Central. No API calls or file reads are performed here.
function metadata(row){
  return {network:row.network,availableNetworks:row.availableNetworks,tags:row.tags,
    // The SDK accepts a project-level request. Sogni still decides which policies apply.
    lowModeration:true,
    legacyCoreML:row.id.startsWith('coreml-'),premiumOnly:!!row.tier.premiumOnly,
    consentRequired:/^seedream-.*-uncensored$/.test(row.id),
    sogniSource:row.referenceKind==='none'?null:row.referenceKind};
}
const select=(id,name,values,def=values[0])=>({id,name,type:'select',values,default:def});
const numeric=(id,name,min,max,def,step=1)=>({id,name,type:'number',min,max,step,default:def});
const flag=(id,name,def)=>({id,name,type:'boolean',default:def});
// The discovery API labels legacy samplers for display. The SDK's ModelOptions
// validator checks their machine aliases, including on the relaxed network.
const samplerAliases=new Map([
  ['Euler','euler'],['Euler a','euler_a'],['DPM++ 2M','dpmpp_2m'],
  ['DPM++ 2M SDE','dpmpp_2m_sde'],['DPM++ SDE','dpmpp_sde'],
  ['LCM (Latent Consistency Model)','lcm'],['DPM Solver Multistep (DPM-Solver++)','dpm_pp'],
  ['PNDM (Pseudo-linear multi-step)','pndm_plms'],['Discrete Flow Sampler (SD3)','dfs_sd3']
]);
const presets={'1:1':[1,1],'4:3':[4,3],'3:4':[3,4],'16:9':[16,9],'9:16':[9,16],'3:2':[3,2],'2:3':[2,3]};
function sizing(row){
  const t=row.tier;
  if(t.isUpscale||t.requiresStartingImage)return {ratios:[],resolutions:[]};
  if(t.sizes?.length){
    const resolutions=t.sizes.filter(d=>/^\d+x\d+$/.test(d));
    if(resolutions.length)return {ratios:[],resolutions,defaultResolution:resolutions[0]};
  }
  const side=Number(t.width?.default||t.defaultSize||Number(row.tierId.split('_').pop())||1024);
  if(t.fixedSizes?.length){
    const resolutions=t.fixedSizes.map(d=>d.join('x'));
    return {ratios:[],resolutions,defaultResolution:resolutions.find(d=>d===side+'x'+side)||resolutions[0]};
  }
  const ratios=[],dims=[],step=t.width?.step||16;
  const snap=n=>Math.round(n/step)*step;
  const ok=(v,c)=>!c||v>=c.min&&v<=c.max&&(v-c.min)%c.step===0;
  for(const [label,[w,h]] of Object.entries(presets)){
    if(label!=='1:1'&&!t.width)continue;
    const pair=[snap(side*Math.sqrt(w/h)),snap(side*Math.sqrt(h/w))];
    if(!ok(pair[0],t.width)||!ok(pair[1],t.height))continue;
    ratios.push(label);dims.push(pair);
  }
  const res=side+'px';
  return {ratios,resolutions:[res],sizes:{[res]:dims},defaultRatio:ratios[0],defaultResolution:res};
}
function describe(row,mode){
  const {id,name,tier:t,minRefs,maxRefs}=row;
  const ming=!!t.mingLayerPricing,sam=id.startsWith('sam3_'),matte=id.startsWith('birefnet_');
  const tool=!!(t.requiresStartingImage||t.isUpscale),gpt=id.startsWith('gpt-image-');
  const options=[];
  const modeName=ming?'Split into layers':sam?'Segment image':matte?'Remove background':
    t.isUpscale?'Upscale image':minRefs?'Edit image':maxRefs?'Create or edit image':'Text to image';
  if(ming){
    options.push(select('sogniBucket','Layer resolution',['512','1024'],'1024'),numeric('sogniLayerCount','Layers',3,6,6));
  }else if(t.isUpscale){
    options.push(select('sogniScale','Upscale factor',t.templateVariants?.allowed||['x2','x4'],'x2'),
      numeric('sogniSourceWidth','Source width if unknown (px)',1,16384,''),
      numeric('sogniSourceHeight','Source height if unknown (px)',1,16384,''));
  }else if(sam||matte){
    options.push(flag('sogniApplyMask','Apply mask to source',true));
    if(sam)options.push(numeric('sogniThreshold','Mask threshold',0,1,0.5,0.01));
  }else{
    const formats=(t.outputFormats||['png','jpg','webp']).filter(f=>['png','jpeg','jpg','webp'].includes(f))
      .map(f=>f==='webp'?'WebP':f==='jpeg'?'JPG':f.toUpperCase());
    if(formats.length)options.push(select('sogniFormat','Output format',formats));
    if(gpt){
      if(t.qualities)options.push(select('sogniQuality','Quality',t.qualities,'medium'));
      if(t.complexities)options.push(select('sogniComplexity','Complexity',t.complexities,'medium'));
      if(t.backgrounds)options.push(select('sogniGptBackground','Background',t.backgrounds,'opaque'));
    }else{
      if(id.startsWith('ming_image_02_design_'))options.push(flag('sogniTransparent','Transparent background',false));
      if(row.referenceKind==='startingImage')options.push(numeric('sogniStrength','Starting image strength',0,1,0.5,0.01));
      if(!t.isExternalAPI){
        options.push(numeric('sogniSeed','Seed (blank for random)',0,4294967295,''));
        if(!id.startsWith('ming_'))options.push({id:'sogniNegative',name:'Negative prompt',type:'text',default:''});
        for(const [field,name,range] of [['sogniSteps','Steps',t.steps],['sogniGuidance','Guidance',t.guidance]])
          if(range&&range.min<range.max)options.push(numeric(field,name,range.min,range.max,range.default,range.step||10**-(range.decimals||0)));
        const sampler=t.comfySampler||t.scheduler,scheduler=t.comfyScheduler||t.timeStepSpacing;
        if(sampler?.allowed?.length>1)options.push(select('sogniSampler','Sampler',sampler.allowed,sampler.default));
        if(scheduler?.allowed?.length>1)options.push(select('sogniScheduler','Scheduler',scheduler.allowed,scheduler.default));
      }
    }
  }
  return {id,name,output:'image',nativeTags:true,docs:'https://docs.sogni.ai/models/',...metadata(row),...sizing(row),
    promptMax:sam?240:advertisedPromptMax(t)??20000,promptRequired:!tool||sam,durations:[],
    outputCounts:tool?[1]:Array.from({length:16},(_,i)=>i+1),
    modes:[mode(ming?'decompose':'create',modeName,minRefs,maxRefs)],options,
    steps:t.steps?.default,guidance:t.guidance?.default,tool,isUpscale:!!t.isUpscale};
}
function values(spec,options){
  const result={};
  for(const opt of spec.options){
    let v=options[opt.id]??opt.default;
    if(v==='')v=opt.default;
    if(opt.type==='number'&&v!==''){
      v=Number(v);
      const steps=(v-opt.min)/opt.step;
      if(!Number.isFinite(v)||v<opt.min||v>opt.max||Math.abs(steps-Math.round(steps))>1e-6)
        throw Error('Check '+opt.name+' for this model.');
    }
    if(opt.type==='select'&&!opt.values.includes(v))throw Error('Choose an available '+opt.name.toLowerCase()+'.');
    result[opt.id]=opt.type==='boolean'?v===true:v;
  }
  return result;
}
function dimensions(spec,input,o){
  if(spec.isUpscale){
    const width=Number(input.refs?.[0]?.width||o.sogniSourceWidth),height=Number(input.refs?.[0]?.height||o.sogniSourceHeight);
    if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=16384))
      throw Error('Choose a source image or enter its original dimensions to calculate the upscale price.');
    if(spec.id.startsWith('kandinsky_')){
      if(Math.min(width,height)<64)throw Error('Use a source at least 64 pixels per side.');
      return {width,height,templateVariant:o.sogniScale};
    }
    const out=n=>8*Math.round(n*Number(o.sogniScale.slice(1))/8);
    if(out(Math.min(width,height))<512||out(Math.max(width,height))>15360)throw Error('Choose an upscale factor that gives 512–15,360 pixels per side.');
    return {width:out(width),height:out(height)};
  }
  if(!spec.resolutions.length)return {};
  const res=input.resolution||spec.defaultResolution;
  if(!spec.resolutions.includes(res))throw Error('Select an available image resolution.');
  const pair=spec.sizes?spec.sizes[res][spec.ratios.indexOf(input.ratio||spec.defaultRatio)]:res.split('x').map(Number);
  if(!pair)throw Error('Select an available image ratio.');
  return {width:pair[0],height:pair[1]};
}
function project(spec,input,estimate,source){
  const {refs=[],options={}}=input,mode=spec.modes[0],role=mode.roles[0];
  if(input.mode&&input.mode!==mode.id)throw Error('Choose an available Sogni image mode.');
  if(!spec.outputCounts.includes(input.outputs??1))throw Error('Choose a supported output count.');
  if(!Array.isArray(refs)||refs.some(r=>r?.kind!=='image'||r.role!==role.id)||input.pageUrl||input.documentUrl)
    throw Error('Sogni Create accepts image references only.');
  if(refs.length>role.max||(!estimate&&refs.length<role.min))
    throw Error(role.max?'Choose '+(role.min===role.max?role.max:role.min+'–'+role.max)+' source image(s).':'This model only accepts a text prompt.');
  const prompt=estimate||!spec.promptRequired?'':input.prompt||'';
  if(!estimate&&spec.promptRequired&&!prompt)throw Error('Describe the image or edit you want.');
  const o=values(spec,options),id=spec.id;
  const b={type:'image',network:spec.network,tokenType:'spark',modelId:id,numberOfMedia:1,numberOfPreviews:0,
    positivePrompt:prompt,disableNSFWFilter:input.lowModeration===true,outputFormat:(o.sogniFormat||'png').toLowerCase(),
    steps:o.sogniSteps??spec.steps,...dimensions(spec,input,o)};
  if(b.width)b.sizePreset='custom';
  const images=estimate?Array(Math.max(role.min,refs.length)).fill('placeholder'):refs.map(r=>source(r.url));
  if(images.length&&spec.sogniSource==='contextImages')b.contextImages=images;
  if(images.length&&spec.sogniSource==='startingImage'){
    b.startingImage=images[0];
    if(o.sogniStrength!==undefined)b.startingImageStrength=o.sogniStrength;
  }
  if(spec.guidance!==undefined)b.guidance=o.sogniGuidance??spec.guidance;
  if(o.sogniSeed!==undefined&&o.sogniSeed!=='')b.seed=o.sogniSeed;
  if(o.sogniNegative&&!estimate)b.negativePrompt=String(o.sogniNegative);
  if(o.sogniSampler)b.sampler=samplerAliases.get(o.sogniSampler)||o.sogniSampler;
  if(o.sogniScheduler)b.scheduler=o.sogniScheduler.toLowerCase().replaceAll(' ','_');
  if(o.sogniQuality)b.gptImageQuality=o.sogniQuality;
  if(o.sogniComplexity)b.gptImageComplexity=o.sogniComplexity;
  if(o.sogniGptBackground)b.gptImageBackground=o.sogniGptBackground;
  if(o.sogniTransparent){
    if(images.length)throw Error('Transparent generation requires a text prompt without a reference image.');
    b.transparentBackground=true;
  }
  if(b.outputFormat==='jpg'&&(b.transparentBackground||b.gptImageBackground==='transparent'))
    throw Error('Choose PNG or WebP for transparent backgrounds.');
  if(mode.id==='decompose')b.mingLayers={mode:'general',bucket:Number(o.sogniBucket),layerCount:o.sogniLayerCount};
  if(id.startsWith('birefnet_'))b.applyMask=o.sogniApplyMask;
  if(id.startsWith('sam3_')){
    b.sam3Prompt={text:b.positivePrompt,applyMask:o.sogniApplyMask,threshold:o.sogniThreshold};
    b.positivePrompt='';
  }
  return b;
}
async function quote(spec,b,outputs,key,estimateAPI){
  if(!spec.outputCounts.includes(outputs))throw Error('Choose an available output count.');
  if(!key)throw Error('Connect a Sogni key to see the live price for this model.');
  const price=await (estimateAPI||require('./sogni-transport.cjs').estimateAPI)(b,key);
  const spark=Number(price?.spark),usd=Number(price?.usd);
  if(!(spark>0&&usd>0&&Number.isFinite(spark)&&Number.isFinite(usd)))throw Error('Sogni did not return a valid live price.');
  const summary=b.width?b.width+' × '+b.height+(b.templateVariant?' source · '+b.templateVariant:''):spec.modes[0].name;
  const detail='Sogni account estimate · '+summary+' · '+outputs+' × '+Number(spark.toFixed(6))+
    (spec.premiumOnly?' Premium Spark. Free Spark cannot be used.':' Spark.');
  return {credits:Number((spark*outputs).toFixed(8)),usd:Number((usd*outputs).toFixed(10)),smart:!!(b.seedreamLayerDecomposition||b.mingLayers),detail,offline:false,live:true};
}
module.exports={metadata,describe,project,quote};
