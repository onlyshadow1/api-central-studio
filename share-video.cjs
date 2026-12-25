'use strict';
// Import only public post metadata and an associated, directly playable MP4.
// No ambient credentials, cookies, shell commands, webviews or page scripts.
const https=require('node:https');
const zlib=require('node:zlib');
const {promisify}=require('node:util');
const {resolve}=require('./compatible-http.cjs');
const maxPage=6*1024**2,maxMovie=100*1024**2;
const decompress=new Map([['gzip',promisify(zlib.gunzip)],['br',promisify(zlib.brotliDecompress)],['deflate',promisify(zlib.inflate)]]);
const messages={
  link:'Use an Instagram Reel or Pinterest Pin link.',
  restricted:'Instagram requires a signed-in viewer for this Reel. Choose a video file you have saved.',
  unavailable:'This link did not provide a public MP4. Add the video file instead.',
  timeout:'The video took too long to load. Try adding the file instead.',
  size:'Choose a video of 100 MB or less.',
  busy:'Two videos are already importing. Try again shortly.'
};
class ShareError extends Error{
  constructor(code){super(messages[code]);this.code=code}
}
function check(ok,code='unavailable'){if(!ok)throw new ShareError(code)}

function url(text,base){
  if(typeof text!=='string'||!text||text.length>16384||/[\s\\\0-\x1f\x7f]/.test(text))return;
  if(!base&&!/^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(text))return;
  let u;
  try{u=new URL(text,base)}catch{return}
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.hostname.length>253)return;
  if(!u.hostname.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))return;
  u.hash='';
  return u
}
const pinterest=/^(?:(?:www|m|[a-z]{2})\.)?pinterest\.(?:com|com\.br|com\.mx|com\.au|co\.uk|ca|es|fr|de|at|it|pt|ch|jp|nz|se|dk|cl|ph|ru|co\.kr|ie|in|co\.nz)$/;
function post(u,previous){
  const error=previous?'unavailable':'link';
  check(u,error);
  const host=u.hostname,path=u.pathname;
  let platform,id,short;
  if(/^(?:(?:www|m)\.)?instagram\.com$/.test(host)){
    if(previous?.embedded){
      check(path===previous.u.pathname);
      u.search='';
      return {...previous,u}
    }
    const reel=path.match(/^\/(?:[A-Za-z0-9_.]{1,30}\/)?(?:reel|reels|p|tv)\/([\w-]{1,80})\/?$/);
    check(reel||/^\/share\/(?:reel\/)?[\w-]{1,80}\/?$/.test(path),error);
    platform='instagram';
    if(!path.startsWith('/share/'))id=reel?.[1]
  }else if(host==='pin.it'){
    short=path.match(/^\/([\w-]{1,80})\/?$/)?.[1];
    check(short,error);
    platform='pinterest'
  }else if(previous?.short&&host==='api.pinterest.com'){
    // pin.it can redirect through Pinterest's own short-link resolver.
    short=previous.short;
    check(path.replace(/\/$/,'')==='/url_shortener/'+short+'/redirect');
    platform='pinterest'
  }else{
    check(pinterest.test(host),error);
    id=path.match(/^\/pin\/(?:[^/]{1,600}--)?([0-9]{1,32})(?:\/sent)?\/?$/)?.[1];
    check(id,error);
    // Short links often end at a share landing screen. Use the public Pin.
    if(/\/sent\/?$/.test(path))u.pathname='/pin/'+id+'/';
    platform='pinterest'
  }
  if(previous)check(previous.platform===platform&&(!previous.id||id===previous.id));
  // Share-link tracking parameters and source app hints aren't needed.
  u.search='';
  return {u,platform,id,short}
}
function media(u,platform){
  if(!u||/\.(?:m3u8|mpd|jpg|webp|png|gif|ts|m4a|mov|webm)$/i.test(u.pathname))return false;
  return platform==='instagram'?/\.(?:cdninstagram\.com|fbcdn\.net)$/.test(u.hostname):/\.pinimg\.com$/.test(u.hostname)
}

async function get(u,movie,signal){
  signal.throwIfAborted();
  const {address,family}=await resolve(u.hostname,signal);
  signal.throwIfAborted();
  const headers={Host:u.host,Accept:movie?'video/mp4, application/octet-stream':'text/html, application/xhtml+xml',
    'Accept-Encoding':'identity','User-Agent':'API-Central-Studio/1.0'};
  // Recheck every hop, including media redirects. Pin the already validated
  // address and use the actual domain for TLS and certificate validation.
  const res=await new Promise((yes,no)=>{
    const req=https.request({hostname:address,family,port:443,servername:u.hostname,method:'GET',
      rejectUnauthorized:true,agent:false,signal,path:u.pathname+u.search,headers},yes);
    req.once('error',no);
    req.end()
  });
  try{
    const status=res.statusCode,h=res.headers;
    if([301,302,303,307,308].includes(status)){
      check(h.location);
      return {location:h.location}
    }
    check(status!==408&&status!==504,'timeout');
    const encoding=String(h['content-encoding']||'identity').trim().toLowerCase();
    check(status===200&&(encoding==='identity'||(!movie&&decompress.has(encoding))));
    const mime=String(h['content-type']||'').split(';')[0].trim().toLowerCase();
    check(movie?['video/mp4','application/octet-stream','application/mp4'].includes(mime):
      ['text/html','application/xhtml+xml'].includes(mime));
    const max=movie?maxMovie:maxPage,code=movie?'size':'unavailable',len=h['content-length'];
    if(len!=null)check(/^\d+$/.test(len)&&Number(len)<=max,code);
    const parts=[];
    let size=0;
    for await(const part of res){
      signal.throwIfAborted();
      size+=part.length;
      check(size<=max,code);
      check(parts.length<131072);
      parts.push(part)
    }
    check(size>0&&(len==null||Number(len)===size));
    const body=Buffer.concat(parts,size);
    if(encoding==='identity')return {bytes:body};
    // Some page servers ignore identity. Bound the decoded size as well.
    const bytes=await decompress.get(encoding)(body,{maxOutputLength:maxPage});
    signal.throwIfAborted();
    return {bytes}
  }finally{res.destroy()}
}

function attributes(tag){
  const attrs=Object.create(null);
  for(const [,name,dq,sq,plain] of tag.matchAll(/\s([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g)){
    attrs[name.toLowerCase()]=(dq??sq??plain).replace(/&(?:amp|#0*38|#x0*26);/ig,'&')
  }
  return attrs
}
// Use page-level metadata or records scoped to this specific post. Never
// select a random MP4 elsewhere on the page (for example, a related Pin).
function metadata(html,page){
  // These pages can return 200 with an og:image and no playable video.
  // Never treat the cover or a recommended clip as the shared Reel.
  if(page.platform==='instagram'&&(/"title"\s*:\s*"Age-restricted content"/i.test(html)||
    />\s*Age-restricted content\s*<[^>]+>[^]{0,900}This content is age-restricted based on your age or account settings/i.test(html))){
    throw new ShareError('restricted')
  }
  check(!/<title\b[^<>]*>[^<>]*(?:log in|login|private|unavailable)|<input\b[^<>]*type=["']password["']|"login_required"\s*:\s*true/i.test(html));
  let best,score=-1,canonical,tags=0,budget=75000,videoPost=false,unscoped=0;
  function matches(text){
    if(!page.id)return false;
    try{return post(url(text,page.u),{platform:page.platform,id:page.id}).id===page.id}
    catch{return false}
  }
  function offer(text,priority,width){
    if(typeof text!=='string')return;
    const u=url(text);
    if(!media(u,page.platform))return;
    const rank=priority*100000+(Number.isInteger(width)&&width>0&&width<100000?width:0);
    if(rank>score){best=u;score=rank}
  }
  function state(root,structured){
    const stack=[root];
    while(stack.length&&budget>0){
      const obj=stack.pop();
      if(!obj||typeof obj!=='object')continue;
      if(structured&&[obj['@type']].flat().includes('VideoObject')){
        const owner=obj.mainEntityOfPage?.['@id']||obj.url||obj['@id'];
        if(typeof owner!=='string'||!owner.startsWith('https://')){
          unscoped++;
          offer(obj.contentUrl||obj.contentURL,1,obj.width)
        }else if(matches(owner))offer(obj.contentUrl||obj.contentURL,2,obj.width)
      }
      if(page.platform==='instagram'&&page.id&&[obj.shortcode,obj.code].includes(page.id)){
        offer(obj.video_url,3,obj.dimensions?.width);
        if(Array.isArray(obj.video_versions))for(const v of obj.video_versions)offer(v?.url,3,v?.width)
      }
      if(page.platform==='pinterest'&&page.id&&[obj.id,obj.pin_id,obj.pinId].includes(page.id)){
        const list=obj.videos?.video_list||obj.video?.video_list;
        if(list&&typeof list==='object')for(const v of Object.values(list))offer(v?.url,3,v?.width)
      }
      for(const key in obj){
        if(--budget<=0)break;
        // Search only primary schema.org relations, never a recommendation list.
        if(structured&&!Array.isArray(obj)&&!['@graph','mainEntity','video'].includes(key))continue;
        if(obj[key]&&typeof obj[key]==='object')stack.push(obj[key])
      }
    }
  }
  const re=/<(meta|link|script|video|source)\b[^<>]{0,24576}>/gi;
  let m,videoCount=0,videoSrc;
  while((m=re.exec(html))&&++tags<3000){
    const name=m[1].toLowerCase(),a=attributes(m[0]);
    if(name==='meta'){
      const property=(a.property||a.name||a.itemprop||'').toLowerCase();
      if(['og:video','og:video:secure_url','og:video:url','twitter:player:stream','contenturl'].includes(property))
        offer(a.content,2);
      if(property==='og:url')canonical=a.content
      if(property==='og:type'&&/^video(?:\.|$)/i.test(a.content))videoPost=true
    }else if(name==='link'&&a.rel==='canonical')canonical=a.href;
    else if(name==='video'){
      if(++videoCount===1)videoSrc=a.src;
    }else if(name==='source'&&videoCount===1&&a.type?.toLowerCase()==='video/mp4')videoSrc=a.src;
    else if(name==='script'){
      const end=html.indexOf('</script',re.lastIndex);
      if(end<0)break;
      const start=re.lastIndex;
      re.lastIndex=end+8;
      if(budget<1||a.src)continue;
      const type=(a.type||'').split(';')[0].toLowerCase();
      if(!['application/ld+json','application/json'].includes(type))continue;
      let obj;
      try{obj=JSON.parse(html.slice(start,end))}catch{continue}
      state(obj,type==='application/ld+json')
    }
  }
  if(videoCount===1&&(page.embedded||(videoPost&&matches(canonical))))offer(videoSrc,0);
  if(!page.id||(canonical&&!matches(canonical)&&score<300000)||(unscoped>1&&score<200000))best=undefined;
  return {best,canonical,videoPost}
}

// Reject HTML login pages, audio-only containers and incomplete downloads.
// Character Lab separately confirms the browser can decode this video.
function mp4(bytes){
  let boxes=0,video=false,data=false;
  function scan(start,end,parent){
    for(let i=start;i<end;){
      check(++boxes<32768&&end-i>=8);
      let n=bytes.readUInt32BE(i),header=8;
      const type=bytes.toString('latin1',i+4,i+8);
      if(i===0)check(type==='ftyp');
      if(n===1){check(end-i>=16);n=Number(bytes.readBigUInt64BE(i+8));header=16}
      else if(!n)n=end-i;
      check(n>=header&&n<=end-i);
      const at=i+header;
      if(type==='mdat'&&!parent&&n>header)data=true;
      if(type==='hdlr'&&parent==='mdia'&&n>=header+12&&bytes.toString('latin1',at+8,at+12)==='vide')video=true;
      if(type===({root:'moov',moov:'trak',trak:'mdia'})[parent||'root'])scan(at,i+n,type);
      i+=n
    }
  }
  scan(0,bytes.length,'');
  check(data&&video)
}
async function load(page,signal){
  const seen=new Set();
  let file;
  for(let i=0;i<6;i++){
    check(!seen.has(page.u.href));
    seen.add(page.u.href);
    const {location,bytes}=await get(page.u,false,signal);
    if(location){page=post(url(location,page.u),page);continue}
    const {best,canonical,videoPost}=metadata(bytes.toString('utf8'),page);
    if(best){file=best;break}
    check(canonical&&!page.embedded);
    const next=post(url(canonical,page.u),page);
    if(page.id){
      // Only try the public player for a positive video declaration and
      // matching canonical ID. Never try it after an access refusal.
      check(page.platform==='instagram'&&videoPost);
      next.u.pathname=next.u.pathname.replace(/\/$/,'')+'/embed/';
      next.embedded=true
    }
    page=next
  }
  for(let i=0;i<3;i++){
    check(media(file,page.platform)&&!seen.has(file.href));
    seen.add(file.href);
    const {location,bytes}=await get(file,true,signal);
    if(location){file=url(location,file);continue}
    mp4(bytes);
    return {bytes,type:'video/mp4',name:page.platform==='instagram'?'instagram-reel.mp4':'pinterest-pin.mp4'}
  }
  throw new ShareError('unavailable')
}
let active=0;
async function resolveVideo(value,{signal}={}){
  const page=post(url(typeof value==='string'?value.trim():value));
  check(active<2,'busy');
  const limit=AbortSignal.timeout(45000),deadline=signal?AbortSignal.any([limit,signal]):limit;
  active++;
  try{return await load(page,deadline)}
  catch(e){
    if(e instanceof ShareError)throw e;
    throw new ShareError(deadline.aborted||e?.code==='ETIMEDOUT'?'timeout':'unavailable')
  }finally{active--}
}
module.exports={resolveVideo,mp4};
