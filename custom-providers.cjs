'use strict';
const path=require('node:path'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const transport=require('./compatible-http.cjs');
const predefined={
  openrouter:{name:'OpenRouter',baseUrl:'https://openrouter.ai/api/v1',docs:'https://openrouter.ai/',keyHelp:'https://openrouter.ai/settings/keys'},
  direct:{name:'OpenAI catalog',baseUrl:'https://api.openai.com/v1',docs:'https://developers.openai.com/api/docs/models/',keyHelp:'https://platform.openai.com/api-keys'}
};
const idPattern=/^custom-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function validateKey(key){
  if(typeof key!=='string'||key.length>8192||!/^[!-~]+$/.test(key))throw Error('Enter the key issued by this provider.');
}
function settings(input){
  const protocol=input.protocol;
  if(!['openrouter','compatible','direct'].includes(protocol))throw Error('Choose a provider format.');
  const known=predefined[protocol];
  const baseUrl=known?.baseUrl||transport.normalizeBase(input.baseUrl);
  const auth=known?'bearer':input.auth??'bearer';
  if(!['bearer','key','x-api-key','api-key'].includes(auth))throw Error('Choose a supported key header.');
  const name=String(input.name||'').trim()||known?.name||new URL(baseUrl).hostname;
  if(name.length>64||!/^[\p{L}\p{N}][\p{L}\p{N}._ +()&-]*$/u.test(name))throw Error('Use a short provider name with letters, digits or spaces.');
  const manual=protocol==='openrouter'?[]:require('./compatible-models.cjs').normalizeManual(input.manual??[]);
  const manualOnly=protocol==='compatible'&&input.manualOnly===true;
  if(manualOnly&&!manual.length)throw Error('Add at least one model ID when skipping discovery.');
  return {name,protocol,baseUrl,auth,manual,manualOnly};
}
function compatibleQuote(models,input){
  const model=models.find(m=>m.id===input.model);
  if(!model||model.unavailable)throw Error('Choose an available model.');
  const n=input.outputs??1;
  if(![1,2,3,4].includes(n))throw Error('Choose between one and four outputs.');
  const image=model.output==='image',duration=image?1:input.duration??model.durations[0];
  if(!(Number.isFinite(model.rate)&&model.rate>0)||(!image&&!model.durations.includes(duration)))
    return {unknown:true,usd:null,detail:'No fixed price is configured for these settings. Check this provider’s rates before submitting.'};
  const unit=image?'image':'second';
  const usd=model.rate*n*duration;
  if(!Number.isFinite(usd)||usd<0.000001)throw Error('Check the configured rate and duration.');
  return {usd:Number(usd.toFixed(10)),detail:'Estimated at $'+model.rate+' per '+unit+' for '+n+' output'+(n===1?'':'s')+'. Additional provider fees may apply.'};
}
function privateFields(id,config){
  return [id,config.protocol,config.baseUrl,config.auth];
}
function guard(data,key){
  if(key&&JSON.stringify(data).includes(key))throw Error('Remove private credentials from public provider and model details.');
}
function createRegistry({directory,providers,register,results,crypt,request=transport.request}){
  const dir=path.join(directory,'custom-providers-v1');
  function filename(id){return path.join(dir,id+'.json')}
  function save(record){
    fs.mkdirSync(dir,{recursive:true});
    const dest=filename(record.id),tmp=dest+'.'+randomUUID()+'.tmp';
    try{
      fs.writeFileSync(tmp,JSON.stringify(record),{flag:'wx',mode:0o600});
      fs.renameSync(tmp,dest);
    }finally{fs.rmSync(tmp,{force:true})}
  }
  function seal(id,config,key){
    return crypt(JSON.stringify([...privateFields(id,config),key]),true);
  }
  async function discover(config,key){
    const {baseUrl,auth,manual,manualOnly,protocol}=config;
    guard(config,key);
    let models;
    if(protocol==='openrouter')models=await require('./openrouter.cjs').discover(key,request);
    else {
      let catalog=[];
      if(!manualOnly){
        try{catalog=await request(baseUrl+'/models',{base:baseUrl,auth,key})}
        catch(e){
          if([404,405].includes(e.status))throw Error('No model list at this URL. Check the base path, or enter model IDs and turn on manual setup.');
          throw e
        }
      }
      const {compatibleModels,modelIDs}=require('./compatible-models.cjs');
      models=compatibleModels(catalog,manual);
      if(!models.length&&!manualOnly){
        const ids=modelIDs(catalog);
        guard(ids,key);
        if(ids.length)throw Object.assign(Error('Select a media model ID and its supported tasks. The catalog did not identify usable image or video endpoints.'),{ids});
      }
      // Direct GPT image endpoints document the optional moderation parameter.
      // Other hosts must explicitly advertise support, even for the same ID.
      if(protocol==='direct')for(const m of models){
        if(m.output==='image'&&m.id.startsWith('gpt-image-')&&m.options.some(o=>o.id==='quality'))m.lowModeration=true;
      }
    }
    if(!models?.length)throw Error('No compatible image or video models found. Check the API format or add model IDs manually.');
    guard(models,key);
    return models;
  }
  function adapter(record){
    const {id,config,models}=record;
    const {name,protocol,baseUrl,auth}=config,known=predefined[protocol];
    const {createMediaAdapter,parseForm,maxFormBytes}=require('./custom-media.cjs');
    const options={id,name,baseUrl,auth,models,results,request};
    const core=protocol==='openrouter'?require('./openrouter.cjs').createOpenRouter(options):{
      ...createMediaAdapter(options),quote:input=>compatibleQuote(models,input),
      balance:()=>({verified:!record.config.manualOnly,manual:record.config.manualOnly})
    };
    let updating=false;
    const p={...core,id,name,models,parseForm,maxFormBytes,validateKey,
      docs:known?.docs||baseUrl+'/models/',keyHelp:known?.keyHelp,custom:config,
      hasKey:()=>!!record.credential,
      readKey(){
        if(!record.credential)return '';
        const fields=JSON.parse(crypt(record.credential,false)),key=fields.pop();
        if(JSON.stringify(fields)!==JSON.stringify(privateFields(id,config)))throw Error('Reconnect this provider.');
        validateKey(key);return key
      },
      forget(){
        if(updating)throw Error('Wait for the provider update to finish.');
        save({...record,credential:null});record.credential=null
      },
      async update(input,key,replaceKey=false){
        if(updating)throw Error('A model refresh is already running.');
        if(!key)throw Error('Connect this provider before checking for models.');
        updating=true;
        try{
          validateKey(key);
          // Once registered, a saved key can never be redirected to a new service.
          const next=settings({...record.config,manual:input.manual??record.config.manual,manualOnly:input.manualOnly??record.config.manualOnly});
          const fresh=await discover(next,key);
          const ids=new Set(fresh.map(m=>m.id)),previous=new Map(models.map(m=>[m.id,m]));
          let added=0;
          for(const m of fresh){
            const old=previous.get(m.id);
            if(old&&old.output!==m.output)throw Error('This model ID already belongs to a different media type. Keep its original type to protect History.');
            if(!old){m.newUntil=Date.now()+7*86400000;added++}
            else if(old.newUntil>Date.now())m.newUntil=old.newUntil;
          }
          next.checkedAt=Date.now();
          // Keep prior model IDs resolvable for History, presets and Camera Room.
          for(const m of models)if(!ids.has(m.id))fresh.push({...m,unavailable:true});
          const credential=replaceKey?seal(id,next,key):record.credential;
          save({...record,config:next,models:fresh,credential});
          record.credential=credential;record.config=p.custom=next;
          models.splice(0,models.length,...fresh);
          return added;
        }finally{updating=false}
      }
    };
    return p;
  }
  function install(p){
    register(p);providers.push(p)
  }
  if(fs.existsSync(dir))for(const file of fs.readdirSync(dir)){
    const id=file.slice(0,-5);
    if(!idPattern.test(id)||file!==id+'.json')continue;
    try{
      const r=JSON.parse(fs.readFileSync(filename(id),'utf8'));
      if(r.version!==1||r.id!==id||!Array.isArray(r.models)||!r.models.length||!r.models.every(m=>m.id&&m.modes?.length))continue;
      install(adapter({...r,config:{...settings(r.config),checkedAt:Number(r.config.checkedAt)||0}}))
    }catch{/* A damaged profile must not block other providers or overwrite saved drafts. */}
  }
  return {async add(input){
    const key=String(input.key??'').trim();validateKey(key);
    try{
      const config=settings(input);
      const unique=()=>{if(providers.some(p=>p.name.toLowerCase()===config.name.toLowerCase()))
        throw Error('That provider name is already in use. Choose it in Providers or enter a different name.')};
      unique();
      const models=await discover(config,key);
      unique();
      config.checkedAt=Date.now();
      const id='custom-'+randomUUID();
      const record={version:1,id,config,models,credential:seal(id,config,key)};
      const p=adapter(record);
      save(record);install(p);
      return {id,key};
    }catch(e){
      if(e.ids)return {ids:e.ids,message:e.message};
      throw Error(String(e.message).replaceAll(key,'[private]'))
    }
  }};
}
module.exports={createRegistry,compatibleQuote};
