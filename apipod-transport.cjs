'use strict';
// https://www.apipod.ai/docs/asynchronous-tasks
// https://github.com/geniuspath/apipod-cli/tree/main/internal/api (account.go, upload.go)
const {randomUUID}=require('node:crypto');
const {isTimeoutStatus}=require('./task-timeout.cjs');
const {basename}=require('node:path').win32;
const base='https://api.apipod.ai/v1';
function validateKey(key){
  if(typeof key!=='string'||!/^sk-[A-Za-z0-9._-]{1,4093}$/.test(key)){
    throw Error('Enter an APIPod API key starting with sk- without the Bearer prefix.');
  }
}
function redact(value){
  return String(value).replace(/Bearer\s+\S+/gi,'Bearer [private]').replace(/\bsk-[A-Za-z0-9._-]+/gi,'[private]');
}
function reason(data,key,fallback){
  const message=data?.error_message||data?.error?.message||
    (typeof data?.error==='string'&&data.error)||data?.error_description||data?.message||data?.error_code||fallback;
  return redact(String(message).replaceAll(key,'[private]')).slice(0,500);
}
function secureUrl(value){
  if(typeof value!=='string'||!URL.canParse(value))return false;
  const url=new URL(value);
  return url.protocol==='https:'&&!url.username&&!url.password;
}
async function request(path,key,body,{media=false,sync=false}={}){
  validateKey(key);
  const headers=path==='/messages'
    ?{'x-api-key':key,'anthropic-version':'2023-06-01',Accept:'application/json'}
    :{Authorization:'Bearer '+key,Accept:'application/json'};
  if(media)headers['Idempotency-Key']=randomUUID();
  if(body!==undefined&&!(body instanceof FormData)){
    headers['Content-Type']='application/json';
    body=JSON.stringify(body);
  }
  // No automatic retries for submissions or redirects carrying credentials.
  const root=sync?'https://api-sync.apipod.ai/v1':base;
  const unknown='APIPod submission status unknown. Check your APIPod account before retrying.';
  let response;
  try{
    response=await fetch(root+path,{method:body===undefined?'GET':'POST',headers,body,
      signal:AbortSignal.timeout(sync?600000:body instanceof FormData?300000:90000),redirect:'error'});
  }catch(error){
    // The deadline applies to one HTTP exchange. A slow status read gives
    // no evidence that APIPod stopped the associated generation.
    if(error?.name==='TimeoutError'&&body===undefined&&path.includes('/status/')){
      throw Error('The APIPod status check timed out. The task may still be running.');
    }
    throw Error(media||sync?unknown:'Could not reach APIPod. Check your connection.');
  }
  const data=await response.json().catch(()=>null);
  if(!data&&(media||sync)&&response.ok)throw Error(unknown);
  if(!response.ok||!data||data.error||(data.code!=null&&![0,200].includes(Number(data.code)))){
    const msg=response.status===401?'Invalid or expired API key.':'Unexpected response (HTTP '+response.status+').';
    throw Error('APIPod: '+reason(data,key,msg));
  }
  return data;
}
async function balance(key){
  const {data}=await request('/account/balance',key);
  const usd=data?.balance_usd;
  if(!Number.isFinite(usd))throw Error('APIPod did not return a valid USD balance.');
  return {usd,availableUsd:usd,keyRemainingUsd:null};
}
async function upload(key,bytes,name,mime){
  if(!bytes?.length||!/^(image|video|audio)\/[a-z0-9.+-]+$/i.test(mime))throw Error('Invalid APIPod media file.');
  const form=new FormData();
  form.append('file',new Blob([bytes],{type:mime}),basename(name||'reference').replace(/[\r\n]/g,'')||'reference');
  const {data}=await request('/uploads',key,form);
  if(!secureUrl(data?.url))throw Error('APIPod did not return a secure upload URL.');
  return data.url;
}
function kindOf(model){
  if(!model||typeof model.id!=='string'||!model.id)throw Error('Missing APIPod model.');
  for(const kind of [model.kind,model.output]){
    if(['image','video','text','llm','chat','embedding','embeddings'].includes(kind))return kind;
  }
  throw Error('Unsupported APIPod model type.');
}
function mediaPath(model){
  const kind=kindOf(model);
  if(!['image','video'].includes(kind))throw Error('Only APIPod media tasks support polling.');
  return '/'+kind+'s';
}
function validateTask(model,id){
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,256}$/.test(id))throw Error('Invalid APIPod task ID.');
  return mediaPath(model)+'/status/'+id;
}
function taskError(data,key,fallback){
  // A generic response acknowledgement is not a generation error.
  const reasonText=reason(data,key,'').trim();
  return !reasonText||/^(?:success|ok)$/i.test(reasonText)?fallback:reasonText;
}
function normalize(model,data,key,expected){
  const id=data?.task_id??expected;
  if(!data||!id)throw Error('APIPod returned no task. Check your APIPod account before retrying.');
  validateTask(model,id);
  if(expected&&id!==expected)throw Error('APIPod returned a different task ID.');
  const job={id,state:'running',url:'',urls:[],error:''};
  if(Number.isFinite(data.progress))job.progress=data.progress;
  const status=typeof data.status==='string'?data.status.trim().toLowerCase():data.status;
  if(status==='completed'){
    const cost=data.usage?.cost;
    if(Number.isFinite(cost)&&cost>=0)job.costUsd=cost;
    // A single result can be represented directly. Only consider explicit
    // result assets on completed tasks, never previews or echoed inputs.
    const assets=Array.isArray(data.result)?data.result:[data.result];
    job.urls=assets.map(x=>typeof x==='string'?x:x?.url).filter(secureUrl);
    job.url=job.urls[0]||'';
    if(typeof data.text==='string')job.text=data.text;
    if(job.url||job.text)job.state='succeeded';
    else{
      job.state='failed';
      job.error=taskError(data,key,'APIPod completed the task without a usable result. Check the task before resubmitting.');
    }
  }else if(['failed','cancelled','canceled'].includes(status)||isTimeoutStatus(status)){
    job.state='failed';
    const fallback=status==='failed'?'APIPod generation failed.':
      status.startsWith('time')?'APIPod reported that the task timed out.':'APIPod task cancelled.';
    job.error=taskError(data,key,fallback);
    if(status.startsWith('time')&&!/timeout|timed out/i.test(job.error)){
      job.error=(fallback+' '+job.error).slice(0,500);
    }
  }else if((expected||status)&&!['pending','processing','queued','running'].includes(status)){
    throw Error('Unknown APIPod task status. Check the task in APIPod.');
  }
  return job;
}
async function generate(model,body,key){
  const kind=kindOf(model);
  if(!body||typeof body!=='object'||Array.isArray(body)||('model' in body&&body.model!==model.id)){
    throw Error('Invalid APIPod request or model mismatch.');
  }
  const payload={...body,model:model.id};
  if(kind==='image'||kind==='video'){
    const {data}=await request(mediaPath(model)+'/generations',key,payload,{media:true});
    return normalize(model,data,key);
  }
  const embedding=kind==='embedding'||kind==='embeddings';
  if(!embedding){
    if(!payload.messages&&typeof payload.prompt==='string'){
      payload.messages=[{role:'user',content:payload.prompt}];
      delete payload.prompt;
    }
    if(!Array.isArray(payload.messages)||!payload.messages.length)throw Error('APIPod needs at least one chat message.');
    payload.stream=false;
  }else if(!payload.input)throw Error('APIPod needs an embedding input.');
  // Match each model's supported_api_formats. A fallback POST could charge twice.
  const claude=model.id.startsWith('claude-');
  const responses=['gpt-6-astra','gpt-5.4-pro'].includes(model.id);
  if(claude)payload.max_tokens??=1024;
  if(responses){
    payload.input=payload.messages;
    delete payload.messages;
    if(payload.max_tokens!==undefined){
      payload.max_output_tokens=payload.max_tokens;
      delete payload.max_tokens;
    }
  }else if(/^gpt-/.test(model.id)&&payload.max_tokens!==undefined){
    payload.max_completion_tokens=payload.max_tokens;
    delete payload.max_tokens;
  }
  const route=embedding?'/embeddings':claude?'/messages':responses?'/responses':'/chat/completions';
  const result=await request(route,key,payload,{sync:true});
  let text;
  if(embedding)text=JSON.stringify(result.data);
  else if(claude)text=result.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n');
  else if(responses)text=result.output_text||result.output?.flatMap(x=>x.content||[])
    .filter(x=>x.type==='output_text').map(x=>x.text).join('\n');
  else text=result.choices?.[0]?.message?.content;
  if(typeof text!=='string'||!text)throw Error('APIPod returned no text. Check your APIPod account before retrying.');
  return {id:result.id||randomUUID(),state:'succeeded',text,url:'',urls:[],error:''};
}
async function poll(model,id,key){
  const {data}=await request(validateTask(model,id),key);
  return normalize(model,data,key,id);
}
module.exports={validateKey,redact,balance,upload,validateTask,generate,poll};
