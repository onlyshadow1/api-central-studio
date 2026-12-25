'use strict';
// User-selected HTTPS services. Never follow a redirect with authorization or
// repeat a paid POST. Use one vetted DNS answer for the entire TLS connection.
const dns=require('node:dns/promises');
const https=require('node:https');
const {BlockList,isIP}=require('node:net');
const {Readable}=require('node:stream');

class ProviderError extends Error {
  constructor(message,status){
    super(message);
    if(status)this.status=status;
  }
}
const blocked=new BlockList(),globalV6=new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');
for(const [address,prefix] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['168.63.129.16',32],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],
  ['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],
  ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3],
  ['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]
])blocked.addSubnet(address,prefix,isIP(address)===6?'ipv6':'ipv4');
function publicAddress({address,family}){
  if(![4,6].includes(family)||isIP(address)!==family||address.includes('%'))return false;
  return family===4?!blocked.check(address,'ipv4'):
    globalV6.check(address,'ipv6')&&!blocked.check(address,'ipv6')
}
function endpoint(value){
  const bad=new ProviderError('Use a public HTTPS domain on port 443 without a username, password or fragment.');
  if(typeof value!=='string'||value.length>16384||!/^https:\/\/[^/?#@]+(?:[/?]|$)/i.test(value)||
      /[\\#\s\x00-\x1f\x7f]/.test(value))throw bad;
  let u;
  try{u=new URL(value)}catch{throw bad}
  const host=u.hostname;
  if(u.protocol!=='https:'||u.port||u.username||u.password||isIP(host)||!host.includes('.')||
    host.length>253||/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|onion)$/i.test(host)||
    !host.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))throw bad;
  return u
}
function normalizeBase(value){
  const raw=typeof value==='string'?value.trim():'';
  if(raw.length>2048||/[?#]/.test(raw)||/(?:^|\/)\.{1,2}(?:\/|$)|%(?:2e|2f|5c|00)/i.test(raw))
    throw new ProviderError('Use the API base URL only. Remove query strings, fragments and credentials.');
  return endpoint(raw).href.replace(/\/+$/,'')
}
async function resolve(host,signal){
  // Use an absolute name so an OS search suffix cannot turn a provider into
  // an internal host. Reject mixed public/private answers, including IPv6.
  let onAbort,addresses;
  const timeout=new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason);
    signal.addEventListener('abort',onAbort,{once:true})
  });
  try{addresses=await Promise.race([dns.lookup(host+'.',{all:true}),timeout])}
  finally{signal.removeEventListener('abort',onAbort)}
  if(!addresses.length||!addresses.every(publicAddress))
    throw new ProviderError('The provider must resolve exclusively to public internet addresses.');
  return addresses.find(a=>a.family===4)||addresses[0]
}
function authorize(headers,key,auth){
  if(!key)return;
  if(typeof key!=='string'||key.length>8192||!/^[!-~]+$/.test(key))
    throw new ProviderError('Enter a valid provider API key.');
  switch(auth){
    case 'bearer':headers.Authorization='Bearer '+key;break;
    case 'key':headers.Authorization='Key '+key;break;
    case 'x-api-key':case 'api-key':headers[auth]=key;break;
    default:throw new ProviderError('Choose a supported authentication method.');
  }
}
function statusError(status){
  const message=status===401||status===403?'The provider rejected access. Check the API key and authentication method.':
    status===408||status===504?'The provider request timed out.':
    status===404?'Provider endpoint not found. Check the API base URL and route.':
    status===429?'The provider has limited requests. Check usage and quota.':
    status>=300&&status<400?'Redirect blocked. Use the final provider URL.':
    'The provider could not complete this request.';
  return new ProviderError(message+' (HTTP '+status+')',status)
}
function safeError(err,signal){
  if(err instanceof ProviderError)return err;
  if(signal.aborted||err?.code==='ETIMEDOUT'||err?.name==='TimeoutError')
    return Object.assign(new ProviderError('The provider request timed out. Check its dashboard before retrying a generation.'),{code:'ETIMEDOUT'});
  return new ProviderError('Could not reach the provider. Check the API URL and network connection.')
}
async function* bounded(res,limit,signal){
  let size=0;
  try{
    for await(const chunk of res){
      size+=chunk.length;
      if(size>limit)throw new ProviderError('The provider response exceeds the size limit.');
      yield chunk
    }
  }catch(e){throw safeError(e,signal)}
}
async function request(urlString,{base,key,auth='bearer',method='GET',body,format='json',
    maxBytes=(format==='media'?768:4)*1024**2,timeoutMs=format==='media'?600000:30000}={}){
  const u=endpoint(urlString);
  if(key&&base&&u.origin!==new URL(normalizeBase(base)).origin)
    throw new ProviderError('The API key can only be used at its configured provider.');
  if(!['GET','POST'].includes(method)||method==='GET'&&body!==undefined||
     !['json','media'].includes(format)||!Number.isSafeInteger(maxBytes)||maxBytes<1||
     !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2147483647)
    throw new ProviderError('Invalid provider request settings.');
  const signal=AbortSignal.timeout(timeoutMs);
  try{
    const headers={Host:u.host,Accept:format==='json'?'application/json':'*/*','Accept-Encoding':'identity'};
    authorize(headers,key,auth);
    // Claude's Messages endpoint requires its API revision on each request.
    // No browser-supplied custom headers are permitted.
    if(u.origin==='https://api.anthropic.com'&&u.pathname==='/v1/messages'&&auth==='x-api-key')
      headers['anthropic-version']='2026-10-21';
    let bytes;
    if(body!==undefined){
      if(body instanceof FormData){
        const encoded=new Response(body);
        headers['Content-Type']=encoded.headers.get('content-type');
        bytes=Buffer.from(await encoded.arrayBuffer())
      }else{
        headers['Content-Type']='application/json';
        bytes=Buffer.from(JSON.stringify(body))
      }
      headers['Content-Length']=bytes.length
    }
    signal.throwIfAborted();
    const {address,family}=await resolve(u.hostname,signal);
    const res=await new Promise((ok,fail)=>{
      const req=https.request({hostname:address,family,port:443,servername:u.hostname,
        rejectUnauthorized:true,agent:false,signal,method,path:u.pathname+u.search,headers},ok);
      req.once('error',fail);
      req.end(bytes)
    });
    const status=res.statusCode,len=res.headers['content-length'];
    if(status<200||status>=300||format==='media'&&status!==200){res.destroy();throw statusError(status)}
    if(len!=null&&(!/^\d+$/.test(len)||Number(len)>maxBytes)){
      res.destroy();throw new ProviderError('The provider response exceeds the size limit.')
    }
    if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){
      res.destroy();throw new ProviderError('Unsupported provider response encoding.')
    }
    const chunks=bounded(res,maxBytes,signal);
    if(format==='media'){
      const fields={};
      if(len)fields['content-length']=len;
      if(res.headers['content-type'])fields['content-type']=res.headers['content-type'];
      return new Response(Readable.toWeb(Readable.from(chunks)),{headers:fields})
    }
    const parts=[];
    for await(const chunk of chunks)parts.push(chunk);
    try{
      const text=Buffer.concat(parts).toString('utf8');
      // Some gateways accidentally echo request headers even on success.
      return JSON.parse(text,(name,value)=>{
        if(key&&(name.includes(key)||typeof value==='string'&&value.includes(key)))throw new Error();
        return value
      })
    }catch{throw new ProviderError('The provider did not return a usable JSON response. Check the API base URL.')}
  }catch(e){throw safeError(e,signal)}
}
module.exports={normalizeBase,request,resolve};
