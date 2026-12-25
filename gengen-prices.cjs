'use strict';
// GenGen publishes rates by billing unit, not a binding task quote.
// https://docs.gengen.farm/pricing and /api-reference/model-prices
function estimate(input,item,outputs,offline){
 if(!item||item.available===false)throw Error('Current GenGen pricing is unavailable for this model.');
 const {model:id,refs=[],options={},mode}=input;
 const spec=require('./gengen.cjs').models.find(m=>m.id===id);
 if(!spec||spec.unavailable)throw Error('This new model needs a GenGen API update before use.');
 const selected=spec.modes.find(m=>m.id===mode)||spec.modes[0];
 const res=String(input.resolution||(selected.resolutions||spec.resolutions)[0]||'').toLowerCase();
 const videos=refs.filter(r=>r.kind==='video'),images=refs.filter(r=>r.kind==='image').length;
 const source=videos.reduce((n,v)=>n+Number(v.seconds),0);
 if(!Number.isFinite(source)||videos.some(v=>!(v.seconds>0)))throw Error('Add the input video duration.');
 let smart=input.duration===-1, duration=smart?Math.max(...selected.durations):Number(input.duration??source);
 let editNote='';
 // A sole -1 is an automatic edit instruction, never a billable second.
 if(selected.durations?.length===1&&selected.durations[0]===-1&&(input.duration==null||smart)){
   if(selected.id==='video_edit'&&id.startsWith('happywan')){
     if(!source)throw Error('Add the input video duration.');
     // https://docs.gengen.farm/api-reference/alibaba/happywan/create-task.md
     smart=true;
     duration=45;
     editNote='HappyWan reserves 45s of output for automatic edits. Input video is billed separately. The final charge depends on actual usage.';
   }else if(selected.id==='video_modify'&&id.includes('seedance')){
     const clip=videos.find(v=>v.role==='sourceVideo');
     if(!clip)throw Error('Add a timed source video for the edit estimate.');
     smart=false;
     duration=Number(clip.seconds);
     editNote='Assumes '+duration+'s output matching the source and '+source+'s total video input.';
   }
 }
 const sound=options.generateAudio!==false;
 const rows=item.prices,bySize=r=>r.basis.toLowerCase().split(' ')[0].split('/').includes(res);
 const charges=[];let total=0,notes='';
 function add(row,n){
   if(!row||!(row.priceUsd>=0)||!Number.isFinite(n)||n<=0)throw Error('No matching GenGen rate. Check the settings or input video.');
   total+=row.priceUsd*n;
   charges.push(row.basis+' · '+Number(n.toPrecision(6))+' × $'+row.priceUsd+'/'+row.unit);
 }
 if(item.modality==='image'){
   if(id.startsWith('gemini-')||id.startsWith('gpt-image-')){
     const gemini=id.startsWith('gemini-');
     const base=gemini?1120:id==='gpt-image-2'?1756:439;
     const scale=gemini?(parseFloat(res)||1)**2:(res==='1024x1024'?1:1.5)*({low:0.5,high:4}[options.quality]||1);
     add(rows.find(r=>r.basis==='Image output'),base*scale/1e6);
     notes='Output-only approximation from '+base+' baseline tokens, scaled by size and quality. Actual tokens vary. Input and reasoning cost extra.'
   }else if(id.startsWith('flux-'))add(rows.find(bySize),1);
   else if(id.startsWith('dola-seedream')&&rows.length>1){
     const extra=images-(id.includes('pro')?1:0);
     if(extra>0)add(rows.find(r=>/input image/i.test(r.basis)),extra);
     add(rows.find(r=>r.basis.startsWith(res==='2k'?'Output image above':'Output image up to')),1);
   }else if(rows.filter(r=>r.unit==='image').length===1)add(rows.find(r=>r.unit==='image'),1);
   else throw Error('This model requires a new pricing rule.')
 }else if(id.startsWith('gemini-omni')){
   // GenGen's 4s, 720p API example reports 17,376 video output tokens.
   add(rows.find(r=>r.basis==='Video output'),duration*4344*({'360p':0.25,'720p':1,'1080p':2.25,'4k':9}[res])/1e6);
   notes='Output-only estimate scaled from the 4s 720p example. Actual tokens vary. Input and reasoning cost extra.'
 }else if(id.includes('seedance')){
   const rate=id.startsWith('seedance-1')?rows.find(r=>r.basis===(sound?'Video with audio':'Silent video')):rows.find(r=>bySize(r)&&r.basis.endsWith(source?' with video input':' without video input'));
   const pixels={'480p':864*480,'720p':1280*720,'1080p':1920*1080,'4k':3840*2160}[res];
   add(rate,pixels*24*(duration+source)/1024/1e6);
   notes='Token estimate at about 16:9 and 24 fps with source video included. Actual tokens vary.'
 }else if(id==='byteplus-video-enhancement'){
   add(rows.find(r=>bySize(r)&&r.basis.endsWith('standard, up to '+(options.fps||30)+' fps')),source/60)
 }else if(id==='higgsfield-genjutsu'){
   add(rows.find(r=>bySize(r)&&r.basis.toLowerCase().includes(selected.id.replaceAll('_',' '))),Math.min(source,30))
 }else if(id==='kling-4.0'){
   add(rows.find(r=>bySize(r)&&r.basis.endsWith(source?' with video input':' without video input')),duration+(source?Math.max(source,duration):0))
 }else if(id.startsWith('happywan')||id.startsWith('minimax-')){
   add(rows.find(r=>bySize(r)&&r.basis.includes('output video')),duration);
   if(source)add(rows.find(r=>bySize(r)&&r.basis.includes('input')),source);
   if(id.startsWith('minimax-')&&images>5)add(rows.find(r=>r.unit==='image'),images-5)
 }else if(id.startsWith('veo-')||id==='kling-3.0'){
   add(rows.find(r=>bySize(r)&&r.basis.includes(sound?' with ':' without ')),duration)
 }else{
   const matches=rows.filter(r=>bySize(r)&&r.unit==='second');
   if(matches.length!==1)throw Error('No unique rate for this video configuration.');
   add(matches[0],duration)
 }
 const usd=Number((total*outputs).toFixed(10));
 return {usd,credits:usd*40,offline,outputs,smart,detail:[offline?'Offline public rates.':'',editNote,notes,...charges,outputs>1?outputs+' outputs':''].filter(Boolean).join(' ')}
}
module.exports={estimate};
