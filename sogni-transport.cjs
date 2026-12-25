'use strict';
const {isTimeoutStatus,taskResult}=require('./task-timeout.cjs');
// SDK for authenticated project creation and estimates. REST polling also
// resumes projects after an API Central restart without a new submission.
// https://docs.sogni.ai/api-reference/project-status/
// https://docs.sogni.ai/models/seedream-5-5-uncensored/
const {randomUUID,createHash}=require('node:crypto');
const dns=require('node:dns/promises'),https=require('node:https'),net=require('node:net');
const origin='https://api.sogni.ai',maxSize=20*1024**2;
const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const hash=key=>createHash('sha256').update(key).digest('hex');
// Look up the live model list at request time, including verified startup updates.
const imageModel=id=>require('./sogni-models.cjs').models.find(m=>m.id===id&&m.output==='image');
const needsConsent=new Set(['seedream-5-0-pro-uncensored','seedream-5-5-uncensored']);
function validateKey(key){
  if(typeof key!=='string'||(!uuid.test(key)&&!/^sogni_dev_[a-zA-Z0-9_.-]{8,512}$/.test(key)))
    throw Error('Enter a Sogni developer key or your Original UUID key. Worker keys cannot create images.');
}
function redact(value){return String(value).replace(/sogni_(?:dev|wkr)_[a-z0-9_.-]+/gi,'[private]')}
function validateTask(model,id){
  if(!imageModel(model)||!uuid.test(id))throw Error('Invalid Sogni image project.');
}
function message(err,key){
  const error=err?.payload||err?.data||err?.error||err;
  if(Number(error?.errorCode??error?.code??err?.errorCode)===4205)return 'The Sogni developer key does not allow this model. Check the selected model in the Sogni API Keys dashboard or connect another key.';
  if(error?.consentRequired||Number(error?.errorCode)===4103)return 'Complete the one-time likeness and consent agreement in Sogni Create, then refresh the balance.';
  const msg=typeof error==='string'?error:error?.message||error?.reason||'Sogni could not complete this request.';
  return redact(String(msg).replaceAll(key,'[private]').replace(/https?:\/\/\S+/gi,'[link]')).slice(0,330)
}
async function read(path,key){
  validateKey(key);
  const res=await fetch(origin+path,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(18000)});
  const body=await res.json().catch(()=>null);
  if(res.status===401)throw Error('Sogni key rejected or expired. Connect a developer key.');
  if(!res.ok||body?.status==='error'||!body?.data){
    const e=Error('Sogni ('+res.status+'). '+message(body,key));e.status=res.status;throw e;
  }
  return body.data
}
async function consent(key){
  const data=await read('/v1/account/model-consents/seedance-2-5-uncensored',key);
  const value=data.accepted??data.isAccepted??data.consent?.accepted??data.agreement?.accepted;
  return typeof value==='boolean'?value:null
}
async function balance(key){
  const [account,consentAccepted]=await Promise.all([read('/v4/account/balance',key),consent(key).catch(()=>null)]);
  const s=account.spark,totalSpark=Number(s?.net),premiumCredit=Number(s?.premiumCredit);
  if(s?.net==null||s?.premiumCredit==null||!Number.isFinite(totalSpark)||!Number.isFinite(premiumCredit))throw Error('Sogni did not return a valid Premium Spark balance. Refresh the balance before generating.');
  // Settled includes ordinary Spark. Only the premium portion of net is eligible.
  const spark=Math.max(0,Math.min(totalSpark,premiumCredit));
  // Key model permissions are dashboard-only. A successful balance or quote
  // does not establish that paid work is authorized on a particular model.
  return {spark,totalSpark,premiumCredit,freeSpark:Math.max(0,Number((totalSpark-spark).toFixed(8))),usd:totalSpark/200,availableUsd:spark/200,consentAccepted,
    keyType:uuid.test(key)?'original':'developer'}
}
const sessions=new Map(),staged=new Map();
function disconnect(key){
  if(!key)return;
  const owner=hash(key),s=sessions.get(owner);
  if(s){
    sessions.delete(owner);clearTimeout(s.timer);
    s.client.then(c=>c.dispose()).catch(()=>{});
  }
  for(const [id,image] of staged)if(image.owner===owner){clearTimeout(image.timer);staged.delete(id)}
}
function sdk(key){
  validateKey(key);
  const owner=hash(key);
  if(!sessions.has(owner)){
    // Suppress raw SDK diagnostics, which may include signed URLs or headers.
    const client=require('@sogni-ai/sogni-client').SogniClient.createInstance({
      appId:'api-central-'+hash(require('node:os').hostname()+require('node:os').homedir()).slice(0,20),
      appSource:'api-central',network:'fast',apiKey:key,logger:{error(){},warn(){},info(){},debug(){}}
    });
    sessions.set(owner,{client,jobs:new Map()});
    client.catch(()=>{if(sessions.get(owner)?.client===client)sessions.delete(owner)});
  }
  const s=sessions.get(owner);
  clearTimeout(s.timer);s.timer=setTimeout(()=>disconnect(key),10*60*1000).unref();
  return s
}
async function estimateAPI(body,key){
  const spec=imageModel(body.modelId);
  if(!spec||spec.unavailable)throw Error('Unsupported Sogni model.');
  try{
    const c=await sdk(key).client;
    // Preserve model-specific pricing controls, without forwarding prompt text,
    // image contents, local upload handles or reference URLs to the quote API.
    const params={model:body.modelId,network:body.network??'fast',tokenType:'spark',imageCount:1,
      stepCount:body.steps??1,previewCount:body.numberOfPreviews??0,contextImages:body.contextImages?.length||0};
    for(const field of ['width','height','sizePreset','outputFormat','startingImageStrength','guidance','sampler',
      'gptImageQuality','gptImageComplexity','gptImageFrameCount','gptImageFrameDurationMs','templateVariant',
      'seedreamLayerDecomposition','seedreamLayerSize','seedreamLayerMaxImages','billingMode','priorityMode']){
      if(body[field]!==undefined)params[field]=body[field]
    }
    if(body.mingLayers){
      const {bucket,mode,layerCount,layers}=body.mingLayers;
      // The SDK validates non-empty descriptions even for cost-only requests.
      params.mingLayers={bucket,mode,layerCount,...(layers?{layers:layers.map(l=>({description:'Layer',box:l.box}))}:{})}
    }
    const q=await c.projects.estimateCost(params);
    const spark=Number(q.spark),usd=Number(q.usd);
    if(!Number.isFinite(spark)||!Number.isFinite(usd)||spark<=0||usd<=0)throw Error('No valid Spark quote.');
    return {spark,usd}
  }catch(e){throw Error(message(e,key))}
}
function image(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>maxSize)throw Error('Use a Sogni image up to 20 MB.');
  if(bytes.readUInt16BE()===0xffd8&&bytes[2]===0xff||bytes.readUInt32BE()===0x89504e47||
    bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return bytes;
  throw Error('Choose a PNG, JPEG or WebP reference image.');
}
// The SDK binds upload slots to the project ID at submission. Only keep
// short-lived, account-scoped pointers locally between upload and generate.
async function upload(key,bytes,name,mime){
  validateKey(key);image(bytes);
  if(!/^image\//.test(mime))throw Error('Sogni Create accepts images only.');
  const id='sogni-local:'+randomUUID();
  let sum=bytes.length;
  for(const [k,v] of [...staged].reverse()){sum+=v.bytes.length;if(sum>17*maxSize){clearTimeout(v.timer);staged.delete(k)}}
  staged.set(id,{owner:hash(key),bytes,timer:setTimeout(()=>staged.delete(id),10*60*1000).unref()});
  return id
}
const blocked=new net.BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked.addSubnet(ip,bits);
async function ref(url,key){
  if(url.startsWith('sogni-local:')){
    const file=staged.get(url);
    if(file?.owner!==hash(key))throw Error('The local Sogni reference expired. Reattach the image.');
    return file.bytes
  }
  const u=new URL(url);
  if(u.protocol!=='https:'||u.port||u.username||u.password||!u.hostname.includes('.')||net.isIP(u.hostname)||u.hostname.includes(':'))throw Error('Use a direct public HTTPS image link.');
  // Pin DNS to a public IPv4 address and never forward keys or follow redirects.
  const {address}=await dns.lookup(u.hostname,{family:4});
  if(blocked.check(address))throw Error('Local network references are not supported.');
  const response=await new Promise((resolve,reject)=>https.get(u,{agent:false,family:4,lookup:(_h,_o,cb)=>cb(null,address,4),signal:AbortSignal.timeout(30000)},resolve).on('error',reject));
  if(response.statusCode!==200||Number(response.headers['content-length'])>maxSize){
    response.destroy();throw Error('Use a direct image link up to 20 MB without redirects.');
  }
  const chunks=[];let length=0;
  for await(const chunk of response){if((length+=chunk.length)>maxSize)throw Error('Image exceeds 20 MB.');chunks.push(chunk)}
  return image(Buffer.concat(chunks))
}
function secureUrl(value){
  if(typeof value!=='string'||!URL.canParse(value))return false;
  const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password
}
async function generate(model,body,key){
  validateKey(key);
  const spec=imageModel(model);
  if(!spec||spec.unavailable||body.modelId!==model||body.type!=='image'||body.numberOfMedia!==1)throw Error('Invalid Sogni image settings.');
  if(needsConsent.has(model)&&await consent(key).catch(()=>null)===false)throw Error(message({errorCode:4103},key));
  try{
    const request={...body,retainFailureMessage:true};
    if(body.contextImages?.length)request.contextImages=await Promise.all(body.contextImages.map(url=>ref(url,key)));
    else delete request.contextImages;
    if(body.startingImage)request.startingImage=await ref(body.startingImage,key);
    if(body.gptImageMask)request.gptImageMask=await ref(body.gptImageMask,key);
    const session=sdk(key),client=await session.client;
    await client.projects.waitForModels(15000);
    const project=await client.projects.create(request);
    validateTask(model,project.id);
    session.jobs.set(project.id,project);
    return {id:project.id,state:'running',url:'',urls:[],error:''}
  }catch(e){throw Error('Sogni Create · '+message(e,key))}
}
function failed(id,error,key){return {id,state:'failed',error:message(error,key),url:'',urls:[]}}
async function poll(model,id,key){
  validateKey(key);validateTask(model,id);
  const jobs=sessions.get(hash(key))?.jobs,live=jobs?.get(id);
  if(live?.params?.modelId&&live.params.modelId!==model)throw Error('Mismatched Sogni project.');
  if(isTimeoutStatus(live?.status)){
    jobs.delete(id);
    return taskResult({id,state:live.status,error:message(live.error||'',key)})
  }
  if(live?.finished){
    jobs.delete(id);
    if(live.status==='failed'||live.status==='canceled')return failed(id,live.error||live.status,key);
    const job=live.jobs?.find(j=>j.status==='completed'&&secureUrl(j.resultUrl));
    if(job){
      const layers=(job.layers||[]).filter(l=>secureUrl(l.url)).sort((a,b)=>a.zIndex-b.zIndex);
      return {id,state:'succeeded',url:job.resultUrl,layers,urls:[job.resultUrl,...layers.map(l=>l.url)],error:''}
    }
  }
  // A signed result can be reconstructed with only the stored project ID.
  let data;
  try{data=await read('/v2/projects/'+id,key)}catch(e){
    if(e.status===404&&!live)return failed(id,'Sogni could not find this project. Check the account and the project retention window.',key);
    if(e.status===404&&live)return {id,state:'running',progress:live.progress};
    throw e
  }
  const p=data.project;
  if(p?.id!==id||p.model?.id&&p.model.id!==model)throw Error('Mismatched Sogni project.');
  if(isTimeoutStatus(p.status)){
    jobs?.delete(id);
    return taskResult({id,state:p.status,error:message(p.failure||p.reason||'',key)})
  }
  if(['failed','canceled','cancelled'].includes(p.status)){
    jobs?.delete(id);
    return failed(id,p.failure||p.reason||p.status,key)
  }
  if(p.status!=='completed')return {id,state:'running',progress:live?.progress};
  jobs?.delete(id);
  const job=[...(p.completedWorkerJobs||[]),...(p.workerJobs||[])].find(j=>['jobCompleted','completed'].includes(j.status));
  if(!job||job.triggeredNSFWFilter===true&&job.nsfwDetected!==true)return failed(id,'Sogni returned no downloadable image. Check the project in Sogni Create.',key);
  const imageId=job.imgID||job.id;
  async function sign(layerIndex){
    const query=new URLSearchParams({type:'complete',jobId:id,imageId});
    if(layerIndex!=null)query.set('layerIndex',String(layerIndex));
    const {downloadUrl}=await read('/v1/image/downloadUrl?'+query,key);
    if(!secureUrl(downloadUrl))throw Error('Sogni returned an invalid image link.');
    return downloadUrl
  }
  const url=secureUrl(job.resultUrl)?job.resultUrl:await sign();
  const layers=[];
  for(const layer of (job.result?.layers||job.layers||[]).slice(0,99)){
    const {zIndex,name,description,width,height,boundingBox,textRecognition}=layer;
    if(!Number.isInteger(zIndex)||zIndex<1||zIndex>99)continue;
    layers.push({zIndex,name,description,width,height,boundingBox,textRecognition,url:secureUrl(layer.url)?layer.url:await sign(zIndex)});
  }
  layers.sort((a,b)=>a.zIndex-b.zIndex);
  return {id,state:'succeeded',url,layers,urls:[url,...layers.map(l=>l.url)],error:''}
}
module.exports={validateKey,validateTask,redact,balance,estimateAPI,upload,generate,poll,disconnect};

