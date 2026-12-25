'use strict';
const {bindReferences}=require('./reference-bindings.cjs');
const { randomUUID } = require('node:crypto');
const {isTimeoutStatus}=require('./task-timeout.cjs');
const { estimate, usageUsd } = require('./openai-prices.cjs');
const SunburstSize = require('./public/sunburst.js');

// https://developers.openai.com/api/reference/resources/images/methods/edit
const base = 'https://api.openai.com/v1/';
const model = 'gpt-image-2.6-sunburst';
const maxFile = 49 * 1024 ** 2;
const maxTotal = 128 * 1024 ** 2;
const sizes = {
  '9:16': ['864x1536','1152x2048','2160x3840'],
  '16:9': ['1536x864','2048x1152','3840x2160'],
  '1:1': ['1024x1024','2048x2048','2880x2880'],
  '2:3': ['1024x1536','1344x2016','2336x3504'],
  '3:2': ['1536x1024','2016x1344','3504x2336'],
  '3:4': ['960x1280','1536x2048','2448x3264'],
  '4:3': ['1280x960','2048x1536','3264x2448'],
  '21:9': ['1568x672','2016x864','3808x1632'],
  '3:1': ['1536x512','2064x688','3840x1280']
};
const select = (id,name,values,initial) => ({id,name,type:'select',values,default:initial});
const spec = {
  id:model, name:'GPT Image 2.6 Sunburst', output:'image', lowModeration:true,
  alias:'openai/gpt-image-2.6/sunburst/edit',
  promptRequired:true, promptMax:32000, ratios:Object.keys(sizes), defaultRatio:'9:16',
  resolutions:['Standard','Large','Largest','Custom'], defaultResolution:'Standard', sizes, durations:[],
  modes:[{id:'edit',name:'Edit image',urls:true,links:false,documents:false,
    roles:[{id:'referenceImages',name:'Images',kind:'image',min:1,max:16,maxBytes:maxFile}]}],
  options:[
    select('openaiQuality','Quality',['low','medium','high','xhigh','max'],'high'),
    select('openaiComplexity','Complexity',['low','medium','high'],'high'),
    select('openaiFormat','File format',['png','jpeg','webp'],'png'),
    select('openaiBackground','Background',['auto','opaque','transparent'],'auto'),
    ...['Width','Height'].map(name=>({id:'openai'+name,name:name+' (px)',type:'number',step:16,min:16,max:3840,default:''}))
  ]
};

function validateKey(key) {
  if (typeof key !== 'string' || !/^sk-[A-Za-z0-9_-]{16,512}$/.test(key) || key.startsWith('sk-admin-')) {
    throw Error('Enter an OpenAI project API key from the organization that received your credit.');
  }
}

function httpError(status,code) {
  if (['credit_balance_exhausted','insufficient_quota','billing_hard_limit_reached','billing_not_active'].includes(code))
    return 'Check the linked organization’s credit grants, expiration and billing limits in OpenAI.';
  if (code === 'model_not_found' || status === 404)
    return 'This OpenAI project cannot access GPT Image 2.6 Sunburst. Check the project and model permissions.';
  if (['moderation_blocked','content_policy_violation','safety_violation'].includes(code))
    return 'OpenAI declined this edit. Review the prompt and references before trying again.';
  return ({
    400:'OpenAI could not use these inputs. Check your reference files, URLs and image settings.',
    401:'OpenAI rejected this API key. Check the project key or reconnect with a new one.',
    403:'Access denied. Check organization verification, model access and key permissions for Models read and Images write.',
    413:'OpenAI could not accept this much image data. Reduce the file sizes.',
    429:'OpenAI rate limit reached. Check usage and limits for your project before trying again.'
  })[status] || 'OpenAI request failed (HTTP '+status+'). Check OpenAI usage before resubmitting.';
}

async function request(path,key,init={}) {
  validateKey(key);
  const edit = path === 'images/edits';
  const signal=AbortSignal.timeout(edit ? 900000 : 20000);
  const timeout=()=>Error(edit?'The OpenAI image request timed out. Check OpenAI usage before retrying. No automatic retry was made.':
    'The OpenAI access check timed out. Check the connection and retry.');
  let res;
  try {
    res = await fetch(base+path, {
      ...init, headers:{...init.headers,Authorization:'Bearer '+key},
      signal, redirect:'error'
    });
  } catch (error) {
    if(signal.aborted||error?.name==='TimeoutError'||error?.code==='ETIMEDOUT'||error?.cause?.code==='ETIMEDOUT')throw timeout();
    throw Error(edit ? 'OpenAI connection interrupted. Check API usage before retrying. No automatic retry was made.' :
      'Could not reach OpenAI to check Sunburst access. Check the connection and retry.');
  }
  // Do not pass upstream messages to the UI. They may contain fragments of keys or inputs.
  const data = await res.json().catch(()=>null);
  if(res.status===408||res.status===504||(!data&&signal.aborted)||isTimeoutStatus(data?.status)||isTimeoutStatus(data?.error?.code))throw timeout();
  if (!res.ok) throw Error(httpError(res.status,data?.error?.code));
  if (!data) throw Error('OpenAI returned an unreadable response. Check usage before retrying.');
  return {data,organization:res.headers.get('openai-organization')};
}

async function balance(key) {
  // A project key checks model availability. Only the dashboard is authoritative for grants.
  const {data,organization} = await request('models/'+model,key);
  if (data.id !== model) throw Error('OpenAI did not confirm access to GPT Image 2.6 Sunburst.');
  return {model:data.id, organization:organization||null};
}

function settings(input) {
  if (input.model !== model || input.mode !== 'edit') throw Error('Choose GPT Image 2.6 Sunburst in Edit image mode.');
  const ratio = input.ratio ?? spec.defaultRatio, index = spec.resolutions.indexOf(input.resolution ?? spec.defaultResolution);
  const custom = input.resolution === 'Custom';
  if (index < 0 || (!custom && !Object.hasOwn(sizes,ratio))) throw Error('Choose a supported OpenAI image size.');
  const size = custom ? SunburstSize.read(input.options?.openaiWidth,input.options?.openaiHeight) : sizes[ratio][index];
  if (![1,2,3,4].includes(input.outputs ?? 1)) throw Error('Choose between one and four images.');
  const [quality,complexity,output_format,background] = spec.options.filter(o=>o.type==='select').map(option=>{
    const value = input.options?.[option.id] ?? option.default;
    if (!option.values.includes(value)) throw Error('Invalid '+option.name.toLowerCase()+'.');
    return value;
  });
  if (background === 'transparent' && output_format === 'jpeg') throw Error('Choose PNG or WebP for a transparent background.');
  return {model,size,quality,complexity,output_format,background,n:1,...(input.lowModeration===true?{moderation:'low'}:{})};
}

function quote(input) {
  const opts = settings(input);
  return estimate({...opts,outputs:input.outputs??1});
}

function build(input) {
  const opts = settings(input);
  if (!Array.isArray(input.refs) || !input.refs.length || input.refs.length>16)
    throw Error('Add 1–16 reference images to edit.');
  if (typeof input.prompt!=='string' || !input.prompt.trim()) throw Error('Describe the image edit.');
  const {prompt} = bindReferences('openai',spec,input);
  const images = input.refs.map(r=>{
    if (r?.kind!=='image' || r.role!=='referenceImages') throw Error('Sunburst accepts image references only.');
    if (r.file instanceof Blob) return r.file;
    let url;
    try { url = new URL(r.url); } catch {}
    if (url?.protocol!=='https:' || url.username || url.password || url.href.length>16384)
      throw Error('Choose an image file or a direct HTTPS image link.');
    return url.href;
  });
  return {params:{...opts,prompt},images};
}

// Files arrive with the confirmed request, never during a price check or draft save.
// The manifest keeps file positions stable even when direct links are interleaved.
async function parseForm(bytes,contentType) {
  const form = await new Response(bytes,{headers:{'Content-Type':contentType}}).formData();
  const manifest = form.get('input');
  if (typeof manifest!=='string' || manifest.length>1024**2) throw Error('Invalid OpenAI edit request.');
  const input = JSON.parse(manifest);
  if (!Array.isArray(input?.refs) || input.refs.length>16) throw Error('Choose up to 16 images.');
  let total = 0;
  for (const [i,r] of input.refs.entries()) {
    if (r.url) continue;
    const file = form.get('image'+i);
    if (!(file instanceof Blob) || !file.size || file.size>maxFile) throw Error('Choose an image of up to 49 MB.');
    total += file.size;
    if (total>maxTotal) throw Error('Use up to 128 MB of local files per edit.');
    const bytes = Buffer.from(await file.slice(0,12).arrayBuffer());
    const type = bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':
      bytes.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':
      bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'?'image/webp':null;
    if (!type) throw Error('Reference '+(i+1)+' must be PNG, JPEG or WebP.');
    r.file = file.slice(0,file.size,type);
  }
  return input;
}

async function payload({params,images}) {
  if (images.every(x=>x instanceof Blob)) {
    const body = new FormData();
    for (const [key,value] of Object.entries(params)) body.append(key,String(value));
    images.forEach((image,i)=>body.append('image[]',image,'image'+(i+1)+'.'+image.type.slice(6)));
    return {body};
  }
  // The Images API accepts HTTPS URLs in JSON. Never fetch arbitrary links on the PC.
  const refs = [];
  for (const image of images) {
    if (typeof image==='string') refs.push({image_url:image});
    else {
      const url = 'data:'+image.type+';base64,'+Buffer.from(await image.arrayBuffer()).toString('base64');
      if (url.length>20971520) throw Error('When mixing links with local images, keep each file under 15 MB or use all files.');
      refs.push({image_url:url});
    }
  }
  return {headers:{'Content-Type':'application/json'},body:JSON.stringify({...params,images:refs})};
}

function validateTask(name,id) {
  if (name!==model || typeof id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
    throw Error('Invalid Sunburst task.');
}

function createOpenAI(archive) {
  const jobs = new Map(), scope = ['openai',model];
  async function run(id,init,key) {
    try {
      const {data} = await request('images/edits',key,{method:'POST',...init});
      const output = data?.data?.[0]?.b64_json;
      if (typeof output!=='string' || !output) throw Error('OpenAI returned no image. Check usage before retrying.');
      let saved;
      try {
        saved = await archive.save(scope,id,()=>new Response(Buffer.from(output,'base64')),'image');
      } catch {
        throw Error('OpenAI returned an image but API Central could not save it. Check disk space and API usage before retrying.');
      }
      jobs.set(id,{state:'succeeded',usageUsd:usageUsd(data.usage),url:saved.url,localUrl:saved.url});
    } catch (err) {
      jobs.set(id,{state:'failed',error:err.message});
    } finally {
      setTimeout(()=>jobs.delete(id),86400000).unref();
    }
  }

  async function generate(name,request,key) {
    const id = randomUUID();
    validateTask(name,id);
    const init = await payload(request);
    jobs.set(id,{state:'running'});
    // One upstream edit per confirmed output. Polling and reconnects only read state.
    void run(id,init,key);
    return {id,state:'running'};
  }

  async function poll(name,id) {
    validateTask(name,id);
    const job = jobs.get(id);
    if (job && job.state!=='succeeded') return {id,...job};
    const {url} = await archive.check(scope,id);
    return url ? {id,state:'succeeded',url,localUrl:url,usageUsd:job?.usageUsd??null} :
      {id,state:'failed',error:'No local result found. Check OpenAI usage before retrying. This edit was not resubmitted.'};
  }

  return {
    id:'openai',name:'OpenAI',models:[spec],docs:'https://developers.openai.com/api/docs/models/',
    keyPlaceholder:'sk-proj-…',keyHelp:'https://platform.openai.com/api-keys',
    validateKey,balance,quote,build,generate,poll,validateTask,parseForm,maxFormBytes:maxTotal+2*1024**2
  };
}
module.exports = {createOpenAI,parseForm,maxFormBytes:maxTotal+2*1024**2};
