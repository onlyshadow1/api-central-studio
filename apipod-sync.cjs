'use strict';
// APIPod lists public IDs by output type. Its model pages embed the individual
// OpenAPI schemas as JSON. Never run page scripts or follow arbitrary links.
const pod=require('./apipod.cjs');
const indexURL='https://www.apipod.ai/pricing.md';
const validURL=/^https:\/\/www\.apipod\.ai\/models\/[\w-][\w.-]*\/[\w-][\w.-]*$/;
function index(markdown){
 const rows=[],ids=new Set(),counts={};
 let kind;
 for(const line of markdown.split(/\r?\n/)){
   if(line.startsWith('## ')){
     const head=/^## (Image|Video)s? \((\d+) models?\)/i.exec(line);
     kind=head?.[1].toLowerCase();
     if(kind)counts[kind]=Number(head[2]);
     continue
   }
   if(!kind||!line.startsWith('| ['))continue;
   const fields=/^\| \[(.+?)\]\((\S+?)\) \| `([\w.-]+)` \| [^|]*\| ([^|]+)\|/.exec(line);
   if(!fields)throw Error('Unexpected APIPod pricing row.');
   const [,name,url,id,price]=fields;
   if(ids.has(id)||!validURL.test(url)||!url.endsWith('/'+id))throw Error('Invalid APIPod model link or duplicate ID.');
   rows.push({name,url,id,kind,price:price.trim()});ids.add(id)
 }
 for(const k of ['image','video'])if(!counts[k]||rows.filter(r=>r.kind===k).length!==counts[k])throw Error('Incomplete APIPod '+k+' index.');
 return rows
}
function objectAfter(text,key){
 const marker='"'+key+'":',start=text.indexOf(marker);
 if(start<0)return;
 const value=text.slice(start+marker.length).trimStart();
 if(value[0]!=='{')return;
 let depth=0,quoted=false;
 for(let i=0;i<value.length;i++){
   const c=value[i];
   if(quoted&&c==='\\'){i++;continue}
   if(c==='"')quoted=!quoted;
   if(quoted)continue;
   if(c==='{')depth++;
   if(c==='}'&&!--depth)return JSON.parse(value.slice(0,i+1))
 }
}
function parseModel(row,html){
 const data=Array.from(html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)<\/script>/g),m=>JSON.parse(m[1])).join('');
 const api=objectAfter(data,'initialSchema'),meta=api?.info?.['x-apipod-metadata'];
 const endpoint='/v1/'+row.kind+'s/generations';
 if(meta?.modelId!==row.id||meta.modelType!==row.kind||!api.paths?.[endpoint]?.post)throw Error('Incompatible APIPod schema for '+row.id);
 const input=api.components.schemas.Input;
 const position=data.indexOf('"model_id":"'+row.id+'"');
 const pricing_config=position<0?undefined:objectAfter(data.slice(position),'pricing_config');
 return {...row,endpoint,schema:{properties:input.properties,required:input.required||[]},pricing_config}
}
async function read(url,signal){
 const res=await fetch(url,{redirect:'error',signal});
 if(!res.ok)throw Error('APIPod catalog returned HTTP '+res.status);
 const buffers=[];let bytes=0;
 for await(const chunk of res.body){
   bytes+=chunk.length;
   if(bytes>5_000_000)throw Error('APIPod catalog page too large.');
   buffers.push(chunk)
 }
 return Buffer.concat(buffers).toString()
}
async function discover(){
 const signal=AbortSignal.timeout(60000);
 const rows=index(await read(indexURL,signal));
 // Only retrieve individual pages for new IDs or changed listings.
 let next=0,skipped=0;
 await Promise.all(Array.from({length:4},async()=>{
   while(next<rows.length){
     const i=next++,row=rows[i],known=pod.mediaRow(row.id);
     if(known&&known.kind===row.kind&&known.url===row.url&&known.price===row.price){
       rows[i]={...known,...row};continue
     }
     // Validate each changed listing before accepting it. One incompatible
     // schema shouldn't prevent discovery of unrelated models.
     try{
       if(known&&known.kind!==row.kind)throw Error('APIPod model type changed.');
       const model=parseModel(row,await read(row.url,AbortSignal.any([signal,AbortSignal.timeout(12000)])));
       validate([model]);
       rows[i]=model
     }catch{
       rows[i]=known?.kind===row.kind?known:null;
       skipped++
     }
   }
 }));
 const available=rows.filter(Boolean);
 if(!available.length)throw Error('No usable APIPod media definitions.');
 if(skipped)Object.defineProperty(available,'skipped',{value:skipped});
 return available
}
function validate(rows){
 if(!Array.isArray(rows)||!rows.length||new Set(rows.map(m=>m.id)).size!==rows.length)throw Error('Invalid APIPod catalog.');
 for(const m of rows){
   const props=m.schema?.properties;
   if(!['video','image'].includes(m.kind)||m.endpoint!=='/v1/'+m.kind+'s/generations'||!validURL.test(m.url)||!m.url.endsWith('/'+m.id)||
     typeof m.name!=='string'||!m.name||!props?.model||Object.keys(props).length>128||!Array.isArray(m.schema.required)||
     m.schema.required.some(k=>!Object.hasOwn(props,k)))throw Error('Invalid APIPod media definition.');
   for(const [key,p] of Object.entries(props)){
     if(!/^[a-zA-Z][\w]{0,79}$/.test(key)||key in Object.prototype||!['array','integer','number','string','boolean'].includes(p.type)||
        (p.enum&&(!Array.isArray(p.enum)||p.enum.length>1000||p.enum.some(v=>!['string','number','boolean'].includes(typeof v))))||
        (key==='duration'&&p.maximum!=null&&(!Number.isSafeInteger(p.maximum)||!Number.isSafeInteger(p.minimum)||p.maximum-p.minimum>3600)))
       throw Error('Unsupported APIPod field in '+m.id+' ('+key+').')
   }
 }
}
function install(rows){
 validate(rows);
 pod.installMedia(rows)
}
module.exports={discover,install,index,parseModel};
