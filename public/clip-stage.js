'use strict';
// Only the opaque ticket is remembered on this device. A shared URL lives in
// memory for the import, never in a shortcut bookmark, query string or log.
(()=>{
 function create({post,getLink,storage,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
   const key='studio-last-share-ticket-v1';
   let dismissed='';
   const fail=code=>Object.assign(Error('Video staging'),{code});
   async function request(body,signal){
     const {job}=await (await post(body,signal)).json();
     if(!job)return null;
     const file=job.source==='file'&&job.state==='ready'&&job.url===''&&/^[a-f0-9]{64}$/.test(job.id);
     if((!file&&(!job.url||getLink(job.url)!==job.url))||!/^[-a-f0-9]{36}$/.test(job.ticket)||
        !['pending','ready','failed','linked'].includes(job.state))throw fail('offline');
     return job
   }
   function begin(url){
     // Launch before library startup finishes so that another app can pick it up.
     // Observe a rejection even when the user leaves this page immediately.
     return request({action:'stage',url},AbortSignal.timeout(15000))
       .then(job=>({job}),error=>({error}))
   }
   function seen(ticket){
     if(!ticket)return;
     dismissed=ticket;
     try{storage().setItem(key,ticket)}catch{}
   }
   async function recent(explicit=false){
     const job=await request({action:'staged'},AbortSignal.timeout(8000));
     if(explicit)return job;
     if(!job||job.ticket===dismissed)return null;
     try{if(storage().getItem(key)===job.ticket)return null}catch{}
     return job
   }
   async function ready(start,signal,onJob){
     const first=await start;
     if(first.error)throw first.error;
     let job=first.job,ms=450;
     if(!job)throw fail('expired');
     onJob(job);
     const {ticket,url}=job;
     while(job.state==='pending'){
       await delay(ms);signal.throwIfAborted();
       job=await request({action:'staged',ticket},signal);
       if(!job||job.ticket!==ticket||job.url!==url)throw fail('expired');
       ms=Math.min(ms+350,2400)
     }
     if(job.state==='linked')throw fail('restricted');
     if(job.state==='failed')throw fail(job.error||'unavailable');
     if(!/^[a-f0-9]{64}$/.test(job.id))throw fail('expired');
     return job
   }
   return {begin,recent,ready,seen}
 }
 if(typeof module!=='undefined'&&module.exports)module.exports={create};
 if(typeof window!=='undefined')window.ClipStage={create}
})();
