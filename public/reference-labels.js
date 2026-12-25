'use strict';
const ReferenceLabels=(()=>{
const order=typeof module!=='undefined'?require('./reference-order.js'):ReferenceOrder;

// The editor numbers thumbnails by media type. Providers instead group the
// same files into named fields (e.g. a source clip AND a list of other clips).
const fixed={
  firstFrame:'First frame',firstFrameImage:'First frame',lastFrame:'Last frame',
  lastFrameImage:'Last frame',sourceVideo:'Source video',sourceImage:'Subject image',
  referenceVideo:'Motion video',targetImage:'Target image',faceImage:'Face image',
  pod_target_audio_url:'Target audio'
};
const klingFields={firstFrameImage:'firstFrame',lastFrameImage:'lastFrame',
  middleFrameImages:'middleFrame',sourceVideo:'sourceVideo'};

function wireLabel(provider,spec,ref,position){
  const {kind,role}=ref,id=spec.id;
  const title=kind[0].toUpperCase()+kind.slice(1);
  if(provider==='gengen'&&id==='kling-4.0')
    return '@'+(klingFields[role]||kind)+position;
  if(fixed[role])return fixed[role];
  if(role==='middleFrameImages')return 'Middle frame '+position;
  if(provider==='apipod'){
    if(role==='pod_keyframe_urls')return '@keyframe_'+position;
    if(role==='pod_start_end_frames'||(role==='referenceImages'&&/^(kling-[34]\.0|magi-2(-lite)?)-i2v$/.test(id)))
      return position===1?'@first_frame':'@last_frame';
    if(spec.nativeTags||/^(minimax-h3-lite|magi-2-lite-r2v|seedance-2\.0-x-r2v)/.test(id))
      return order.label(kind,position,true);
    if(/^happywan(-prime)?-r2v$/.test(id)&&kind==='image')return 'Figure '+position;
    if(/^(happywan|kling-4\.0-r2v|genjutsu|magi-2-r2v)/.test(id))return order.label(kind,position);
    if(role==='pod_video_url')return 'Source video';
    if(role==='pod_image_url')return 'Source image';
  }
  const label=title+' '+position;
  return provider==='gengen'&&id.startsWith('happyhorse-')?'['+label+']':label;
}

function referenceSlots(provider,spec,input){
  const mode=spec.modes.find(m=>m.id===(input.mode??spec.modes[0]?.id));
  if(!mode)throw Error('Select a supported reference mode.');
  const refs=input.refs??[];
  if(!Array.isArray(refs))throw Error('Invalid references.');
  const counts=new Map(),numbers=new Map();
  const style=order.tagStyle(mode.tagFormat??spec.tagFormat);
  const labels=refs.map(ref=>{
    const role=mode.roles.find(r=>r.id===ref?.role&&r.kind===ref.kind);
    if(!role||ref.empty)throw Error('Missing or incompatible reference. Check the files for this mode.');
    const pos=(counts.get(role.id)||0)+1;
    counts.set(role.id,pos);
    if(pos>role.max||role.multiple===false&&pos>1)throw Error('Too many references for '+role.name+'.');
    if(style===undefined)return wireLabel(provider,spec,ref,pos);
    const n=(numbers.get(ref.kind)||0)+1;
    numbers.set(ref.kind,n);
    return order.label(ref.kind,n,style);
  });
  return {mode,labels};
}

function translator(provider,spec,input){
  const {mode,labels}=referenceSlots(provider,spec,input);
  const refs=input.refs??[];
  const lists={image:[],video:[],audio:[]};
  refs.forEach((ref,i)=>lists[ref.kind].push(labels[i]));
  let mentioned=false;
  const translate=text=>order.replace(text,(token,kind,n)=>{
    mentioned=true;
    const label=lists[kind][n-1];
    if(!label){
      const issue=provider==='wanapi'?'Check the missing reference ':'Missing reference ';
      throw Error(issue+token+'. Attach the corresponding '+kind+' or remove its tag.');
    }
    return label;
  });
  return {mode,lists,translate,get mentioned(){return mentioned}};
}

// Share the exact text and character limit between the editor and all builds.
// Only providers that already trim the outer whitespace should lose it.
function promptLimit(spec,mode){
  return spec.tool&&!spec.promptRequired?0:mode?.promptMax??spec.promptMax;
}
function resolvePrompt(provider,spec,input){
  const binding=translator(provider,spec,input);
  const {mode}=binding;
  const trim=mode.trimPrompt??spec.trimPrompt??
    (provider==='gengen'||provider==='wanapi'||provider==='sogni'&&!spec.seedream);
  let prompt=input.prompt;
  if(typeof prompt==='string'){
    if(/[@#]/.test(prompt))prompt=binding.translate(prompt);
    if(trim)prompt=prompt.trim();
  }
  return {binding,prompt,max:promptLimit(spec,mode)};
}

return {referenceSlots,translator,promptLimit,resolvePrompt};
})();
if(typeof module!=='undefined')module.exports=ReferenceLabels;
