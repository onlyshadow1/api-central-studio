'use strict';
const {isTimeoutStatus,taskResult}=require('./task-timeout.cjs');
const {bindReferences}=require('./reference-bindings.cjs');
const {randomUUID,createHash}=require('node:crypto');
const receipts=new Map();
const {preFilter,isChecker}=require('./media-flags.cjs');
const keyHash=k=>createHash('sha256').update(k).digest('hex');
const endpoints=new Map([
 ['z-image-spicy','/z-images/generations'],['qwen-image-edit-spicy','/qwen-image-edits/generations'],
 ['qwen-image-3-0','/qwen-images/generations'],['byteplus-video-enhancement','/video/enhancements']
]);
function route(m){return endpoints.get(m.id)||(m.output==='image'?'/images/generations':'/contents/generations/tasks')}
function synchronous(m){return ['/images/generations','/qwen-images/generations'].includes(route(m))}
function check(condition,description){if(!condition)throw Error(description)}
function write(body,path,value){
 check(['controls','providerOptions'].includes(path[0])&&path.length>=2&&path.every(k=>/^[a-zA-Z][a-zA-Z0-9_]*$/.test(k)&&!['prototype','constructor'].includes(k)),'Invalid field mapping.');
 let parent=body;
 for(const k of path.slice(0,-1))parent=parent[k]??={};
 parent[path.at(-1)]=value
}
function build(spec,input){
 const mode=spec.modes.find(m=>m.id===input.mode);
 check(mode&&!spec.unavailable,'GenGen requires a supported generation mode.');
 input=bindReferences('gengen',spec,input);
 const {refs=[],options={}}=input,body={model:spec.id},assets={};
 check(Array.isArray(refs)&&refs.every(r=>mode.roles.some(s=>s.id===r.role&&s.kind===r.kind)),'Choose references for this mode.');
 check(!mode.requireReference||refs.length,'Add a reference for this mode.');
 for(const s of mode.roles){
   const urls=refs.filter(r=>r.role===s.id).map(r=>{
     let url;try{url=new URL(r.url)}catch{}
     check(url?.protocol==='https:'&&!url.username&&!url.password,'Use public HTTPS references.');return url.href
   });
   check(urls.length>=s.min&&urls.length<=s.max,'Check the number of files for '+s.name+'.');
   if(urls.length)assets[s.requestKey||s.id]=s.multiple?urls:urls[0]
 }
 if(refs.length)body.assets=assets;
 if(spec.output==='video'||spec.id==='qwen-image-3-0'||(spec.id.startsWith('gpt-image-')&&refs.length))body.mode=mode.id;
 const prompt=input.prompt??'';
 check(prompt||!spec.promptRequired,'Enter a prompt.');
 if(prompt)body.prompt=prompt;
 const set=(k,v)=>write(body,mode.paths?.[k]||['controls',k],v);
 for(const k of ['duration','resolution','ratio']){
   const values=mode[k+'s']||spec[k+'s'];
   if(!values.length)continue;
   const v=input[k]??values[0];
   check(values.includes(v),'Choose a valid '+k+'.');
   if(k==='duration'){
     const limits=mode.durationLimits?.[input.resolution];
     check(!limits||limits.includes(v),'Choose '+limits?.join(' or ')+' seconds for this resolution.')
   }
   if(spec.output==='image'){
     if(spec.id==='z-image-spicy'){
       const [w,h]=v.split('x').map(Number);set('width',w);set('height',h);set('promptExtend',false)
     }else set(k==='ratio'?'aspectRatio':'size',v)
   }else if(k==='ratio'&&spec.id.startsWith('kling-3.'))set('aspectRatio',v);else set(k,k==='resolution'&&!spec.id.startsWith('happyhorse-')?v.toLowerCase():v)
 }
 for(const o of mode.options||spec.options){
   let v=isChecker(o.id,o)?input.lowModeration!==true:options[o.id]??o.default;
   if(v===''||v==null){check(!o.required,'Enter '+o.name+'.');continue}
   if(o.type==='number'){v=Number(v);check(Number.isSafeInteger(v)&&!(v<o.min||v>o.max),'Check '+o.name+'.')}
   if(o.type==='select')check(o.values.includes(v),'Choose '+o.name+'.');
   if(o.type==='boolean')check(typeof v==='boolean','Check '+o.name+'.');
   if(o.type==='text')check(typeof v==='string','Check '+o.name+'.');
   set(o.id,o.id==='fps'?Number(v):v)
 }
 const flag=preFilter(spec.id);
 if(flag==='contentPreFilter')body.contentPreFilter=input.lowModeration!==true;
 if(flag==='controls.contentPreFilter')(body.controls??={}).contentPreFilter=input.lowModeration!==true;
 return {path:route(spec),body}
}
function status(m,id){
 check(typeof id==='string'&&/^[a-z0-9._-]+:[a-z0-9._:-]{1,490}$/i.test(id),'Invalid GenGen task ID.');
 return route(m)+'/'+encodeURIComponent(id)
}
function normalize(m,data,key){
 const url=data.outputs?.[m.output==='image'?'images':'videos']?.[0];
 const ok=typeof url==='string'&&/^https:\/\//i.test(url);
 const sync=synchronous(m),raw=String(data.status||'').toLowerCase();
 if(isTimeoutStatus(raw))return taskResult({id:data.id,state:raw,error:data.error?.message||data.failureReason});
 const id=sync?'image:'+randomUUID():data.id;
 const state=ok&&(sync||raw==='succeeded')?'succeeded':sync||!id||['succeeded','failed','expired','deleted','cancelled','canceled','error'].includes(raw)?'failed':'running';
 const result={id,state,url:ok?url:'',usage:data.usage,error:state==='failed'?(data.error?.message||data.failureReason||'GenGen did not return a usable result.'):'',expiresAt:data.outputs?.expiresAt};
 if(sync&&ok){
   if(receipts.size>=500)receipts.delete(receipts.keys().next().value);
   receipts.set(id,{model:m.id,owner:keyHash(key),result})
 }
 return result
}
function receipt(m,id,key){
 const r=receipts.get(id);
 check(r&&r.owner===keyHash(key)&&r.model===m.id,'The temporary image receipt expired. Use the original image link in History.');
 return r.result
}
module.exports={build,status,normalize,synchronous,receipt};

