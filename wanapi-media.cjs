'use strict';
const {bindReferences}=require('./reference-bindings.cjs');
// Media APIs with a model in the body. The original four Wan routes use a
// different protocol and remain in wanapi-models.cjs.
const {mediaURL}=require('./wanapi-models.cjs');
const families={
  seedance:['/v1/videos','/v1/videos/'],
  happywan:['/happywan/v1/videos/generations','/happywan/v1/tasks/'],
  muse:['/muse-video/v1/videos/generations','/muse-video/v1/tasks/'],
  seedream:['/seedream/v1/images/generations','/seedream/v1/images/generations/'],
  seedream55:['/seedream55/v1/images/generations','/seedream55/v1/tasks/']
};
const role=(id,name,kind,max,min=0)=>({id,name,kind,max,min});
const range=(start,end)=>Array.from({length:end-start+1},(_,i)=>start+i);
const sound={id:'generateAudio',name:'Output sound',type:'boolean',default:true};
const flag=(id,name)=>({id,name,type:'boolean',default:false});
const allRatios=['adaptive','16:9','9:16','1:1','4:3','3:4','21:9'];
const tiers=['480p','720p','1080p'];
function describe(id,name,wanFamily,wire,resolutions){
 const happy=wanFamily==='happywan',seed=wanFamily==='seedance',flash=seed&&id.endsWith('-flash'),muse=wanFamily==='muse';
 const image=wanFamily==='seedream'||wanFamily==='seedream55',long=seed&&!id.startsWith('seedance-2-0');
 const max=happy?45:long?30:15;
 const modes=[{id:image?'reference_to_image':'reference_to_video',name:image||muse?'Image references':'Multimodal reference',urls:true,links:false,documents:false,roles:[
   role('referenceImages','Images','image',happy?50:long&&!flash?30:image||flash?10:9),
   ...(!image&&!muse?[role('referenceVideos','Videos','video',happy||long&&!flash?10:flash?5:3),role('referenceAudios','Audio','audio',happy||long&&!flash?10:flash?5:3)]:[])
 ]}];
 if(happy||seed)modes.push({id:'image_to_video',name:'Keyframes',roles:[
   role('firstFrameImage','First frame','image',1,seed?1:0),role('lastFrameImage','Last frame','image',1)
 ],...(long?{ratios:['adaptive']}:{})});
 modes.push({id:image?'text_to_image':'text_to_video',name:image?'Text to image':'Text to video',roles:[]});
 return {id,name,wire,wanFamily,docs:'https://wanapi.app/docs/'+id,output:image?'image':'video',modes,promptMax:20000,promptRequired:!!(image||muse||flash),
   resolutions,ratios:image?[]:muse?['16:9','9:16','1:1','4:3','3:4','2:3','3:2']:flash?allRatios.slice(1):allRatios,
   durations:image?[]:muse?[10,20,30,40,50,60]:[...range(happy?2:4,max),...(flash?[]:[-1])],
   options:image?[flag('wanPng','PNG output'),flag('wanTransparent','Transparent background (PNG)'),flag('wanWatermark','Watermark')]:muse?[]:[sound],
   safetyFlags:muse?[]:[wanFamily==='seedream'?'nsfw_checker':'content_filter']
 }
}
const base=[
 ...[['2.5','',tiers],['2.0','',[...tiers,'4k']],['2.0',' Fast',tiers.slice(0,2)],['2.0',' Mini',tiers.slice(0,2)],['2.5',' Flash',tiers.slice(0,2)]].map(([v,x,res])=>{
   const key='seedance-'+v+x.toLowerCase().replace(' ','-');
   return describe(key.replace('.','-'),'Seedance '+v+x,'seedance','bytedance/'+key,res)
 }),
 describe('happywan','HappyWan','happywan','happywan',tiers),
 describe('happywan-prime','HappyWan Prime','happywan','happywan-prime',tiers),
 describe('muse-video','Muse Video','muse','muse-video',['720p']),
 describe('seedream-5-0-pro','Seedream 5.0 Pro','seedream','bytedance/seedream-5.0-pro',['1k','1.5k','2k']),
 describe('seedream-5-5','Seedream 5.5','seedream55','seedream-5-5',['1k','1.5k','2k','3840x2160','2160x3840'])
];
const extras=base.slice();
function check(ok,message){if(!ok)throw Error(message)}
function mime(ref){
 const ext=new URL(ref.url).pathname.split('.').at(-1).toLowerCase();
 return ref.kind==='video'?ext==='mov'?'video/quicktime':'video/mp4':
   'image/'+({png:'png',gif:'gif',webp:'webp',bmp:'bmp',tif:'tiff',tiff:'tiff',heif:'heif',heic:'heic'}[ext]||'jpeg')
}
function buildMedia(spec,input){
 const {wanFamily:family,wire:model}=spec,mode=spec.modes.find(m=>m.id===input.mode);
 check(mode,'Select a valid creation mode.');
 input=bindReferences('wanapi',spec,input);
 const {refs=[],options={},resolution=spec.resolutions[0],duration=spec.durations[0],ratio=(mode.ratios||spec.ratios)[0]}=input;
 check(Array.isArray(refs)&&options&&typeof options==='object'&&!input.pageUrl&&!input.documentUrl,'Use only supported reference media.');
 check(spec.resolutions.includes(resolution),'Unsupported resolution.');
 const image=spec.output==='image',happy=family==='happywan',seed=family==='seedance';
 if(!image)check((mode.ratios||spec.ratios).includes(ratio)&&spec.durations.includes(duration),'Unsupported aspect ratio or duration.');
 for(const o of spec.options)check(options[o.id]===undefined||typeof options[o.id]==='boolean','Invalid output option.');
 const byRole={};
 for(const r of refs){
   const slot=mode.roles.find(t=>t.id===r?.role&&t.kind===r.kind);
   check(slot,'Unsupported reference.');
   const list=byRole[r.role]??=[];check(list.length<slot.max,'Too many '+slot.name+' references.');list.push(mediaURL(r.url))
 }
 if(mode.id==='image_to_video')check(refs.length&&(!seed||byRole.firstFrameImage),'Select a valid first frame.');
 const max=happy?45:spec.durations.includes(30)?30:15;
 for(const kind of ['video','audio']){
   let total=0;
   for(const r of refs.filter(r=>r.kind===kind)){
     if(kind==='audio'&&r.seconds==null)continue;
     check(Number.isFinite(r.seconds)&&r.seconds>0&&(!seed||r.seconds>=2),'Check the reference '+kind+' duration.');total+=r.seconds;
   }
   check(total<=max,'Reference '+kind+'s cannot exceed '+max+' seconds in total.')
 }
 const prompt=input.prompt||'';
 check(prompt||!spec.promptRequired&&refs.length,'Enter a prompt.');
 const body={model,...(prompt?{prompt}:{})},images=byRole.referenceImages;
 const filter=spec.safetyFlags.length?{[spec.safetyFlags[0]]:input.lowModeration!==true}:{};
 if(image){
   return {...body,size:resolution.replace('k','K'),...(images?{image:images}:{}),
     output_format:options.wanPng||options.wanTransparent?'png':'jpeg',background:options.wanTransparent?'transparent':'opaque',
     watermark:!!options.wanWatermark,...filter}
 }
 if(family==='muse')return {...body,aspect_ratio:ratio,duration,...(images?{image_urls:images}:{})};
 if(happy){
   const map={referenceImages:'reference_images',referenceVideos:'reference_videos',referenceAudios:'reference_audios',firstFrameImage:'first_frame',lastFrameImage:'last_frame'};
   for(const [k,list] of Object.entries(byRole))body[map[k]]=k.endsWith('FrameImage')?list[0]:list;
   return {...body,ratio,duration,resolution,audio:options.generateAudio??true,reference_task_type:'auto',...filter}
 }
 const bytedance=filter;
 if(byRole.referenceAudios)bytedance.referenceAudio=byRole.referenceAudios;
 if(mode.id==='image_to_video'){
   body.frameImages=[{frameType:'first_frame',image:byRole.firstFrameImage[0]}];
   if(byRole.lastFrameImage)body.frameImages.push({frameType:'last_frame',image:byRole.lastFrameImage[0]});
 }else if(refs.length){
   body.inputReferences=refs.filter(r=>r.kind!=='audio').map(r=>({type:'url',url:mediaURL(r.url),mediaType:mime(r)}));
   if(!body.inputReferences.length){
     check(spec.id==='seedance-2-5','Include an image or video with reference audio.');
     delete body.inputReferences
   }
 }
 return {...body,aspectRatio:ratio,resolution,duration,generateAudio:options.generateAudio??true,providerOptions:{bytedance}}
}
module.exports={base,extras,describe,families,buildMedia};

