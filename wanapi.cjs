'use strict';
const legacy=require('./wanapi-models.cjs');
const {extras,buildMedia}=require('./wanapi-media.cjs');
const pricing=require('./wanapi-prices.cjs');
const {quoteMedia}=require('./wanapi-sync.cjs');
module.exports={
 id:'wanapi',name:'WanAPI',docs:'https://wanapi.app/docs/',keyPlaceholder:'WanAPI key',
 keyHelp:'https://wanapi.app/settings/apikeys',
 models:[...legacy.models,...extras],
 build(input){
   const m=extras.find(m=>m.id===input.model);
   return m?buildMedia(m,input):legacy.build(input)
 },
 ...require('./wanapi-transport.cjs'),
 quote(input){
   const m=extras.find(m=>m.id===input.model)||legacy.nativeAdditions.find(m=>m.id===input.model);
   if(!m?.wanFamily)legacy.checkFilter(m||legacy.models.find(m=>m.id===input.model),input);
   return m?quoteMedia(m,input):pricing.quote(input)
 }
};

