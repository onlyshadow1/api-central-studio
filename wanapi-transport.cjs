'use strict';
const {isTimeoutStatus,taskResult}=require('./task-timeout.cjs');
// Native task endpoints and balance contract: https://wanapi.app/docs/integration
const base='https://api.wanapi.app';
const {extras,families}=require('./wanapi-media.cjs');
const extra=id=>extras.find(m=>m.id===id);
const models=new Set(['wan3.0-video','wan3.0-video-prime','w3.0-video-pro','w3.0-video-prime-pro']);

function validateKey(key){
  if(typeof key!=='string'||!/^[\x21-\x7e]{1,4096}$/.test(key)||key.startsWith('gengen_live_')){
    throw Error('Enter a WanAPI key from your API key settings, without the Bearer prefix.');
  }
}
function redact(message){
  return String(message).replace(/Bearer\s+\S+/gi,'Bearer [private]');
}
function reason(data,key,fallback){
  const error=data?.error||data?.task_info?.error;
  const detail=error?.message||(typeof error==='string'&&error)||data?.message||data?.task_info?.message||error?.code||fallback;
  return redact(String(detail).replaceAll(key,'[private]')).slice(0,500);
}
async function request(path,key,body){
  validateKey(key);
  const headers={Authorization:'Bearer '+key,Accept:'application/json'};
  if(body!==undefined)headers['Content-Type']='application/json';
  // A duplicate submission could be billed independently. Never follow redirects or retry here.
  const response=await fetch(base+path,{
    method:body===undefined?'GET':'POST',headers,redirect:'error',
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(90000)
  }).catch(()=>{throw Error(body===undefined?'Could not reach WanAPI.':'WanAPI submission status unknown. Check WanAPI tasks before retrying.')});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data){
    const fallback=response.status===401?'Your key is invalid, disabled or expired.':'Unexpected response (HTTP '+response.status+').';
    throw Error('WanAPI: '+reason(data,key,fallback));
  }
  return data;
}
async function balance(key){
  const data=await request('/v1/balance',key);
  const {balance:usd,key_remaining:keyRemainingUsd}=data;
  if(data.currency!=='USD'||!Number.isFinite(usd)||(keyRemainingUsd!==null&&!Number.isFinite(keyRemainingUsd))){
    throw Error('WanAPI did not return a valid USD balance and key limit.');
  }
  return {usd,keyRemainingUsd,availableUsd:Math.min(usd,keyRemainingUsd??usd)};
}
async function upload(){
  throw Error('WanAPI accepts hosted media URLs only. Use Add URL for each reference. Local files stay in your draft.');
}
function endpoint(model){
  const spec=extra(model);
  if(spec)return families[spec.wanFamily][0];
  if(!models.has(model)&&!require('./wanapi-models.cjs').nativeAdditions.some(m=>m.id===model))throw Error('Unknown WanAPI video model.');
  return '/wan/v1/'+model+'/generation';
}
function validateTask(model,id){
  const path=endpoint(model);
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,256}$/.test(id))throw Error('Invalid WanAPI task ID.');
  const spec=extra(model);
  return spec?families[spec.wanFamily][1]+id:path+'/'+id;
}
async function fetchArtifact(model,id,key){
  validateTask(model,id);validateKey(key);
  if(extra(model)?.wanFamily!=='seedance')throw Error('Unknown WanAPI artifact type.');
  const res=await fetch(base+'/v1/tasks/'+id+'/artifacts/video/content',{
    headers:{Authorization:'Bearer '+key},redirect:'manual',signal:AbortSignal.timeout(600000)
  });
  if(res.status===200&&res.body)return res;
  await res.body?.cancel().catch(()=>{});
  const target=res.headers.get('location');
  // Hand signed redirects to the normal media downloader. It never receives the key.
  if([301,302,303,307,308].includes(res.status)&&target?.startsWith('https://'))return target;
  throw Error('Could not download the WanAPI artifact.');
}
function normalize(model,data,key,expected){
  const spec=extra(model);
  const {id,status}=(spec?data:data.task_info)||{};
  if(!id)throw Error('WanAPI: '+reason(data,key,'Missing task ID. Check WanAPI tasks before retrying.'));
  validateTask(model,id);
  if(expected&&id!==expected)throw Error('WanAPI returned a different task ID.');
  if(isTimeoutStatus(status))return taskResult({id,state:status,error:reason(data,key,'')});
  const job={id,state:'running',url:'',error:''};
  if(status==='completed'){
    const url=spec?(data.output?.video_url||data.videos?.[0]?.url||data.output?.data?.[0]?.url||data.data?.[0]?.url):Array.isArray(data.videos)&&data.videos[0];
    const path='/v1/tasks/'+id+'/artifacts/video/content';
    if(spec?.wanFamily==='seedance'&&(url===path||url===base+path)){
      job.state='succeeded';job.url='/wanapi-artifact/'+id;
    }else if(typeof url==='string'&&URL.canParse(url)&&new URL(url).protocol==='https:'){
      job.state='succeeded';job.url=url;
    }else{
      job.state='failed';job.error='WanAPI completed the task without an available media link. Check the task before resubmitting.';
    }
  }else if(['failed','expired','cancelled','canceled'].includes(status)){
    job.state='failed';job.error=reason(data,key,'WanAPI generation failed.');
  }
  return job;
}
async function generate(model,body,key){
  const spec=extra(model);
  if(!body||typeof body!=='object'||Array.isArray(body)||(spec?body.model!==spec.wire:'model' in body))throw Error('Invalid WanAPI native request.');
  return normalize(model,await request(endpoint(model),key,body),key);
}
async function poll(model,id,key){
  return normalize(model,await request(validateTask(model,id),key),key,id);
}
module.exports={validateKey,redact,balance,upload,validateTask,generate,poll,fetchArtifact};
