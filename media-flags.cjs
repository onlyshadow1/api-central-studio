'use strict';
// https://docs.gengen.farm/openapi/gengen-v1.yaml
// The normalized video and image APIs put this switch at different depths.
const seedance=new Set([
 'dreamina-seedance-2-5-260628','dreamina-seedance-2-5-flash-261115',
 'dreamina-seedance-2-0-260128','dreamina-seedance-2-0-fast-260128',
 'dreamina-seedance-2-0-mini-260615','seedance-1-5-pro-251215'
]);
const seedream=new Set([
 'seedream-5-0-260128','dola-seedream-5-0-pro-260628',
 'dola-seedream-5-0-flash-260915','dola-seedream-5-5-261028'
]);
function preFilter(id){
 if(seedance.has(id))return 'contentPreFilter';
 if(seedream.has(id))return 'controls.contentPreFilter'
}
// Match positive, boolean switches only. A level, policy name or an inverted
// disable flag cannot safely be interpreted as a boolean checker.
function isChecker(key,field){
 return field?.type==='boolean'&&field.const===undefined&&(!field.enum||field.enum.includes(false)&&field.enum.includes(true))&&
   /^(?:enable)?(?:nsfwchecker|nsfwfilter|safetychecker|contentfilter|contentprefilter|contentmoderation|moderation)$/.test(key.replaceAll('_','').toLowerCase())
}
module.exports={preFilter,isChecker};
