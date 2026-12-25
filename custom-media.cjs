'use strict';
const {randomUUID}=require('node:crypto');
const {isTimeoutStatus}=require('./task-timeout.cjs');
const {bindReferences}=require('./reference-bindings.cjs');
const {supportsLowModeration}=require('./public/catalog.js');
const {parseForm,maxFormBytes}=require('./openai.cjs');

const MiB=1024**2;
const imageId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const videoId=/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,255}$/;

function httpsImage(value){
  let url;
  if(typeof value==='string'&&value.length<=16384)try{url=new URL(value)}catch{}
  if(url?.protocol!=='https:'||url.username||url.password)
    throw Error('Choose an image file or a direct HTTPS image link.');
  return url.href;
}

// A single wire request represents one approved output. Preserve the displayed
// reference order when links and uploads are mixed in a JSON image edit.
async function payload({params,images},video){
  if(!images.length)return params;
  if(images.every(image=>image instanceof Blob)){
    const body=new FormData();
    for(const [field,value] of Object.entries(params))body.append(field,String(value));
    images.forEach((image,i)=>body.append(video?'input_reference':'image[]',image,'image'+(i+1)+'.'+image.type.slice(6)));
    return body;
  }
  if(video)return {...params,input_reference:{image_url:images[0]}};
  const refs=[];
  for(const image of images){
    if(typeof image==='string')refs.push({image_url:image});
    else {
      const prefix='data:'+image.type+';base64,';
      if(prefix.length+Math.ceil(image.size/3)*4>20*MiB)
        throw Error('When mixing links and uploads, keep individual files below 15 MB or use all files.');
      refs.push({image_url:prefix+Buffer.from(await image.arrayBuffer()).toString('base64')});
    }
  }
  return {...params,images:refs};
}

function createMediaAdapter(config){
  const {id,models,baseUrl}=config;
  const {generateImage,generateVideo,poll,validateTask}=createMediaTasks({...config,base:baseUrl.replace(/\/+$/,'')});
  function modelFor(model){
    const spec=models.find(m=>m.id===model);
    if(!spec||!['image','video'].includes(spec.output))throw Error('Choose a supported media model.');
    return spec;
  }
  function build(input){
    const spec=modelFor(input.model), video=spec.output==='video';
    const mode=spec.modes.find(m=>m.id===input.mode);
    if(spec.unavailable||!mode||!(mode.id==='generate'||!video&&mode.id==='edit'))
      throw Error('Select an available generation mode.');
    if(![1,2,3,4].includes(input.outputs??1))throw Error('Choose between one and four outputs.');
    if(typeof input.prompt!=='string'||!input.prompt.trim())throw Error('Enter a prompt.');
    const {prompt}=bindReferences(id,spec,input);
    const params={model:spec.id,prompt};
    if(!video)params.n=1;
    if(spec.resolutions?.length){
      const size=input.resolution??spec.defaultResolution??spec.resolutions[0];
      if(!spec.resolutions.includes(size))throw Error('Choose a supported output size.');
      params.size=size;
    }
    if(video&&spec.durations?.length){
      const duration=input.duration??spec.defaultDuration??spec.durations[0];
      if(!spec.durations.includes(duration))throw Error('Choose a supported video duration.');
      params.seconds=String(duration);
    }
    const field=(mode.options??spec.options)?.find(o=>o.id==='quality');
    if(field){
      const quality=input.options?.quality??field.default??field.values[0];
      if(!field.values.includes(quality))throw Error('Choose a supported quality.');
      params.quality=quality;
    }
    if(input.lowModeration===true&&supportsLowModeration(spec,mode))params.moderation='low';

    const images=(input.refs??[]).map(r=>{
      if(r.kind!=='image'||r.role!=='referenceImages')throw Error('Use image references for this mode.');
      if(r.file instanceof Blob)return r.file;
      return httpsImage(r.url);
    });
    if(mode.id==='edit'&&!images.length)throw Error('Add an image to edit.');
    if(video?images.length>1:mode.id==='generate'&&images.length>0)
      throw Error('Check the number of reference images.');
    return {params,images};
  }

  async function generate(model,prepared,key){
    const video=modelFor(model).output==='video';
    if(prepared.params.model!==model)throw Error('Model changed. Review the generation again.');
    const body=await payload(prepared,video);
    return video?generateVideo(model,body,key):
      generateImage(model,prepared.images.length?'/images/edits':'/images/generations',body,key);
  }
  return {build,generate,poll,validateTask,parseForm,maxFormBytes};
}

// Compatible providers share the same polling and archive lifecycle even
// when their initial generation payloads and response envelopes differ.
function createMediaTasks({id,name='provider',base,auth,models,results,request,
  videoContent=task=>'/videos/'+task+'/content'}){
  const jobs=new Map();
  const api=(path,key,options)=>{
    if(typeof path!=='string'||!/^\/[A-Za-z0-9]/.test(path))throw Error('Invalid provider route.');
    return request(base+path,{base,key,auth,...options});
  };
  // ResultArchive can also resolve links for built-in providers. Custom
  // adapters always supply the bytes fetched through the bounded transport.
  async function media(pending){
    const result=await pending;
    if(!(result instanceof Response)||result.status!==200||!result.body)throw Error('Invalid media response.');
    return result;
  }
  function validateTask(model,task){
    const output=models.find(m=>m.id===model)?.output;
    const pattern=output==='video'?videoId:output==='image'?imageId:null;
    if(typeof task!=='string'||!pattern?.test(task))throw Error('Invalid media task ID.');
  }
  const cost=data=>Number.isFinite(data?.usage?.cost)&&data.usage.cost>=0?{usageUsd:data.usage.cost}:{};

  // Synchronous image APIs may take several minutes. Poll locally so neither
  // browser reconnects nor a failed download can replay the paid POST.
  async function runImage(model,task,route,body,key){
    try{
      const data=await api(route,key,{method:'POST',body,maxBytes:96*MiB,timeoutMs:900000});
      if(isTimeoutStatus(data?.status)){
        jobs.set(task,{model,state:'failed',error:'The image task timed out. Check '+name+' usage before retrying.'});
        return;
      }
      const image=data?.data?.[0];
      await results.save([id,model],task,async()=>{
        if(typeof image?.b64_json==='string'&&image.b64_json)
          return new Response(Buffer.from(image.b64_json,'base64'));
        const url=httpsImage(image?.url);
        if(key&&url.includes(key))throw Error('Unexpected credentials in media link.');
        return media(request(url,{format:'media',maxBytes:96*MiB}));
      },'image');
      jobs.set(task,{model,state:'succeeded',...cost(data)});
    }catch(e){
      const status=Number.isInteger(e?.status)?' (HTTP '+e.status+')':'';
      const timedOut=e?.code==='ETIMEDOUT'||e?.name==='TimeoutError'||[408,504].includes(e?.status);
      const summary=timedOut?'The image request or download timed out':'Could not obtain or save the image';
      jobs.set(task,{model,state:'failed',error:summary+status+'. Check '+name+' usage before retrying.'});
    }finally{
      setTimeout(()=>jobs.delete(task),86400000).unref();
    }
  }

  async function generateVideo(model,body,key){
    if(!models.some(m=>m.id===model&&m.output==='video'))throw Error('Choose a video model.');
    const job=await api('/videos',key,{method:'POST',body,timeoutMs:120000});
    if(typeof job?.id!=='string'||!videoId.test(job.id)||key&&job.id.includes(key))
      throw Error('No valid video ID returned. Check provider usage before retrying.');
    if(isTimeoutStatus(job.status))return {id:job.id,state:'failed',error:'The video task timed out.'};
    if(job.status==='failed')return {id:job.id,state:'failed',error:'Video generation failed.'};
    return {id:job.id,state:'running'};
  }
  async function generateImage(model,route,body,key){
    if(!models.some(m=>m.id===model&&m.output==='image'))throw Error('Choose an image model.');
    const task=randomUUID();
    jobs.set(task,{model,state:'running'});
    void runImage(model,task,route,body,key);
    return {id:task,state:'running'};
  }

  async function poll(model,task,key){
    validateTask(model,task);
    const video=models.find(m=>m.id===model).output==='video', scope=[id,model];
    const cached=!video&&jobs.get(task);
    if(cached&&cached.model!==model)throw Error('Invalid media task ID.');
    if(cached&&cached.state!=='succeeded'){
      const {model:_,...status}=cached;
      return {id:task,...status};
    }
    const done=({url})=>({id:task,state:'succeeded',url,localUrl:url});
    const existing=await results.check(scope,task);
    if(existing.url)return {...done(existing),...(cached?.usageUsd!=null?{usageUsd:cached.usageUsd}:{})};
    if(!video)return {id:task,state:'failed',error:'Local image unavailable. Check provider usage before retrying.'};
    const path='/videos/'+task;
    const job=await api(path,key);
    if(job?.id!==task)throw Error('Provider returned a different video ID.');
    if(isTimeoutStatus(job.status))return {id:task,state:'failed',error:'The video task timed out.'};
    if(['queued','pending','in_progress'].includes(job.status))return {id:task,state:'running'};
    if(job.status!=='completed')return {id:task,state:'failed',error:'Video generation failed or returned an unsupported status.'};
    const content=videoContent(task,job);
    try{
      const saved=await results.save(scope,task,()=>media(api(content,key,{format:'media'})),'video');
      return {...done(saved),...cost(job)};
    }catch{
      // A transient archive/download failure must keep this same task pollable.
      throw Error('Video completed. Could not save the download yet.');
    }
  }
  return {generateImage,generateVideo,poll,validateTask};
}
module.exports={createMediaAdapter,createMediaTasks,parseForm,maxFormBytes};
