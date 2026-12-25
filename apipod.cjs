'use strict';
const {bindReferences}=require('./reference-bindings.cjs');
const {advertisedPromptMax}=require('./compatible-models.cjs');
// Bundled pricing.md snapshot and APIPod's per-model OpenAPI Input schemas.
const catalog=require('./apipod-catalog.json');
const transport=require('./apipod-transport.cjs');
const {isChecker}=require('./media-flags.cjs');
const main='wan3.0-spicy-r2v';
const raw=new Map(catalog.map(m=>[m.id,m]));
const media={image_urls:'image',image_url:'image',first_frame_image:'image',last_frame_image:'image',keyframe_urls:'image',start_end_frames:'image',video_url:'video',video_urls:'video',audio_url:'audio',audio_urls:'audio',target_audio_url:'audio'};
const standard=new Set(['model','prompt','aspect_ratio','resolution','duration','callback_url','file_url','link_url']);
const field=k=>({generate_audio:'generateAudio',negative_prompt:'negativePrompt',prompt_extend:'promptExtend',seed:'seed'})[k]||'pod_'+k;
function spec(m){
 const props=m.schema?.properties||{},required=m.schema?.required||[],roles=[],options=[],safetyFlags=[];
 const chat=m.kind==='text',wan=/^wan3\.0.*-r2v$/.test(m.id);
 for(const [k,v] of Object.entries(props)){
   if(standard.has(k))continue;
   if(!chat&&isChecker(k,v)){safetyFlags.push(k);continue}
   const kind=media[k],ui=v.ui||v['x-apipod-ui'],component=ui?.component;
   if(kind){
     const max=v.type==='string'?1:ui?.maxCount||v.maxItems||({'single-image':1,'double-image':2,'triple-image':3})[component]||10;
     const id=({image_urls:'referenceImages',video_urls:'referenceVideos',audio_urls:'referenceAudios',first_frame_image:'firstFrame',last_frame_image:'lastFrame'})[k]||'pod_'+k;
     const sourceRequired=k==='video_urls'&&/^happywan(?:-prime)?-(edit|extend)$/.test(m.id);
     roles.push({kind,id,key:k,name:v.title||k,min:sourceRequired?1:required.includes(k)?v.minItems||1:0,max,maxBytes:ui?.maxSize});continue
   }
   const type=v.enum?.length?'select':['integer','number'].includes(v.type)?'number':v.type==='boolean'?'boolean':v.type==='array'?'json':'text';
   let value=v.default??'';
   if(type==='boolean')value=value===''?k==='prompt_extend':String(value)==='true';
   if(type==='json')value='';
   options.push({id:field(k),key:k,name:v.title||k,type,values:v.enum,default:value,min:v.minimum,max:v.maximum})
 }
 if(chat)options.push({id:'pod_max_tokens',name:'Maximum response tokens',type:'number',min:1,max:65536,default:1024});
 if(m.id==='kling-4.5-preview-draft'&&props.draft_task_id&&!props.duration){
   options.push({id:'pod_estimateDraftSeconds',name:'Source draft seconds (estimate only)',type:'number',default:'',min:1,estimateOnly:true})
 }
 const d=props.duration;
 let durations=d?.enum?.map(Number)||[];
 if(d?.maximum&&d.minimum!=null&&(!durations.length||durations.every(n=>n<1)))durations=Array.from({length:d.maximum-d.minimum+1},(_,i)=>d.minimum+i);
 if(d?.default===-1&&!durations.includes(-1))durations.push(-1);
 const ref=roles.length>0,urls=ref&&new Set(roles.map(r=>r.kind)).size===roles.length;
 const name=wan?'Reference to video':chat?'Text generation':ref?'Media to '+m.kind:'Text to '+m.kind;
 return {id:m.id,name:m.name.replace(' (18+)',''),docs:m.url,output:m.kind,nativeTags:wan,
   promptMax:chat?100000:props.prompt?advertisedPromptMax(m)??20000:0,promptRequired:chat||required.includes('prompt'),
   modes:[{id:wan?'reference_to_video':m.id,name,urls,roles,documents:!!props.file_url,links:!!props.link_url}],
   ratios:props.aspect_ratio?.enum||[],resolutions:props.resolution?.enum||[],durations,options,safetyFlags}
}
const ordered=rows=>rows.map(spec).sort((a,b)=>(b.id===main)-(a.id===main)||['video','image','text'].indexOf(a.output)-['video','image','text'].indexOf(b.output));
const models=ordered(catalog);
const specs=new Map(models.map(m=>[m.id,m]));
function installMedia(rows){
 const next=new Map(raw);
 for(const row of rows){
   if(next.has(row.id)&&next.get(row.id).kind!==row.kind)throw Error('APIPod model type changed.');
   next.set(row.id,row)
 }
 // Compile before mutating either map so a malformed schema cannot partially install.
 const compiled=ordered([...next.values()]);
 for(const row of rows)raw.set(row.id,row);
 for(const m of compiled)specs.set(m.id,m);
 models.splice(0,models.length,...compiled)
}
function lookup(id){if(!raw.has(id))throw Error('Unknown APIPod model.');return raw.get(id)}
function link(url){
 const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error('Use a public HTTPS reference.');return url
}
function build(input,preview=false){
 const m=lookup(input.model),s=specs.get(m.id),mode=s.modes[0];
 if(!preview&&m.kind!=='text')input=bindReferences('apipod',s,input);
 // Media pricing only uses settings and reference metadata. Intermediate
 // editor tags can be longer than the labels sent with a real job.
 const o=input.options||{},prompt=preview&&m.kind!=='text'?'':String(input.prompt||''),refs=input.refs||[];
 if(!preview&&s.promptRequired&&!prompt.trim())throw Error('Enter a prompt.');
 if(m.kind==='text'){
   if(prompt.length>s.promptMax)throw Error('The prompt is too long for this model.');
   const max=Number(o.pod_max_tokens||1024);
   if(!Number.isInteger(max)||max<1||max>65536)throw Error('Choose a token limit from 1 to 65,536.');
   return {model:m.id,messages:[{role:'user',content:prompt}],max_tokens:max}
 }
 const p=m.schema.properties,b={model:m.id};
 for(const flag of s.safetyFlags)b[flag]=input.lowModeration!==true;
 if(prompt)b.prompt=prompt;
 for(const [key,val,allowed] of [['aspect_ratio',input.ratio,s.ratios],['resolution',input.resolution,s.resolutions],['duration',input.duration,s.durations]]){
   if(!allowed.length)continue;
   const value=val??allowed.find(x=>String(x)===String(p[key].default))??allowed[0];
   const canonical=allowed.find(x=>String(x).toLowerCase()===String(value).toLowerCase());
   if(canonical===undefined)throw Error('Unsupported '+key+'.');b[key]=canonical
 }
 for(const item of s.options){
   if(item.estimateOnly)continue;
   let value=o[item.id]??item.default;
   if(value===''||value==null)continue;
   const v=p[item.key];
   if(item.type==='json'){
     try{value=JSON.parse(value);if(!Array.isArray(value))throw Error()}catch{throw Error('Enter a JSON array for '+item.name+'.')}
   }
   if(item.type==='select'&&!item.values.some(x=>String(x)===String(value)))throw Error('Choose a valid '+item.name+'.');
   if(v.type==='integer'||v.type==='number'){
     value=Number(value);if(!Number.isFinite(value)||(v.type==='integer'&&!Number.isSafeInteger(value))||value<v.minimum||value>v.maximum)throw Error('Check '+item.name+'.')
   }
   if(v.type==='boolean'&&typeof value!=='boolean')throw Error('Invalid switch setting.');
   b[item.key]=value
 }
 if(/^minimax-h3-lite/.test(m.id)&&b.duration>15&&/^(1080P|2K)$/i.test(b.resolution))throw Error('Use 15 seconds or less at 1080p or 2K for MiniMax H3 Lite.');
 if(preview)return b;
 for(const r of refs)if(!mode.roles.some(t=>t.id===r.role&&t.kind===r.kind))throw Error('Incompatible reference. Check the model and files.');
 for(const t of mode.roles){
   const files=refs.filter(r=>r.role===t.id);
   if(files.length<t.min||files.length>t.max)throw Error('Check '+t.name+' ('+t.min+'–'+t.max+').');
   if(files.length)b[t.key]=p[t.key].type==='array'?files.map(r=>link(r.url)):link(files[0].url)
 }
 if(input.pageUrl&&input.documentUrl)throw Error('Choose one document or web page.');
 if(input.pageUrl&&p.link_url)b.link_url=link(input.pageUrl);
 if(input.documentUrl&&p.file_url)b.file_url=link(input.documentUrl);
 if(m.id.startsWith('happywan')){
   for(const kind of ['video','audio']){
     const clips=refs.filter(r=>r.kind===kind);
     if(clips.some(r=>!Number.isFinite(r.seconds)||r.seconds<2)||clips.reduce((n,r)=>n+r.seconds,0)>45.001)throw Error('Use 2–45 seconds per '+kind+' reference and up to 45 seconds total.')
   }
   if(m.id.endsWith('-i2v')&&!b.first_frame_image&&!b.last_frame_image)throw Error('Add a first or last frame.');
   if(m.id.endsWith('-r2v')&&!refs.length)throw Error('Add a reference for HappyWan.');
   if((b.first_frame_image||b.last_frame_image)&&(b.image_urls||b.video_urls||b.audio_urls))throw Error('Use either explicit frames or reference media for HappyWan.');
   if(['edit','extend'].includes(b.reference_task_type)&&(!b.video_urls||b.aspect_ratio!=='adaptive'||(b.reference_task_type==='edit'&&b.duration!==-1)))throw Error('Choose a source video and adaptive ratio. For editing, select Smart duration.')
 }
 if(s.nativeTags){
   if(!refs.length&&!b.link_url&&!b.file_url)throw Error('Add a reference for Wan Reference to Video.');
   for(const kind of ['video','audio']){
     const seconds=refs.filter(r=>r.kind===kind).reduce((n,r)=>n+Number(r.seconds),0);
     if(!Number.isFinite(seconds)||seconds>15.001)throw Error('Use up to 15 seconds of reference '+kind+'.')
   }
 }
 return b
}
module.exports={id:'apipod',name:'APIPod',docs:'https://www.apipod.ai/docs/introduction',keyHelp:'https://www.apipod.ai/docs/introduction',keyPlaceholder:'APIPod key · sk-…',
 models,build,installMedia,mediaRow:id=>raw.get(id),validateKey:transport.validateKey,redact:transport.redact,balance:transport.balance,upload:transport.upload,
 validateTask:(id,task)=>transport.validateTask(lookup(id),task),generate:(id,body,key)=>transport.generate(lookup(id),body,key),
 poll:(id,task,key)=>transport.poll(lookup(id),task,key),
 quote:(input,key)=>require('./apipod-prices.cjs').quote(input,lookup(input.model),build(input,true),key)};

