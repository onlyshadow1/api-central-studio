'use strict';
const {referenceSlots,resolvePrompt}=require('./public/reference-labels.js');

// Server routes prepare every media request, even for a newly registered
// adapter. Direct calls to an adapter's build() still work. A private marker
// prevents a second translation of native tags and can't be set via JSON.
const prepared=Symbol('prepared media request');
function buildRequest(provider,spec,input){
  if(!spec?.modes?.length)return provider.build(input);
  const bound=bindReferences(provider.id,spec,input);
  Object.defineProperty(bound,prepared,{value:true});
  return provider.build(bound);
}

function bindReferences(provider,spec,input){
  if(input[prepared])return input;
  const {binding,prompt,max}=resolvePrompt(provider,spec,input);
  const {mode,lists,translate}=binding;
  const refs=input.refs??[],options={...input.options};
  const fields=mode.options??spec.options??[];
  if(binding.mentioned&&max===0)
    throw Error('This mode does not accept prompt references. Choose a mode that sends the prompt.');
  if(prompt!=null&&typeof prompt!=='string')throw Error('Enter a text prompt.');
  if(max>0&&prompt?.length>max)throw Error('Shorten the prompt. After formatting references it contains '+prompt.length+' characters, over the '+max+' character limit.');
  if(max===0&&prompt?.trim()&&!spec.tool)throw Error('This mode does not accept a prompt.');
  const taggedPrompt=binding.mentioned;
  for(const {id,modes} of fields){
    if(modes&&!modes.includes(mode.id))continue;
    if(['sogniStyle','negativePrompt','sogniNegative'].includes(id)&&typeof options[id]==='string')
      options[id]=translate(options[id]);
  }
  if(provider==='apipod'){
    if(spec.id==='seedance-2.5-draft'&&options.pod_draft_task_id&&(refs.length||binding.mentioned))
      throw Error('Clear the draft task ID to use new references.');
    if(spec.id==='gpt-image-2.6-flare'&&options.pod_output_format==='svg'&&refs.length)
      throw Error('Choose a raster output format to use references on this route.');
    if(spec.id.startsWith('kling-3.0-')&&options.pod_multi_shot&&(taggedPrompt||lists.image.length>1))
      throw Error('Multi-shot uses separate shot prompts and only the first frame. Turn it off to use these references.');
  }
  return {...input,prompt:max===0?'':prompt,...(input.options?{options}:{})};
}
module.exports={bindReferences,referenceSlots,buildRequest};
