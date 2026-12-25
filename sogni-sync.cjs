'use strict';
// Sogni's unauthenticated discovery API. An absent worker is temporary, so
// keep catalog entries even when neither network is online for that model.
// https://docs.sogni.ai/api-reference/model-discovery/
const url='https://api.sogni.ai/v1/model-catalog?mediaType=image&include=parameters';
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(id)&&!(id in Object.prototype);
const isName=name=>typeof name==='string'&&name.trim()&&name.length<=240&&!/[<>\x00-\x1f]/.test(name);
const validNetwork=n=>n==='fast'||n==='relaxed';

// The installed SDK has explicit context limits for some model families, even
// when the public tier doesn't specify maxContextImages. Starting images and
// context images are distinct SDK parameters.
function references(id,tier){
 const start=tier.requiresStartingImage===true||tier.isUpscale===true;
 if(start)return {referenceKind:'startingImage',minRefs:1,maxRefs:1};
 const fallback=id.startsWith('gpt-image-')?16:id.startsWith('seedream-')?10:
   id.includes('kontext')||id.includes('krea2_identity_edit')?2:
   id.startsWith('qwen_image_edit_')||id==='flux2_dev_fp8'?3:
   tier.requiresContextImage?1:0;
 const max=tier.maxContextImages??fallback;
 if(!Number.isInteger(max)||max<0||max>100)throw Error('Invalid Sogni image limit.');
 if(max)return {referenceKind:'contextImages',minRefs:tier.requiresContextImage?1:0,maxRefs:max};
 if(id.startsWith('coreml-'))return {referenceKind:'startingImage',minRefs:0,maxRefs:1};
 return {referenceKind:'none',minRefs:0,maxRefs:0}
}
function compile(data){
 if(!Array.isArray(data?.models)||data.models.length!==data.count||!data.count||data.count>5000)
   throw Error('Incomplete Sogni image catalog.');
 const ids=new Set(),rows=[];
 for(const m of data.models){
   if(m.mediaType!=='image')continue;
   const {id,name,tierId,parameters:tier,availableNetworks=[],tags=[]}=m;
   if(!validId(id)||ids.has(id)||!isName(name)||!validId(tierId)||tier?.id!==tierId||
      (tier.type&&tier.type!=='image')||(tier.outputMedia&&tier.outputMedia!=='image')||
      !Array.isArray(availableNetworks)||!Array.isArray(tags))throw Error('Invalid Sogni image descriptor.');
   ids.add(id);
   const networks=[...new Set(availableNetworks.filter(validNetwork))];
   const network=networks.includes('fast')?'fast':networks[0]||
     (id.startsWith('coreml-')||name.includes('MLX')?'relaxed':'fast');
   rows.push({id,name,tierId,tier,network,availableNetworks:networks,
     tags:tags.filter(t=>typeof t==='string'&&/^[a-z0-9_-]{1,60}$/i.test(t)),...references(id,tier)})
 }
 if(!rows.length)throw Error('No Sogni image models found.');
 return rows
}
async function discover(){
 const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('Sogni catalog returned HTTP '+response.status);
 const chunks=[];let size=0;
 for await(const chunk of response.body){
   size+=chunk.length;
   if(size>12*1024*1024)throw Error('Unexpected Sogni catalog size.');
   chunks.push(chunk)
 }
 return compile(JSON.parse(Buffer.concat(chunks).toString('utf8')).data)
}
function install(rows){
 // Re-validate cached IDs, bounds and networks using the same rules as live data.
 const models=rows.map(m=>({...m,mediaType:'image',parameters:m.tier}));
 const clean=compile({models,count:models.length});
 return require('./sogni-models.cjs').installMedia(clean)
}
module.exports={discover,install,compile};
