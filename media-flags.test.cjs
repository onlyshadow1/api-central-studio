'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {publicCatalog}=require('./catalog-sync.cjs');
const gen=require('./gengen.cjs'),wan=require('./wanapi.cjs'),pod=require('./apipod.cjs');
const force={nsfw_checker:false,content_filter:false,contentPreFilter:false};
const {supportsLowModeration}=require('./public/catalog.js');
test('filter availability follows explicit model and mode declarations regardless of provider',()=>{
 const model={name:'Spicy',modes:[]};
 assert.equal(supportsLowModeration(model),false);
 assert.equal(supportsLowModeration(model,{safetyFlags:['checker']}),true);
 assert.equal(supportsLowModeration({...model,filterPaths:['controls.checker']}),true);
 assert.equal(supportsLowModeration({...model,lowModeration:true},{lowModeration:false}),false);
 assert.equal(supportsLowModeration({...model,lowModeration:true,unavailable:true}),false);
 const {isChecker}=require('./media-flags.cjs');
 for(const field of [{const:false},{const:true},{enum:[false]},{enum:[true]}])assert.equal(isChecker('nsfw_checker',{type:'boolean',...field}),false);
});
test('OpenAI edits request low only after explicit selection',()=>{
 const api=require('./openai.cjs').createOpenAI();
 const [m]=api.models;
 assert.ok(supportsLowModeration(m));
 for(const lowModeration of [true,false,undefined,'true']){
   const {params}=api.build({model:m.id,mode:'edit',prompt:'Sky',refs:[{role:'referenceImages',kind:'image',url:'https://example.org/i.jpg'}],lowModeration});
   assert.equal(params.moderation,lowModeration===true?'low':undefined);
 }
});
test('GenGen pre-filter follows explicit opt-in at the correct depth for each mode',()=>{
 const [catalog]=publicCatalog([gen]);
 let count=0;
 for(const m of catalog.models){
   const seedance=m.id.includes('seedance'),seedream=m.id.includes('seedream');
   if(!seedance&&!seedream){assert.ok(!m.filterPaths);continue}
   count++;
   assert.deepEqual(m.filterPaths,[seedance?'contentPreFilter':'controls.contentPreFilter']);
   for(const mode of m.modes){
     const roles=mode.roles.filter(r=>r.min);
     if(!roles.length&&mode.requireReference)roles.push(mode.roles[0]);
     const refs=roles.map(r=>({kind:r.kind,role:r.id,url:'https://example.org/input',seconds:5}));
     for(const lowModeration of [true,false,undefined]){
       const body=gen.build({model:m.id,mode:mode.id,prompt:'Sky',refs,options:force,lowModeration}).body;
       assert.equal(body.contentPreFilter,seedance?!lowModeration:undefined,m.id);
       assert.equal(body.controls?.contentPreFilter,seedream?!lowModeration:undefined,m.id)
     }
   }
 }
 assert.equal(count,10)
});
test('WanAPI sends a switch only for models with both supported choices',()=>{
 let count=0;
 for(const m of wan.models){
   for(const lowModeration of [true,undefined]){
   const body=wan.build({model:m.id,mode:'text_to_'+m.output,prompt:'Sky',options:force,lowModeration});
   const keys=JSON.stringify(body).match(/"(nsfw_checker|content_filter)":(true|false)/g)||[];
   if(!supportsLowModeration(m)){assert.deepEqual(keys,[]);continue}
   if(lowModeration)count++;
   assert.equal(keys.length,1);assert.ok(keys[0].endsWith(':'+!lowModeration));
   if(m.wanFamily==='seedance')assert.equal(body.providerOptions.bytedance.content_filter,!lowModeration)
   }
 }
 assert.equal(count,11)
});
test('APIPod sends no invented switches and honors an explicitly declared new boolean',()=>{
 const [catalog]=publicCatalog([pod]);
 assert.equal(catalog.models.length,205);
 for(const m of catalog.models)assert.deepEqual(m.safetyFlags,m.id==='wan3.0-prime-pro-spicy-r2v'?['enable_safety_checker']:[],m.id);
 const sample=structuredClone(pod.mediaRow('gpt-image-2'));
 sample.id='test-model-with-checker';
 sample.schema.properties.enable_safety_checker={type:'boolean',default:true};
 pod.installMedia([sample]);
 for(const preview of [true,false])for(const lowModeration of [true,undefined,false,'true']){
   const body=pod.build({model:sample.id,prompt:'Sky',options:{pod_enable_safety_checker:false},lowModeration},preview);
   assert.equal(body.enable_safety_checker,lowModeration!==true);
   assert.equal(body.nsfw_checker,undefined)
 }
});
