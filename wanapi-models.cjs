'use strict';
const {bindReferences}=require('./reference-bindings.cjs');
// Native API contract: https://wanapi.app/docs/wan-3-0-prime-pro
// The model goes in the endpoint, never in the native JSON payload.
const {BlockList, isIP} = require('node:net');
const fields = {
  referenceImages:'reference_images', referenceVideos:'reference_videos',
  referenceAudios:'reference_audios', firstFrameImage:'first_frame', lastFrameImage:'last_frame'
};
const role = (id,name,kind,max) => ({id,name,kind,min:0,max});
const modes = [
  {id:'reference_to_video',name:'Multimodal reference',urls:true,roles:[
    role('referenceImages','Images','image',10),role('referenceVideos','Videos','video',5),
    role('referenceAudios','Audio','audio',5)
  ]},
  {id:'image_to_video',name:'Keyframes',roles:[
    role('firstFrameImage','First frame','image',1),role('lastFrameImage','Last frame','image',1)
  ]},
  {id:'text_to_video',name:'Text to video',roles:[]}
];
const models = [
  ['w3.0-video-prime-pro',' Prime Pro'], ['w3.0-video-pro',' Pro'],
  ['wan3.0-video-prime',' Prime'], ['wan3.0-video','']
].map(([id,suffix]) => ({
  id,name:'Wan 3.0'+suffix,output:'video',modes,promptMax:20000,promptRequired:false,
  docs:'https://wanapi.app/docs/wan-3-0'+suffix.toLowerCase().replaceAll(' ','-'),
  resolutions:id.endsWith('-pro')?['1080p','2k','4k']:['480p','720p','1080p'],
  ratios:['adaptive','16:9','4:3','1:1','3:4','9:16'],
  durations:[...Array.from({length:29},(_,i)=>i+2),-1],
  options:[
    {id:'generateAudio',name:'Output sound',type:'boolean',default:true},
    {id:'seed',name:'Seed',type:'number',default:'',min:0,max:2147483647},
    {id:'promptExtend',name:'Prompt rewriting',type:'boolean',default:true}
  ],
  // Pro routes have a fixed setting. Omit the optional parameter there.
  safetyFlags:id.endsWith('-pro')?[]:['nsfw_checker']
}));

function check(ok,message){if(!ok)throw Error(message)}
const privateIPs = new BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['224.0.0.0',3],
  ['::',127],['fc00::',7],['fe80::',10],['ff00::',8]]){
  privateIPs.addSubnet(ip,bits,isIP(ip)===6?'ipv6':'ipv4');
}
function mediaURL(value){
  const message='WanAPI requires a public, directly accessible HTTP or HTTPS URL.';
  check(typeof value==='string' && URL.canParse(value),message);
  const u=new URL(value), host=u.hostname.replace(/^\[|\]$|\.$/g,'');
  check(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password&&
    !/(^|\.)(localhost|local|internal)$/i.test(host)&&
    !(isIP(host)&&privateIPs.check(host,isIP(host)===6?'ipv6':'ipv4')),message);
  return value.trim();
}

const nativeAdditions=[];
function checkFilter(spec,input){
  if(spec?.safetyFlags.includes('nsfw_checker')&&input.lowModeration!==true&&(input.documentUrl||input.pageUrl)){
    throw Error('WanAPI does not accept documents or web pages with standard filtering. Remove the document or page to continue.')
  }
}
function build(input){
  const spec=models.find(m=>m.id===input.model)||nativeAdditions.find(m=>m.id===input.model);
  check(spec,'Select a supported WanAPI model.');
  const mode=spec.modes.find(m=>m.id===input.mode);
  check(mode,'Select a supported creation mode.');
  input=bindReferences('wanapi',spec,input);
  const {options={},refs=[]}=input;
  check(Array.isArray(refs)&&options&&typeof options==='object'&&!Array.isArray(options),'Invalid reference or output settings.');
  const body={
    resolution:String(input.resolution??'1080p').toLowerCase(),ratio:input.ratio??'adaptive',
    duration:Number(input.duration??5),audio:options.generateAudio??true,
    prompt_extend:options.promptExtend??true
  };
  if(spec.safetyFlags.includes('nsfw_checker'))body.nsfw_checker=input.lowModeration!==true;
  check(spec.resolutions.includes(body.resolution),'Choose a resolution supported by this WanAPI model.');
  check(spec.ratios.includes(body.ratio),'Unsupported aspect ratio.');
  check(spec.durations.includes(body.duration),'Use 2–30 seconds or Smart duration.');
  check(typeof body.audio==='boolean'&&typeof body.prompt_extend==='boolean','Invalid sound or prompt rewriting setting.');
  if(options.seed!=null&&String(options.seed).trim()){
    const seed=Number(options.seed);
    check(['number','string'].includes(typeof options.seed)&&Number.isInteger(seed)&&seed>=0&&seed<=2147483647,
      'Seed must be a whole number from 0 to 2147483647.');
    body.seed=seed;
  }
  check(!(input.documentUrl&&input.pageUrl),'Choose one document or web page.');
  if(input.documentUrl||input.pageUrl){
    check(mode.urls,'Documents and web pages require multimodal reference mode.');
    checkFilter(spec,input);
    body[input.documentUrl?'file':'link']=mediaURL(input.documentUrl||input.pageUrl);
  }
  let videoSeconds=0;
  for(const ref of refs){
    const slot=mode.roles.find(r=>r.id===ref?.role&&r.kind===ref.kind);
    check(slot,'A reference is incompatible with the selected mode.');
    const field=fields[slot.id],url=mediaURL(ref.url);
    if(slot.kind==='video'){
      const seconds=Number(ref.seconds);
      check(seconds>=1&&seconds<=15,'Each reference video must be 1–15 seconds long.');
      videoSeconds+=seconds;
    }
    if(slot.max===1){
      check(!body[field],'Use only one image for each keyframe.');
      body[field]=url;
    }else{
      const urls=body[field]??=[];
      check(urls.length<slot.max,slot.name+' allows up to '+slot.max+' files.');
      urls.push(url);
    }
  }
  check(videoSeconds<=15,'Reference videos cannot exceed 15 seconds in total.');
  check(videoSeconds+body.duration<=30,'Reference videos and output cannot exceed 30 seconds combined.');
  check(mode.id!=='image_to_video'||refs.length,'Add at least one keyframe.');
  const prompt=input.prompt??'';
  check(prompt||refs.length||body.file||body.link,'Enter a prompt or add a reference.');
  if(prompt)body.prompt=prompt;
  return body;
}
module.exports={models,build,mediaURL,nativeAdditions,checkFilter};

