'use strict';
const {promptLimit,referenceSlots}=require('./public/reference-labels.js');
const {forMode,quoteInput}=require('./public/catalog.js');
const {buildRequest}=require('./reference-bindings.cjs');
const assert=require('node:assert/strict');
const order=require('./public/reference-order.js');
function verify(catalog){
 let totals={models:0,modes:0,prompts:0,references:0,noPrompt:0};
 for(const p of catalog)for(const base of p.models){
   totals.models++;
   for(const mode of base.modes){
     totals.modes++;
     const name=p.name+' '+base.id+' '+mode.id;
     const active=forMode(base,mode.id),max=promptLimit(base,mode);
     assert.equal(promptLimit(active),max,name);
     assert.ok(Number.isSafeInteger(max)&&max>=0&&max<=1000000,name);
     const role=mode.roles.find(r=>r.max>0&&['image','video','audio'].includes(r.kind));
     const refs=role?[{kind:role.kind,role:role.id}]:[];
     const data={model:base.id,mode:mode.id,refs:refs,options:{}};
     const adapter={id:p.id,build:input=>input.prompt};
     if(!max){
       totals.noPrompt++;
       assert.equal(buildRequest(adapter,base,{...data,prompt:''}),'',name);
       continue
     }
     totals.prompts++;
     let prefix='',expected='';
     if(role){
       totals.references++;
       const label=referenceSlots(p.id,base,data).labels[0];
       prefix=order.label(role.kind,1,true)+'  '+order.label(role.kind,1,false)+'\n';
       expected=label+'  '+label+'\n';
     }
     const padding='x'.repeat(max-expected.length);
     data.prompt=prefix+padding;
     const bound=buildRequest(adapter,base,data);
     assert.equal(bound,expected+padding,name);
     assert.equal(bound.length,max,name);
     assert.throws(()=>buildRequest(adapter,base,{...data,prompt:data.prompt+'x'}),/character limit/,name);
     assert.equal(quoteInput({...data,prompt:data.prompt+'x'}).prompt,'',name)
   }
 }
 return totals;
}
const test=require('node:test');
test('every bundled image and video mode accepts its final character limit and rejects overflow',()=>{
  const {publicCatalog}=require('./catalog-sync.cjs');
  const providers=[require('./apipod.cjs'),require('./gengen.cjs'),require('./wanapi.cjs'),
    require('./sogni.cjs'),require('./openai.cjs').createOpenAI({})];
  const totals=verify(publicCatalog(providers));
  assert.ok(totals.prompts&&totals.noPrompt&&totals.references);
});
test('each built-in adapter sends exactly the text measured by its counter at the character limit',()=>{
  const cases=[
    [require('./apipod.cjs'),'seedream-5.5-spicy-edit','seedream-5.5-spicy-edit',b=>b.prompt],
    [require('./gengen.cjs'),'kling-3.0-turbo','image_to_video',b=>b.body.prompt],
    [require('./wanapi.cjs'),'w3.0-video-pro','reference_to_video',b=>b.prompt],
    [require('./sogni.cjs'),'seedream-5-5-uncensored','create',b=>b.positivePrompt],
    [require('./openai.cjs').createOpenAI({}),'gpt-image-2.6-sunburst','edit',b=>b.params.prompt]
  ];
  for(const [provider,id,selected,read] of cases){
    const spec=provider.models.find(m=>m.id===id),mode=spec.modes.find(m=>m.id===selected);
    const active=forMode(spec,selected);
    const ref={kind:'image',role:mode.roles[0].id,url:'https://example.org/test.png'};
    const settings=require('./public/model-preferences.js').resolve({mode:selected},active);
    const data={...settings,model:id,refs:[ref],prompt:'@image_1  and\n@Image1.'};
    const {resolvePrompt}=require('./public/reference-labels.js');
    const {prompt,max}=resolvePrompt(provider.id,active,data);
    data.prompt+='x'.repeat(max-prompt.length);
    const actual=read(buildRequest(provider,spec,data));
    assert.equal(actual.length,max,id);
    assert.equal(actual,resolvePrompt(provider.id,active,data).prompt,id);
    assert.equal(actual,read(provider.build(data)),id);
    assert.throws(()=>buildRequest(provider,spec,{...data,prompt:data.prompt+'!'}),/character limit/,id)
  }
});
test('new GenGen video modes inherit declared character limits and respect overrides',()=>{
  const {compile}=require('./gengen-sync.cjs');
  const mode={id:'base',label:'Base',mediaSlots:[],controls:[]};
  const spec=compile({currency:'USD',models:[{id:'future-video',name:'Future video',modality:'video'}]},
    {schemaVersion:1,endpoint:'/v1/contents/generations/tasks',models:[{id:'future-video',maxPromptLength:1000,
      modes:[mode,{...mode,id:'edit',promptMaxLength:2200},{...mode,id:'tool',promptMaxLength:0}]}]}).at(-1);
  assert.deepEqual(spec.modes.map(m=>m.promptMax),[1000,2200,0]);
});
test('new WanAPI limits survive catalog installation',t=>{
  const sync=require('./wanapi-sync.cjs'),api=require('./wanapi.cjs');
  const before=api.models.slice();t.after(()=>sync.install(before));
  const schema={properties:{model:{const:'muse-other'},prompt:{type:'string',maxLength:1234},image_urls:{},aspect_ratio:{},
    duration:{},resolution:{enum:['720p']}}};
  const next=sync.parseSpec('muse-other',{info:{title:'Muse Other'},paths:{
    '/muse-video/v1/videos/generations':{post:{requestBody:{content:{'application/json':{schema}}}}},
    '/muse-video/v1/tasks/{id}':{get:{}}
  }});
  assert.equal(next.promptMax,1234);
  sync.install([next]);
  assert.equal(api.models.find(m=>m.id===next.id).promptMax,1234);
});
