'use strict';
// Timing hints from a small sample of decoded pixels. These measure visible
// changes, including camera movement. They cannot classify gestures or people.
(()=>{
 const maxFrames=28, maxWait=5500;
 const round=n=>Math.round(n*100)/100;
 const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)]||0;
 function empty(duration=0,width=0,height=0){
   return {duration,width,height,peaks:[],cuts:[],activity:'unknown',confidence:'low',
     direction:'',representativeTime:round(duration/2),sampleCount:0}
 }
 function frame(time,rgba){
   const count=rgba.length/4,mean=[0,0,0],hist=new Float32Array(64);
   let light=0,squared=0;
   for(let i=0;i<rgba.length;i+=4){
     const r=rgba[i],g=rgba[i+1],b=rgba[i+2],y=.299*r+.587*g+.114*b;
     mean[0]+=r;mean[1]+=g;mean[2]+=b;
     hist[(r>>6)*16+(g>>6)*4+(b>>6)]++;
     light+=y;squared+=y*y
   }
   const contrast=Math.sqrt(Math.max(0,squared/count-(light/count)**2));
   return {time,rgba,count,mean:mean.map(n=>n/count),contrast,hist}
 }
 function between(a,b){
   // Subtract the global exposure shift and ignore small codec fluctuations.
   const shift=a.mean.map((n,i)=>n-b.mean[i]);
   let motion=0,changed=0,color=0;
   for(let i=0;i<a.rgba.length;i+=4){
     let delta=0;
     for(let c=0;c<3;c++)delta+=Math.abs(a.rgba[i+c]-b.rgba[i+c]-shift[c]);
     motion+=Math.max(0,delta/3-6);
     if(delta>84)changed++
   }
   for(let i=0;i<a.hist.length;i++)color+=Math.abs(a.hist[i]-b.hist[i]);
   return {time:(a.time+b.time)/2,motion:motion/(255*a.count),area:changed/a.count,color:color/(2*a.count)}
 }
 function summarize(frames,metadata){
   const result={...metadata,sampleCount:frames.length};
   if(frames.length<6)return result;
   const changes=frames.slice(1).map((b,i)=>between(frames[i],b));
   const gap=(frames.at(-1).time-frames[0].time)/changes.length;
   const baseline=median(changes.map(d=>d.motion));
   // Mark only isolated whole-frame jumps with a substantial palette change.
   // A transient jump followed by a near return is more likely a flash.
   const cut=[],motion=changes.map(d=>d.motion);
   for(let i=0;i<changes.length-1;i++){
     const a=changes[i],b=changes[i+1];
     if(a.area>.45&&b.area>.45&&between(frames[i],frames[i+2]).motion<.025){
       motion[i]=motion[i+1]=0
     }
   }
   for(let i=1;i<changes.length-1;i++){
     const d=changes[i];
     if(motion[i]>.09&&d.area>.53&&d.color>.45&&motion[i]>2.4*Math.max(baseline,motion[i-1],motion[i+1])){
       cut.push(i)
     }
   }
   for(const i of cut)motion[i]=0;
   if(gap<=1)result.cuts=cut.slice(0,5).map(i=>round(changes[i].time));
   const strength=motion.reduce((n,v)=>n+v,0)/motion.length;
   result.activity=strength<.009?'low':strength<.055?'medium':'high';
   // Prefer detailed frames near the center with little inter-frame change.
   const score=(f,i)=>Math.min(1,f.contrast/40)-Math.abs(f.time/result.duration-.5)
     -Math.min(.5,changes[i-1].motion+changes[i].motion);
   let best=1;
   for(let i=2;i<frames.length-1;i++)if(score(frames[i],i)>score(frames[best],best))best=i;
   result.representativeTime=round(frames[best].time);
   if(gap>1||result.duration<1)return result;
   const ranked=motion.map((m,i)=>i).filter(i=>i>0&&i<motion.length-1&&
     motion[i]>Math.max(.014,1.45*baseline,motion[i-1])&&motion[i]>=motion[i+1]&&
     !cut.some(j=>Math.abs(j-i)<=1)).sort((a,b)=>motion[b]-motion[a]);
   const peaks=[];
   for(const i of ranked){
     const t=changes[i].time;
     if(peaks.every(p=>Math.abs(p-t)>=Math.max(.55,gap*2)))peaks.push(t);
     if(peaks.length===3)break
   }
   result.peaks=peaks.sort((a,b)=>a-b).map(round);
   // Confidence only expresses how well the sampled changes stand out.
   if(peaks.length&&gap<=.65&&frames.length>=9){
     result.confidence=gap<=.33&&peaks.length>=2&&cut.length===0?'high':'medium';
     const times=result.peaks.map(t=>t.toFixed(1)+'s').join(', ');
     result.direction='Use '+times+' as loose timing cues. Vary the lead-in and release on the second take.'
   }
   return result
 }
 function waitFor(video,event,start,signal,until){
   return new Promise((resolve,reject)=>{
     const left=until-performance.now();
     if(signal?.aborted||left<=0)return reject();
     const done=()=>finish(resolve),fail=()=>finish(reject);
     function finish(settle){
       clearTimeout(timer);
       video.removeEventListener(event,done);
       video.removeEventListener('error',fail);
       signal?.removeEventListener('abort',fail);
       settle()
     }
     const timer=setTimeout(fail,left);
     video.addEventListener(event,done);
     video.addEventListener('error',fail);
     signal?.addEventListener('abort',fail,{once:true});
     try{start()}catch{fail()}
   })
 }
 // Reuse the first decoded frame when iOS defers inline playback. The
 // thumbnail follows the local File lifetime and stays out of scan results.
 const posters=new WeakMap();
 const poster=file=>posters.get(file);
 function capturePoster(file,video){
   if(posters.has(file))return;
   const c=document.createElement('canvas');
   if(!c.toBlob)return;
   try{
     const scale=Math.min(1,720/Math.max(video.videoWidth,video.videoHeight));
     c.width=Math.max(1,Math.round(video.videoWidth*scale));
     c.height=Math.max(1,Math.round(video.videoHeight*scale));
     c.getContext('2d').drawImage(video,0,0,c.width,c.height);
     posters.set(file,new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.83)).catch(()=>null))
   }catch{}finally{c.width=c.height=0}
 }
 async function scan(file,{signal}={}){
   let video,url,canvas,metadata=empty();
   const frames=[];
   try{
     if(signal?.aborted||!(file instanceof Blob)||!file.size||file.size>200*1024**2||
       typeof document==='undefined')return metadata;
     const until=performance.now()+maxWait;
     video=document.createElement('video');
     video.muted=true;video.playsInline=true;video.preload='auto';
     url=URL.createObjectURL(file);
     await waitFor(video,'loadedmetadata',()=>{video.src=url},signal,until);
     const {duration,videoWidth:width,videoHeight:height}=video;
     if(!Number.isFinite(duration)||duration<=0||!width||!height)return metadata;
     metadata=empty(duration,width,height);
     if(duration<.5||duration>180||width*height>16777216)return metadata;
     canvas=document.createElement('canvas');
     canvas.width=48;canvas.height=48;
     const ctx=canvas.getContext('2d',{willReadFrequently:true});
     if(!ctx)return metadata;
     const n=Math.min(maxFrames,Math.max(8,Math.ceil(duration*4)));
     for(let i=0;i<n;i++){
       const time=(i+.5)*duration/n;
       await waitFor(video,'seeked',()=>{video.currentTime=time},signal,until);
       if(video.readyState<2||signal?.aborted)break;
       if(i===0)capturePoster(file,video);
       ctx.drawImage(video,0,0,48,48);
       frames.push(frame(time,ctx.getImageData(0,0,48,48).data))
     }
   }catch{
     // Incomplete decoding can still yield metadata. Never infer full-clip
     // timing from an early section if the remaining seeks timed out.
     return metadata
   }finally{
     if(video){try{video.pause();video.removeAttribute('src');video.load()}catch{}}
     if(url)URL.revokeObjectURL(url);
     if(canvas)canvas.width=canvas.height=0
   }
   if(signal?.aborted||!frames.length||frames.at(-1).time<metadata.duration*.9)return metadata;
   return summarize(frames,metadata)
 }
 // A small probe catches black decoder frames and white/black fades without
 // rejecting dark, textured shots. Never crop or stretch the actual tiles.
 function blank(probe,canvas,x,y,width,height){
   probe.drawImage(canvas,x,y,width,height,0,0,24,24);
   const pixels=probe.getImageData(0,0,24,24).data;
   let dark=true,light=true;
   for(let i=0;i<pixels.length;i+=4){
     if(Math.max(pixels[i],pixels[i+1],pixels[i+2])>12)dark=false;
     if(Math.min(pixels[i],pixels[i+1],pixels[i+2])<243)light=false;
     if(!dark&&!light)return false
   }
   return true
 }
 async function contactSheet(file,positions,columns,maxSide,signal){
   let video,canvas,probe,url;
   const until=performance.now()+8500;
   try{
     if(signal?.aborted||!(file instanceof Blob)||!file.size||file.size>200*1024**2)throw Error();
     video=document.createElement('video');
     video.muted=true;video.playsInline=true;video.preload='auto';
     url=URL.createObjectURL(file);
     await waitFor(video,'loadedmetadata',()=>{video.src=url},signal,until);
     const {videoWidth:w,videoHeight:h,duration:d}=video;
     if(!Number.isFinite(d)||d<=0||!w||!h||w*h>16777216)throw Error();
     const scale=Math.min(1,maxSide/Math.max(w,h));
     const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
     canvas=document.createElement('canvas');
     canvas.width=width*columns;canvas.height=height*2;
     const ctx=canvas.getContext('2d');
     if(positions[0].length>1){
       probe=document.createElement('canvas');probe.width=probe.height=24
     }
     const check=probe?.getContext('2d',{willReadFrequently:true});
     let visible=0;
     for(const [i,times] of positions.entries()){
       const x=i%columns*width,y=Math.floor(i/columns)*height;
       for(const fraction of times){
         const time=d*fraction;
         if(video.readyState<2||Math.abs(video.currentTime-time)>.0001)
           await waitFor(video,'seeked',()=>{video.currentTime=time},signal,until);
         // Mobile decoders can report seek completion before frame data.
         if(video.readyState<2)await waitFor(video,'loadeddata',()=>{},signal,until);
         if(signal?.aborted||video.readyState<2)throw Error();
         ctx.drawImage(video,x,y,width,height);
         if(!check||!blank(check,canvas,x,y,width,height)){visible++;break}
       }
     }
     if(!visible)throw Error();
     const image=canvas.toDataURL('image/jpeg',.86);
     if(!image.startsWith('data:image/jpeg;base64,'))throw Error();
     return image
   }catch{
     if(signal?.aborted)throw signal.reason;
     throw Error('Could not sample the video. Try an MP4 with H.264 video.')
   }finally{
     if(video){try{video.pause();video.removeAttribute('src');video.load()}catch{}}
     if(url)URL.revokeObjectURL(url);
     if(canvas)canvas.width=canvas.height=0;
     if(probe)probe.width=probe.height=0
   }
 }
 // Keep the six-frame layout for the older motion description prompt.
 function sheet(file){
   return contactSheet(file,Array.from({length:6},(_,i)=>[(i+.5)/6]),3,384)
 }
 // Four chronological tiles, left to right across each row. Try at most
 // one nearby frame in the same quarter if a transition obscures a sample.
 function shotSheet(file,{signal}={}){
   return contactSheet(file,[[.04,.14],[1/3,.41],[2/3,.59],[.96,.86]],2,512,signal)
 }
 if(typeof window!=='undefined')window.ClipAnalysis={scan,sheet,shotSheet,poster};
 if(typeof module!=='undefined'&&module.exports)module.exports={scan,frame,summarize,empty,poster,sheet,shotSheet};
})();
