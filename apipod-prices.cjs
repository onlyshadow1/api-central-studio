'use strict';

// Match the live calculator at https://www.apipod.ai/pricing/calculator.
// Send only scalar pricing dimensions. Keep URLs, filenames, prompts and media local.
const estimateURL='https://api.apipod.ai/v1/pricing/estimate';
const rounded=value=>Number(value.toFixed(8));
function seconds(refs,kind){
 const clips=refs.filter(r=>r.kind===kind);
 if(clips.some(r=>!Number.isFinite(r.seconds)||r.seconds<=0))throw Error('Add the length of each '+kind+' reference to calculate the price.');
 const total=rounded(clips.reduce((sum,r)=>sum+r.seconds,0));
 if(!Number.isFinite(total)||(clips.length&&total<=0))throw Error('Check the reference length.');
 return total;
}
function mediaRequest(input,model,body={}){
 const refs=input.refs||[],id=model.id,pricing=model.pricing_config||model.pricing||{};
 const config=pricing.linear_dimensions||{},tiers=pricing.discrete_dimensions||{};
 const d={},v=refs.filter(r=>r.kind==='video').length,i=refs.filter(r=>r.kind==='image').length;
 // build(input,true) already applies this model's options, defaults and casing.
 // Do not carry stale size/quality settings from the previously selected model.
 for(const field of ['resolution','quality','generate_audio','n','max_images','reference_task_type']){
   const value=body[field];
   if(value!==undefined&&value!==null&&value!==''&&/^[\w.-]{1,40}$/.test(String(value)))d[field]=String(value);
 }
 if(config.request_count)d.request_count=String(body.n||1);
 if(i||config.image_count||pricing.addon_dimensions?.image_count)d.image_count=String(i);
 if(tiers.video_count&&v)d.video_count=String(v);
 if(pricing.addon_dimensions?.extra_reference_images)d.extra_reference_images=String(Math.max(0,i-5));
 if(body.fast_mode===true)d.fast_mode='true';
 const request={model_id:id,dimensions:d,has_video_material:v>0};
 // These are separate inputs to APIPod's pricing engine. Pre-adding the
 // reference or applying a floor here would cause a second charge in the quote.
 const source=seconds(refs,'video');
 if(source)request.reference_video_seconds=source;
 const audioDriven=/^(heygen-|minimax-.*lip-sync)/.test(id);
 if(audioDriven)request.source_audio_seconds=seconds(refs,'audio');
 const draft=id==='kling-4.5-preview-draft'&&body.duration==null;
 const output=draft?Number(input.options?.pod_estimateDraftSeconds):body.duration==null?undefined:Number(body.duration);
 if(draft&&!(output>0))throw Error('Enter the original draft duration in seconds for the estimate.');
 if(output!==undefined){
   if(!Number.isSafeInteger(output)||output< -1||(!output&&!source))throw Error('Choose a valid duration to calculate the price.');
   d.duration=String(output);
 }else if((config.duration||tiers.duration)&&!(audioDriven?request.source_audio_seconds:source)){
   throw Error('Choose a duration or add a timed reference for pricing.');
 }
 return {request,source,output};
}
function textQuote(input,model,body,outputs){
 const m=/\$([\d.]+) input \/ \$([\d.]+) output per 1M tokens/.exec(model.price);
 if(!m)throw Error('APIPod token rates unavailable. Check this model’s price before generating.');
 const tokens=Math.ceil(Buffer.byteLength(JSON.stringify(body.messages||input.prompt||''))/3);
 const limit=Number(body.max_completion_tokens??body.max_tokens??input.options?.max_tokens??1024);
 if(!Number.isSafeInteger(limit)||limit<1)throw Error('Select a positive output token limit.');
 const usd=rounded((tokens*Number(m[1])+limit*Number(m[2]))/1e6*outputs);
 return {usd,detail:'APIPod list rates of $'+m[1]+' input and $'+m[2]+' output per million tokens. Assumes roughly '+tokens+' input and '+limit+' output tokens per request × '+outputs+'. Actual token usage and context tiers may change the charge.'};
}

function videoTiming(request,output,trace){
 const source=request.reference_video_seconds, audio=request.source_audio_seconds;
 const billed=trace?.billed_seconds, out=trace?.output_seconds??(output>0?output:undefined);
 // The endpoint can return HTTP 200 even when it silently substituted defaults.
 if((trace?.assumed_min_reference_floor&&source) ||
    (source&&trace?.formula_kind==='split_linear_dimension'&&!(trace.reference_video_seconds>0)) ||
    (output>0&&trace?.output_seconds!=null&&trace.output_seconds!==output) ||
    (billed!=null&&(!Number.isFinite(billed)||billed<=0))){
   throw Error('APIPod returned different durations from the selected clips or output. Refresh the price before generating.');
 }
 const notes=[],parts=[];
 if(audio)parts.push(rounded(audio)+'s audio');
 else if(source){
   const counted=trace?.reference_video_seconds;
   const shown=Number(source.toFixed(2));
   parts.push((Math.ceil(shown)===Math.ceil(source)?shown:source)+'s in');
   if(trace?.formula_kind==='output_only')notes.push('This model prices output time only.');
   else if(counted>0&&counted!==source&&trace.formula_kind!=='source_video_duration'){
     notes.push('APIPod counts '+counted+'s of reference video for this estimate. The final charge can use fractional seconds.');
   }
 }
 if(out)parts.push((output===-1?'Auto ':'')+out+'s out');
 else if(output===-1)parts.push('Auto duration');
 const hold=trace?.smart_duration_precharge===true;
 const additive=['split_linear_dimension','seedance_accumulate_floor','kling40_r2v'].includes(trace?.formula_kind);
 const estimatedRoundUp=source&&trace?.reference_video_seconds>source&&additive;
 const timing=[parts.join(additive?' + ':' · '),billed?billed+'s '+(hold?'reserved':estimatedRoundUp?'quoted':'billable'):''].filter(Boolean).join(' · ');
 if(trace?.floor_seconds>0&&trace.floor_seconds===billed)notes.push('The model applies a '+billed+'s billing minimum for these settings.');
 if(output===-1&&!hold)notes.push('Automatic duration. Final usage may vary.');
 return {timing,notes};
}
function imageSummary(d,preDeduct){
 const parts=[];
 if(d.resolution||d.quality)parts.push(d.resolution||d.quality);
 if(d.n)parts.push(d.n+' image'+(d.n==='1'?'':'s')+' per request');
 if(d.max_images)parts.push('up to '+d.max_images+' layers');
 if(d.image_count>0)parts.push(d.image_count+' reference'+(d.image_count==='1'?'':'s'));
 if(preDeduct)parts.push('Settles on actual usage');
 return parts.join(' · ');
}
function referenceCharges(breakdown,notes){
 const charged=(items,multiplier)=>items?.filter(x=>['image_count','extra_reference_images'].includes(x.dimension)).forEach(x=>{
   const amount=rounded(x.subtotal*multiplier);
   if(!(Number.isFinite(amount)&&amount>0&&Number.isInteger(x.quantity)&&x.quantity>0))return;
   const label=x.dimension==='extra_reference_images'?' extra image reference':' image reference';
   notes.push('Includes $'+amount+' per request for '+x.quantity+label+(x.quantity===1?'':'s')+'.');
 });
 charged(breakdown?.linear_items,breakdown?.discrete_multiplier??1);
 charged(breakdown?.addon_items,1);
}
function secondRates(breakdown,value,notes){
 const billed=breakdown?.duration_trace?.billed_seconds;
 const items=breakdown?.linear_items;
 // Never present a blended rate as a unit price, e.g. when images cost extra.
 if(!billed||!items?.length||breakdown.base_price||breakdown.addon_items?.length||
    !items.every(x=>x.unit==='seconds'&&Number.isFinite(x.unit_price)&&x.unit_price>=0))return;
 const rate=x=>rounded(x.unit_price*(breakdown.discrete_multiplier??1));
 const first=rate(items[0]);
 if(items.every(x=>rate(x)===first)&&first>0&&rounded(first*billed)===rounded(value))return first;
 // Prime Pro and similar models have separate input and output rates.
 const source=items.find(x=>x.dimension==='input_video_duration'),out=items.find(x=>x.dimension==='duration');
 if(items.length!==2||!source||!out||!(source.quantity>0&&out.quantity>0))return;
 const amount=x=>rounded(x.quantity*rate(x));
 if(rounded(amount(source)+amount(out))!==rounded(value))return;
 const line=x=>x.quantity+'s × $'+rate(x)+'/s = $'+amount(x);
 notes.push('Input '+line(source)+'. Output '+line(out)+'.');
}
async function quote(input,model,body={},key){
 const outputs=input.outputs??1;
 if(!Number.isInteger(outputs)||outputs<1||outputs>4)throw Error('Select 1–4 outputs.');
 if(model.kind==='text'||model.output==='text'||model.kind==='llm')return textQuote(input,model,body,outputs);
 const {request,output}=mediaRequest(input,model,body);
 const headers={'Content-Type':'application/json'};
 if(key)headers.Authorization='Bearer '+key;
 const res=await fetch(estimateURL,{method:'POST',headers,body:JSON.stringify(request),redirect:'error',signal:AbortSignal.timeout(10000)});
 const packet=await res.json().catch(()=>null),data=packet?.data;
 if(!res.ok||packet?.code!==200||data?.currency!=='USD'||!Number.isFinite(data.price)||data.price<=0){
   throw Error('APIPod could not price these settings. Check the reference lengths and model settings, then refresh the price.');
 }
 const breakdown=data.breakdown,trace=breakdown?.duration_trace,d=request.dimensions;
 const preDeduct=data.is_pre_deduct===true||trace?.smart_duration_precharge===true||breakdown?.billing_mode==='pre_deduct_token';
 const image=(model.kind||model.output)==='image';
 const {timing,notes}=videoTiming(request,output,trace);
 let summary=image?imageSummary(d,preDeduct):timing;
 const perRequestUsd=rounded(data.price),usd=rounded(data.price*outputs);
 const rate=image?undefined:secondRates(breakdown,data.price,notes);
 referenceCharges(breakdown,notes);
 const terms=[image?'':d.resolution||d.quality,summary,rate?'$'+rate+'/s':'','$'+perRequestUsd+' per request × '+outputs];
 if(preDeduct)notes.push('APIPod reserves this amount and settles against actual usage. The final cost can differ.');
 if(model.id==='kling-4.5-preview-draft')notes.push('Based on the draft length you entered. APIPod uses the actual source draft length.');
 if(outputs>1)summary=[summary,outputs+' requests'].filter(Boolean).join(' · ');
 // The live estimator can omit the published 2K layer multiplier. Show both
 // figures if that happens instead of silently overriding a provider quote.
 if(model.id==='seedream-5.5-layer'&&d.resolution==='2K'){
   const pricing=model.pricing_config||model.pricing;
   const list=pricing?.linear_dimensions?.max_images*pricing?.discrete_dimensions?.quality?.[d.resolution]*Number(d.max_images);
   if(Number.isFinite(list)&&rounded(list)>perRequestUsd){
     const warning='2K list estimate $'+rounded(list*outputs).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6})+' differs from the live quote';
     summary=warning;
     notes.push(warning+'. Check APIPod before confirming.');
   }
 }
 const detail=[preDeduct?'APIPod temporary hold':'APIPod estimate',...terms].filter(Boolean).join(' · ')+'.'+
   (notes.length?' '+notes.join(' '):'');
 return {usd,perRequestUsd,preDeduct,summary,rate,detail,smart:false,offline:false};
}
module.exports={quote,mediaRequest};
