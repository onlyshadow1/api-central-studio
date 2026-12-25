'use strict';
const {bindReferences}=require('./reference-bindings.cjs');
const {advertisedPromptMax}=require('./compatible-models.cjs');

// https://docs.sogni.ai/models/seedream-5-5-uncensored/
// https://socket.sogni.ai/api/v1/models/tiers (Seedream 5.5, December 2026)
const id='seedream-5-5-uncensored';
const extra=require('./sogni-extra.cjs');
const ratios=['1:1','4:3','3:4','16:9','9:16','3:2','2:3','21:9'];
const sizes={
  '1k':[[1024,1024],[1152,864],[864,1152],[1424,800],[800,1424],[1248,832],[832,1248],[1568,672]],
  '1.5k':[[1536,1536],[1792,1344],[1344,1792],[2048,1152],[1152,2048],[1872,1248],[1248,1872],[2352,1008]],
  '2k':[[2048,2048],[2368,1776],[1776,2368],[2816,1584],[1584,2816],[2496,1664],[1664,2496],[3136,1344]],
  '4k':[[2880,2880],[3264,2448],[2448,3264],[3840,2160],[2160,3840],[3504,2336],[2336,3504],[4368,1872]]
};
const mode=(id,name,min,max)=>({
  id,name,urls:true,documents:false,links:false,
  roles:[{id:'referenceImages',kind:'image',name:'Reference images',min,max}]
});
const model={
  id,name:'Seedream 5.5 Uncensored',output:'image',nativeTags:true,
  docs:'https://docs.sogni.ai/models/seedream-5-5-uncensored/',
  promptMax:20000,promptRequired:false,ratios,resolutions:Object.keys(sizes),durations:[],
  outputCounts:Array.from({length:16},(_,i)=>i+1),sizes,defaultRatio:'1:1',defaultResolution:'1.5k',
  modes:[mode('create','Create or edit image',0,10),mode('layers','Split into layers',1,1)],
  options:[
    {id:'sogniFormat',name:'Output format',type:'select',values:['PNG','JPG','WebP'],default:'PNG',modes:['create']},
    {id:'sogniBackground',name:'Background',type:'select',values:['Opaque','Transparent','Auto'],default:'Opaque',modes:['create']},
    {id:'sogniStyle',name:'Style prompt',type:'text',default:'',modes:['create']},
    {id:'sogniWidth',name:'Custom width (px)',type:'number',min:240,max:11520,default:'',modes:['create']},
    {id:'sogniHeight',name:'Custom height (px)',type:'number',min:240,max:11520,default:'',modes:['create']},
    {id:'sogniLayerSize',name:'Layer resolution',type:'select',values:['1K','1.5K','2K'],default:'1.5K',modes:['layers']},
    {id:'sogniMaxLayers',name:'Maximum layers (1–99)',type:'number',min:1,max:99,default:16,modes:['layers']},
    {id:'sogniRecognizeText',name:'Recognize text',type:'boolean',default:false,modes:['layers']}
  ]
};

function dimensions(input,spec){
  const {sogniWidth:w,sogniHeight:h}=input.options||{};
  if((w??'')!==''||(h??'')!==''){
    const width=Number(w),height=Number(h),pixels=width*height;
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0)
      throw Error('Fill in both custom dimensions using whole pixels.');
    const limit=spec.isSeedream50?4194304:8294400;
    if(pixels<921600||pixels>limit||Math.max(width,height)>16*Math.min(width,height))
      throw Error('Use 921,600–'+limit.toLocaleString('en-US')+' pixels with an aspect ratio between 1:16 and 16:1.');
    return {width,height};
  }
  const res=String(input.resolution||model.defaultResolution).toLowerCase();
  const dims=Object.hasOwn(spec.sizes,res)&&spec.sizes[res][ratios.indexOf(input.ratio||model.defaultRatio)];
  if(!dims)throw Error('Select a supported Seedream aspect ratio and resolution.');
  return {width:dims[0],height:dims[1]};
}

function source(value){
  if(typeof value==='string'&&/^sogni-local:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))return value;
  if(typeof value==='string'&&URL.canParse(value)){
    const url=new URL(value);
    if(url.protocol==='https:'&&!url.username&&!url.password)return value;
  }
  throw Error('Choose a local image or a public HTTPS image link.');
}
function project(input,estimate){
  const spec=registry.get(input.model);
  if(!spec)throw Error('Unknown Sogni model.');
  if(!spec.seedream)return extra.project(spec,estimate?input:bindReferences('sogni',spec,input),estimate,source);
  const {mode='create',refs=[]}=input;
  const selected=model.modes.find(m=>m.id===mode);
  if(!selected)throw Error('Choose a Sogni image mode.');
  if(mode==='layers'&&(input.outputs??1)!==1)throw Error('Choose one output when splitting an image into layers.');
  const role=selected.roles[0];
  if(!Array.isArray(refs)||refs.some(r=>r?.kind!=='image'||r.role!==role.id)||input.pageUrl||input.documentUrl)
    throw Error('Sogni Create accepts image references only.');
  if(refs.length>role.max||(!estimate&&refs.length<role.min))
    throw Error(mode==='layers'?'Select exactly one source image to split into layers.':'Use up to ten reference images.');
  if(!estimate)input=bindReferences('sogni',spec,input);
  const o=input.options||{};
  const prompt=estimate?'':String(input.prompt||'');
  if(mode==='create'&&!estimate&&!prompt.trim())throw Error('Describe the image or the edit you want.');
  // Preserve the editable draft's native tags. Only convert the provider-facing prompt.
  const b={type:'image',network:spec.network,tokenType:'spark',modelId:spec.id,positivePrompt:prompt,numberOfMedia:1,
    disableNSFWFilter:input.lowModeration===true};
  if(estimate)b.contextImages=Array(mode==='layers'?1:refs.length).fill('placeholder');
  else if(refs.length)b.contextImages=refs.map(r=>source(r.url));
  if(mode==='layers'){
    const size=String(o.sogniLayerSize||'1.5K').toUpperCase();
    const max=Number(o.sogniMaxLayers===''?16:o.sogniMaxLayers??16);
    if(!['1K','1.5K','2K'].includes(size))throw Error('Choose a layer resolution of 1K, 1.5K or 2K.');
    if(!Number.isInteger(max)||max<1||max>99)throw Error('Choose 1–99 layers above the base image.');
    if(spec.isSeedream50)return {...b,outputFormat:'png',seedreamLayerDecomposition:true,seedreamLayerSize:size};
    return {...b,outputFormat:'png',seedreamLayerDecomposition:true,seedreamLayerSize:size,
      seedreamLayerMaxImages:max+1,seedreamLayerTextRecognition:o.sogniRecognizeText===true};
  }
  const outputFormat=String(o.sogniFormat||'png').toLowerCase(),seedreamBackground=String(o.sogniBackground||'opaque').toLowerCase();
  if(!estimate&&o.sogniStyle?.trim())b.stylePrompt=o.sogniStyle.trim();
  if(spec.isSeedream50){
    if(!['png','jpg','webp'].includes(outputFormat))throw Error('Choose an available output format.');
    return {...b,...dimensions(input,spec),outputFormat};
  }
  if(!['png','jpg','webp'].includes(outputFormat)||!['opaque','transparent','auto'].includes(seedreamBackground))
    throw Error('Choose an available output format and background.');
  if(outputFormat==='jpg'&&seedreamBackground!=='opaque')throw Error('Choose PNG or WebP for automatic or transparent backgrounds.');
  return {...b,...dimensions(input,spec),outputFormat,seedreamBackground};
}
function build(input){return project(input,false)}

function listPrice(b){
  const pixels=b.width*b.height;
  // Decomposition reserves the maximum 2K per returned image, including the base.
  const base=b.seedreamLayerDecomposition?10.5*b.seedreamLayerMaxImages:pixels<=2601124?6:pixels<=4624220?10.5:23.7;
  const spark=base+2.4*b.contextImages.length;
  return {spark,usd:spark*0.005};
}
async function quote(input,key,estimateAPI){
  const b=project(input,true),outputs=input.outputs??1;
  if(input.model!==id)return extra.quote(registry.get(input.model),b,outputs,key,estimateAPI);
  if(!model.outputCounts.includes(outputs))throw Error('Choose one to sixteen images.');
  let price=listPrice(b),live=false;
  if(key){
    try{
      const estimate=await (estimateAPI||require('./sogni-transport.cjs').estimateAPI)(b,key);
      const spark=Number(estimate.spark),usd=Number(estimate.usd);
      if(Number.isFinite(spark)&&spark>0&&Number.isFinite(usd)&&usd>0){price={spark,usd};live=true}
    }catch{/* The public list-price estimate remains available while disconnected. */}
  }
  const credits=Number((price.spark*outputs).toFixed(6)),usd=Number((price.usd*outputs).toFixed(8));
  const smart=!!b.seedreamLayerDecomposition;
  const summary=smart?b.seedreamLayerSize+' · base plus up to '+(b.seedreamLayerMaxImages-1)+' layers. You pay for the images returned.':
    b.width+' × '+b.height+' · '+b.contextImages.length+' reference images per request.';
  const detail=(live?'Sogni account estimate':'Sogni list price before membership discounts')+' · '+summary+
    ' '+outputs+' × '+Number(price.spark.toFixed(6))+' Premium Spark. Free Spark cannot be used.';
  return {credits,usd,smart,detail,offline:false,live};
}
const models=[];
let registry=new Map();
function installMedia(rows){
  const original=rows.find(r=>r.id===id)||{id,network:'fast',referenceKind:'contextImages',tier:{premiumOnly:true}};
  const next=new Map([[id,{...model,...extra.metadata(original),seedream:true,
    promptMax:advertisedPromptMax(original.tier)??model.promptMax}]]);
  for(const row of rows){
    if(row.id===id)continue;
    if(next.has(row.id))throw Error('Duplicate Sogni model.');
    let spec;
    if(/^seedream-5-(0-pro(-uncensored)?|5)$/.test(row.id)){
      const isSeedream50=row.id.startsWith('seedream-5-0');
      spec={...model,id:row.id,name:row.name,...extra.metadata(row),seedream:true,isSeedream50,
        promptMax:advertisedPromptMax(row.tier)??model.promptMax,
        docs:'https://docs.sogni.ai/models/'+row.id+'/'};
      if(isSeedream50){
        spec.sizes={'1k':sizes['1k'],'1.5k':sizes['1.5k'],'2k':[[2048,2048],[2304,1728],[1728,2304],[2560,1440],[1440,2560],[2496,1664],[1664,2496],[3024,1296]]};
        spec.resolutions=Object.keys(spec.sizes);
        spec.options=spec.options.filter(o=>!['sogniBackground','sogniMaxLayers','sogniRecognizeText'].includes(o.id));
      }
    }else spec=extra.describe(row,mode);
    next.set(row.id,spec);
  }
  registry=next;
  models.splice(0,models.length,...next.values());
  return models;
}
installMedia(require('./sogni-catalog.json'));
module.exports={models,build,quote,installMedia};
