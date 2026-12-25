'use strict';
const pricingURL='https://wanapi.app/pricing';
// Snapshot for display only when the public pricing tables cannot be verified.
// Both variants share the same Pro rates. Other models have two checker columns.
const proRates={
 'w3.0-video-pro':{'1080p':.099,'2k':.11,'4k':.1265},
 'w3.0-video-prime-pro':{'1080p':.169,'2k':.182,'4k':.2015}
};
const snapshot={
 standard:{
   ...proRates,
   'wan3.0-video':{'480p':.0225,'720p':.045,'1080p':.09},
   'wan3.0-video-prime':{'480p':.0374,'720p':.077,'1080p':.154}
 },
 relaxed:{
   ...proRates,
   'wan3.0-video':{'480p':.0275,'720p':.055,'1080p':.11},
   'wan3.0-video-prime':{'480p':.0442,'720p':.091,'1080p':.182}
 }
};
function parseRates(html){
 const rates={standard:{},relaxed:{}};
 for(const [id,reference] of Object.entries(snapshot.standard)){
   const slug='wan-3-0'+id.split('video')[1];
   const pos=html.indexOf('class="wan-text-link" href="/models/'+slug+'"');
   const table=pos<0?null:html.slice(pos,pos+15000).match(/<table\b[^>]*>[\s\S]*?<\/table>/i)?.[0];
   const pro=id.endsWith('-pro');
   if(!table)throw Error('Missing rate table');
   const plain=s=>s.replace(/<[^>]*>/g,'').trim();
   const headers=plain(table.split('</thead>')[0]);
   if(pro?!headers.includes('Wan API'):!headers.includes('nsfw_checker=truensfw_checker=false'))throw Error('Unexpected rate columns');
   const standard=rates.standard[id]={},relaxed=rates.relaxed[id]={};
   for(const [,row] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
     const cells=[...row.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m=>plain(m[1]));
     const res=cells[0]?.toLowerCase();
     if(!Object.hasOwn(reference,res))continue;
     const money=v=>/^\$\d+(\.\d+)?$/.test(v)?Number(v.slice(1)):NaN;
     if(cells.length!==(pro?4:6))throw Error('Invalid rate');
     const verified=col=>{
       const rate=money(cells[col]),example=money(cells[col+1]);
       if(!(rate>0)||!(Math.abs(example-rate*5)<.00051))throw Error('Invalid rate');
       return rate
     };
     standard[res]=verified(2);
     relaxed[res]=pro?standard[res]:verified(4);
   }
   if(Object.keys(standard).length!==3)throw Error('Missing resolution');
 }
 return rates
}
let cache,pending;
async function rates(){
 if(cache?.until>Date.now())return cache;
 if(!pending)pending=(async()=>{
   try{
     const res=await fetch(pricingURL,{redirect:'error',signal:AbortSignal.timeout(8000)});
     if(!res.ok)throw Error('Pricing offline');
     cache={table:parseRates(await res.text()),until:Date.now()+300000,offline:false}
   }catch{cache={table:cache?.table||snapshot,offline:true,until:Date.now()+15000}}
   return cache
 })().finally(()=>{pending=null});
 return pending
}
function calculate(input,{table,offline}){
 const {model,resolution,duration,outputs=1,refs=[]}=input;
 const rate=(input.lowModeration===true?table.relaxed:table.standard)[model]?.[resolution],smart=duration===-1;
 if(!Number.isFinite(rate)||!Number.isInteger(outputs)||outputs<1||outputs>4||
    !smart&&(!Number.isInteger(duration)||duration<2||duration>30))throw Error('Check the model, resolution and duration.');
 const clips=refs.filter(r=>r.kind==='video').map(r=>r.seconds);
 if(clips.some(n=>!Number.isFinite(n)||n<1||n>15))throw Error('Enter each video length, from 1 to 15 seconds.');
 const seconds=clips.reduce((a,b)=>a+b,0);
 if(seconds>15||(!smart&&seconds+duration>30))throw Error('Use at most 15s of reference video and 30s combined.');
 const amount=n=>Number((n*rate*outputs).toFixed(6));
 const usd=amount(smart?30:seconds+duration),holdUsd=smart||seconds?amount(30):usd;
 const detail=(smart?'Up to 30s combined':duration+'s output'+(seconds?' + '+Number(seconds.toFixed(3))+'s video input':''))+
 ' × $'+rate+'/s × '+outputs+(outputs===1?' output.':' outputs.')+
 (smart||seconds?' WanAPI may temporarily reserve up to $'+holdUsd+' for this batch. It bills measured seconds and releases the rest.':'')+
 (offline?' Saved rates only. Live verification is required to generate.':'');
 return {usd,holdUsd,smart,rate,detail,offline}
}
module.exports={parseRates,calculate,snapshot,quote:async input=>calculate(input,await rates())};

