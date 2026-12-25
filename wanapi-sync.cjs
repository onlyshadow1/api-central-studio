'use strict';
const {advertisedPromptMax}=require('./compatible-models.cjs');
// No key is used. The public rate card names visual models, while text
// services link to /docs/ instead of /models/. Validate new API contracts
// against supported route pairs before enabling them.
const {base,extras,describe,families}=require('./wanapi-media.cjs');
const {models:legacy,nativeAdditions}=require('./wanapi-models.cjs');
const {isChecker}=require('./media-flags.cjs');
const origin='https://wanapi.app';
async function read(path){
 const r=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(8500)});
 if(!r.ok)throw Error('WanAPI documentation unavailable.');
 const raw=await r.text();
 if(raw.length>3000000)throw Error('Unexpected WanAPI response.');
 return raw
}
// Mobile-only duplicate labels and per-million token annotations are also
// present in the per-second rate cells. Keep the visible primary value.
const plain=s=>s.replace(/<span\b[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/gi,'')
 .replace(/<small\b[^>]*>\s*\$[\d.]+(?:<!-- -->|\s|\/)*1M video tokens\s*<\/small>/gi,'')
 .replace(/<[^>]+>/g,'').trim();
function tables(html){
 const map=new Map();
 for(const part of html.split(/<h2\b[^>]*>/i).slice(1)){
   const name=plain(part.split('</h2>')[0]).replace(/ pricing$/i,'');
   const table=part.match(/<table\b[^>]*>([\s\S]*?)<\/table>/i)?.[1];
   if(!table)continue;
   const rows=[...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m=>[...m[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c=>plain(c[1])));
   map.set(name,rows)
 }
 return map
}
let cache,pending;
async function pricing(force=false){
 if(!force&&cache?.expires>Date.now())return cache;
 if(!pending)pending=read('/pricing').then(html=>{
   const slugs=[...new Set([...html.matchAll(/href="\/models\/([a-z0-9-]{1,80})"/g)].map(m=>m[1]))];
   const map=tables(html);
   if(!slugs.length||map.size<4)throw Error('WanAPI returned an incomplete pricing page.');
   return cache={map,slugs,expires:Date.now()+300000}
 }).finally(()=>{pending=null});
 return pending
}
function parseSpec(id,doc){
 const name=doc?.info?.title?.replace(/ API$/,'');
 if(!/^[A-Za-z0-9][A-Za-z0-9 .+-]{1,75}$/.test(name)||!/^[a-z0-9-]{1,80}$/.test(id))return;
 const family=Object.keys(families).find(k=>{
   const [submit,poll]=families[k];
   return doc.paths?.[submit]?.post&&['{id}','{task_id}'].some(n=>doc.paths[poll+n]?.get)
 });
 if(!family)return;
 const raw=doc.paths[families[family][0]].post.requestBody?.content?.['application/json']?.schema;
 const schema=raw?.$ref==='#/components/schemas/Request'?doc.components?.schemas?.Request:raw;
 const p=schema?.properties;
 const wire=p?.model?.const||(p?.model?.enum?.includes(id)&&id);
 if(!wire||!/^(?:bytedance\/)?[a-z0-9.-]{1,80}$/.test(wire)||!p?.prompt)return;
 if(schema.required?.some(k=>!['model','prompt','audio','prompt_extend','reference_task_type','ratio','duration','resolution'].includes(k)))return;
 const res=(p.resolution?.enum||[p.resolution?.const]).filter(v=>/^(480p|720p|1080p|2k|4k)$/.test(v));
 if(family.startsWith('seedream')){
   if(!p.image||!p.size||!p.output_format||!p.background||!p[family==='seedream'?'nsfw_checker':'content_filter'])return;
   res.push('1k','1.5k','2k')
 }else if(!res.length||!p.duration)return;
 if(family==='seedance'&&(!p.aspectRatio||!p.inputReferences||!p.providerOptions?.properties?.bytedance?.properties?.content_filter))return;
 if(family==='happywan'&&(!p.reference_images||!p.content_filter))return;
 if(family==='muse'&&(!p.image_urls||!p.aspect_ratio))return;
 const m=describe(id,name,family,wire,res);
 m.promptMax=advertisedPromptMax(schema)??m.promptMax;
 const checker=m.safetyFlags[0];
 const fields=family==='seedance'?p.providerOptions.properties.bytedance.properties:p;
 if(checker&&!isChecker(checker,fields[checker]))m.safetyFlags=[];
 if(p.duration?.minimum>=1&&p.duration.maximum<=120&&p.duration.minimum<=p.duration.maximum){
   m.durations=m.durations.filter(n=>n>=p.duration.minimum&&n<=p.duration.maximum);
   if(!m.durations.length)return;
 }
 return m
}
function nativeSpec(slug,md,map){
 const id=md.match(/Documented model ID: `([a-z0-9.-]+)`/)?.[1];
 const name=md.match(/^# (Wan [A-Za-z0-9 .+-]{1,60})\r?$/m)?.[1];
 const resolutions=md.match(/Output resolution: ([^\r\n]+)\./)?.[1]?.toLowerCase().split(/,\s*/);
 if(!/^wan-[a-z0-9-]+$/.test(slug)||!id||!/^w(?:an)?[\d.]+-video(?:-[a-z0-9]+)*$/.test(id)||!name||
    !resolutions?.every(r=>/^(480p|720p|1080p|2k|4k)$/.test(r))||!md.includes('2–30 seconds')||
    !['reference_images','reference_videos','reference_audios','first_frame','last_frame','prompt_extend','nsfw_checker'].every(k=>md.includes(k)))return;
 const header=map?.get(name)?.[0];
 const optional=/nsfw_checker.{0,8}\bboolean\b/i.test(md)&&header?.[2]==='nsfw_checker=true'&&header[3]==='nsfw_checker=false';
 return {...legacy[0],id,name,resolutions,docs:origin+'/docs/'+slug,nativeSlug:slug,safetyFlags:optional?['nsfw_checker']:[]}
}
async function discover(){
 const {slugs,map}=await pricing(true);
 const out=[...legacy,...base];
 const fresh=slugs.filter(s=>!out.some(m=>m.docs.endsWith('/'+s))).slice(0,40);
 for(let i=0;i<fresh.length;i+=4){
   const found=await Promise.all(fresh.slice(i,i+4).map(async id=>{
     try{
       const m=id.startsWith('wan-')?nativeSpec(id,await read('/models/'+id+'/llms.txt'),map):parseSpec(id,JSON.parse(await read('/models/'+id+'/openapi.json')));
       if(m&&map.has(m.name)){
         calculate(m,{resolution:m.resolutions[0],duration:m.durations[0]},map);
         return m
       }
     }catch{/* A new contract cannot invalidate the existing catalog. */}
     return [...extras,...nativeAdditions].find(m=>m.docs.endsWith('/'+id))
   }));
   out.push(...found.filter(Boolean))
 }
 return out
}
function install(models){
 const ids=new Set([...legacy,...base].map(m=>m.id)),extra=base.slice(),native=[];
 for(const m of models){
   if(m?.nativeSlug&&!ids.has(m.id)&&/^wan-[a-z0-9-]+$/.test(m.nativeSlug)&&/^w(?:an)?[\d.]+-video(?:-[a-z0-9]+)*$/.test(m.id)&&
     /^Wan [A-Za-z0-9 .+-]{1,60}$/.test(m.name)&&Array.isArray(m.resolutions)&&m.resolutions.length&&m.resolutions.every(r=>/^(480p|720p|1080p|2k|4k)$/.test(r))){
     const safetyFlags=Array.isArray(m.safetyFlags)&&m.safetyFlags.includes('nsfw_checker')?['nsfw_checker']:[];
     native.push({...legacy[0],id:m.id,name:m.name,docs:origin+'/docs/'+m.nativeSlug,nativeSlug:m.nativeSlug,resolutions:m.resolutions,safetyFlags});ids.add(m.id);continue
   }
   if(!m||ids.has(m.id)||!Object.hasOwn(families,m.wanFamily)||!/^[a-z0-9-]{1,80}$/.test(m.id)||
     !/^(?:bytedance\/)?[a-z0-9.-]{1,80}$/.test(m.wire)||!/^[A-Za-z0-9][A-Za-z0-9 .+-]{1,75}$/.test(m.name)||
     !Array.isArray(m.resolutions)||!m.resolutions.every(r=>/^(480p|720p|1080p|1k|1\.5k|2k|4k)$/.test(r)))continue;
   const clean=describe(m.id,m.name,m.wanFamily,m.wire,m.resolutions);
   clean.promptMax=advertisedPromptMax(m)??clean.promptMax;
   if(!Array.isArray(m.safetyFlags)||!m.safetyFlags.includes(clean.safetyFlags[0]))clean.safetyFlags=[];
   if(clean.durations.length&&Array.isArray(m.durations))clean.durations=clean.durations.filter(n=>m.durations.includes(n));
   extra.push(clean);ids.add(m.id)
 }
 extras.splice(0,extras.length,...extra);
 nativeAdditions.splice(0,nativeAdditions.length,...native);
 const target=require('./wanapi.cjs').models;
 target.splice(0,target.length,...legacy,...extras,...native);
 return target
}
function calculate(m,{resolution,duration,refs=[],outputs=1,lowModeration},map){
 const rows=map.get(m.name);
 const fail=()=>{throw Error('Cannot verify the WanAPI price for this selection.')};
 if(!rows||!m.resolutions.includes(resolution)||!Number.isInteger(outputs)||outputs<1||outputs>4)fail();
 const money=s=>{const n=/^\$\d+(?:\.\d+)?(?:\/s)?$/.test(s)?parseFloat(s.slice(1)):0;if(!(n>0))fail();return n};
 const amount=n=>Number((n*outputs).toFixed(6));
 const total=' × '+outputs+' request'+(outputs===1?'':'s')+'.';
 if(m.output==='image'){
   const key=resolution.includes('x')?/exact-pixel 4k/i:resolution==='2k'?/^\w+ (above |2\.61).*\(2K\)/i:/^(?:Output|Image) up to .*1\.5K/i;
   const rate=money(rows.find(r=>key.test(r[0]))?.at(-1));
   const refRate=money(rows.find(r=>/^(Each|Every) reference image/i.test(r[0]))?.at(-1));
   const count=Math.max(0,refs.length-(m.wanFamily==='seedream'?1:0));
   return {usd:amount(rate+refRate*count),detail:'($'+rate+' per image + '+count+' billable references × $'+refRate+')'+total}
 }
 if(!m.durations.includes(duration))fail();
 const smart=duration===-1,seconds=smart?Math.max(...m.durations):duration;
 const input=refs.filter(r=>r.kind==='video').reduce((n,r)=>{if(!Number.isFinite(r.seconds)||r.seconds<=0)fail();return n+r.seconds},0);
 const matches=rows.filter(r=>r[0]?.toLowerCase()===resolution);
 let rate,inRate,detail='',billedInput=input;
 if(m.wanFamily==='muse'){
   const usd=money(rows.find(r=>r[0]===duration+' seconds')?.at(-1));
   return {usd:amount(usd),detail:'$'+usd+' per '+duration+'s clip'+total}
 }else if(m.nativeSlug){
   const row=matches[0];
   if(row?.length===6&&rows[0][2]==='nsfw_checker=true'&&rows[0][3]==='nsfw_checker=false'||row?.length===4&&rows[0][2]==='Wan API'){
     const col=row.length===6&&lowModeration===true?4:2;
     rate=inRate=money(row[col]);if(Math.abs(money(row[col+1])-5*rate)>.00051)fail()
   }else fail();
   if(input>15||!smart&&seconds+input>30)fail();
   if(smart)billedInput=0
 }else if(m.wanFamily==='happywan'){
   if(rows[0]?.[2]!=='content_filter=true'||rows[0][3]!=='content_filter=false')fail();
   const row=matches[0];
   if(row?.length===6){
     const col=lowModeration===true?4:2;
     rate=money(row[col]);inRate=money(row[col+1])
   }else if(row?.length===4)rate=inRate=money(row[lowModeration===true?3:2]);else fail()
 }else if(matches.length===2&&rows[0]?.[3]==='Wan API price'){
   rate=inRate=money(matches.find(r=>r[1]===(input?'With video':'No video'))?.[3]);
   if(input&&m.id==='seedance-2-5')billedInput=Math.max(input,Math.ceil(2*seconds/3));
   detail=' Estimated at 16:9 and 24 fps. Actual token usage and framing may change the cost.'
 }else if(matches.length===1&&rows[0]?.[2]==='With video input'){
   rate=inRate=money(matches[0][input?2:1])
   if(input)billedInput=Math.max(seconds,Math.ceil(input))
 }else fail();
 const usd=amount(seconds*rate+billedInput*inRate);
 return {usd,smart,rate,holdUsd:usd,detail:(smart?'Up to ':'')+'('+seconds+'s output × $'+rate+'/s'+(billedInput?' + '+billedInput+'s billable video input × $'+inRate+'/s':'')+')'+total+detail}
}
async function quoteMedia(m,input){return calculate(m,input,(await pricing()).map)}
module.exports={discover,install,parseSpec,nativeSpec,calculate,tables,quoteMedia};

