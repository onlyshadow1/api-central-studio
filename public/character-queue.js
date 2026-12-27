'use strict';
const CharacterQueue=(()=>{
  let reviewing=false;
  // Provider failures sometimes echo a signed input URL. Keep those links
  // out of the progress dialog and the stored error on a history receipt.
  const message=text=>String(text||'').replace(/https?:\/\/[^\s<>"']+/gi,'[private link]')
    .replace(/\bBearer\s+[^\s,"']+/gi,'[private token]');

  // Freeze the actual inputs before quoting. The first open draft may change
  // independently, and its active controls are not the other drafts' inputs.
  function prepare(records){
    if(!Array.isArray(records)||records.length<2)throw Error('Review this draft in Playground.');
    // Clone the full set together so two references to one File remain one
    // object. Files with identical bytes, names or dates stay distinct.
    const rows=structuredClone(records).map(({name,values:data})=>{
      const {settings:s,refs}=data;
      if(!['apipod','gengen'].includes(s.provider)||s.outputs!==1)
        throw Error('For this provider or output count, review drafts individually in Playground.');
      if(!refs.length||refs.some(r=>r.empty||!(r.file instanceof Blob)||!r.file.size||
        r.file.size>200*1024**2||!['image','video'].includes(r.kind)||!(r.mime||r.file.type).startsWith(r.kind+'/')))
        throw Error('Check the local files in '+name+'. Batch inputs need an image or video up to 200 MB per reference.');
      const request={provider:s.provider,model:s.model,mode:s.mode,ratio:s.ratio,resolution:s.resolution,
        duration:s.duration,outputs:1,options:s.options,prompt:data.prompt,lowModeration:s.lowModeration===true,
        refs:refs.map(({role,kind,seconds})=>({role,kind,seconds}))};
      return {name,data,request}
    });
    const first=rows[0].request;
    if(rows.some(({request:r})=>r.provider!==first.provider||r.model!==first.model||r.mode!==first.mode))
      throw Error('Choose one provider, model and mode for the whole batch.');
    return rows
  }
  async function quote(row){
    const {request:r}=row;
    const validation=await post('validate',{...r,showReferences:true,
      refs:r.refs.map(ref=>({...ref,url:'https://example.org/local-file'}))},null,r.provider);
    if(!validation?.ok||validation.labels?.length!==r.refs.length)throw Error('Could not verify the reference order.');
    const q=await post('quote',MediaCatalog.quoteInput(r),null,r.provider);
    if(!q||!Number.isFinite(q.usd)||q.usd<=0||q.offline||q.unknown)
      throw Error('A current price is required. Review individual drafts in Playground.');
    const terms={usd:q.usd,hold:q.preDeduct===true,smart:q.smart===true,labels:validation.labels};
    if(row.terms&&JSON.stringify(row.terms)!==JSON.stringify(terms))
      throw Error('The estimate or reference order changed. Review the batch again.');
    row.terms=terms;
    row.quote=q
  }
  function reviewBody(rows,host,title){
    let cost=0,hold=0;
    const files=rows.flatMap(row=>row.data.refs.map(ref=>ref.file));
    const uploads=new Set(files).size;
    const items=rows.map(({name,terms:t,request:r,data},i)=>{
      if(t.hold)hold+=t.usd;else cost+=t.usd;
      const files=data.refs.map((ref,j)=>'<p>'+esc(t.labels[j])+' · '+esc(ref.name)+'</p>').join('');
      const settings=[r.ratio,r.resolution,r.duration===-1?'Auto duration':r.duration?r.duration+'s':''].filter(Boolean).join(' · ');
      return '<details><summary style="display:block;cursor:pointer;overflow-wrap:anywhere">'+(i+1)+'. '+esc(name)+
        ' · '+(t.hold?'Hold ':t.smart?'Up to ':'')+dollars(t.usd)+'</summary><p>'+esc(settings)+'</p>'+files+
        '<p class="batchPrompt" translate="no">'+esc(r.prompt)+'</p></details>'
    }).join('');
    const total=(cost?(rows.some(({terms:t})=>t.smart)?'Up to ':'Estimated ')+dollars(cost)+(host.id==='gengen'?' · '+num(cost*40)+' credits':''):'')+
      (hold?(cost?' + ':'')+'Temporary hold '+dollars(hold):'');
    return '<strong>'+esc(host.name)+' · '+esc(title)+'</strong><p>'+esc(rows[0].request.model)+'</p><p>Expand a draft to check its files and prompt.</p>'+
      '<div style="max-height:30vh;min-width:0;overflow:auto;display:grid;grid-template-columns:minmax(0,1fr);gap:10px">'+items+'</div><h2>'+total+'</h2>'+
      '<p>'+rows.length+' paid requests. '+uploads+(uploads===1?' file':' files')+' will upload to '+esc(host.name)+'. '+
      (uploads<files.length?'Shared references upload once per batch. ':'')+
      (host.id==='gengen'?'Anyone with their links can access them for 24 hours. ':'')+
      'Final charges may vary. Stopping skips unsent requests.</p>'+
      (rows.some(r=>r.request.lowModeration)?'<p>Low moderation requested. Provider rules still apply.</p>':'')+
      '<div class="actions" style="flex-wrap:wrap"><button class="secondary" id="queueCancel">Cancel</button>'+
      '<button class="primary" id="queuePay">Confirm &amp; generate '+rows.length+'</button></div>'
  }
  function waitForConsent(rows,host,title){
    modal('Review batch',reviewBody(rows,host,title));
    $('dialog').querySelectorAll?.('.batchPrompt').forEach((host,i)=>{
      ReferenceDisplay.batchPreview(host,rows[i].request.prompt,rows[i].data.refs)
    });
    return new Promise(resolve=>{
      const dialog=$('dialog'),button=$('queuePay');
      function finish(approved){
        button.disabled=true;
        button.onclick=null;
        dialog.removeEventListener('close',cancel);
        resolve(approved)
      }
      function cancel(){finish(false)}
      dialog.addEventListener('close',cancel);
      $('queueCancel').onclick=close;
      button.onclick=()=>{if(!button.disabled&&dialog.open)finish(true)}
    })
  }

  // Record a non-replayable entry before sending a billable request. A lost
  // response or page reload must never turn into an automatic retry.
  async function submit(row,host,title,check,accepted){
    const {request,data}=row;
    const snapshot=await mediaHistory.snapshot(data);
    const job={...snapshot,uid:crypto.randomUUID(),group:'history',name:title+' · '+row.name,
      settings:{...data.settings,prompt:data.prompt},time:Date.now(),state:'failed',id:'',url:'',
      error:'Submission status unknown. Check '+host.name+' history before retrying.'};
    if(host.id==='apipod')Object.assign(job,podJobQuote(row.quote,1));
    try{
      check();
      await mediaHistory.save(job,true);
      check()
    }catch(e){await mediaHistory.remove(job).catch(()=>{});throw e}
    historyItems.unshift(job);
    let result;
    try{
      result=await post('generate',{...request,estimate:row.terms.usd},null,host.id);
      if(!result||!['running','succeeded','failed'].includes(result.state)||(!result.id&&result.state!=='failed'))
        throw Error('No valid provider receipt was returned.')
    }catch(e){
      job.error+=' '+message(e.message);
      await mediaHistory.save(job).catch(()=>{});
      refresh('failed');
      throw Error(job.error)
    }
    Object.assign(job,{error:''},result);
    if(job.error)job.error=message(job.error);
    if(job.state!=='failed')accepted();
    if(host.id==='apipod'&&job.state!=='succeeded')delete job.costUsd;
    let saved=true;
    try{await mediaHistory.save(job,true)}catch{saved=false}
    if(job.state==='running')track(job);
    else{
      refresh(job.state==='succeeded'?'completed':'failed');
      if(job.state==='succeeded')archiveResult(job)
    }
    if(!saved)throw Error('A response arrived but History could not save it. Check '+host.name+' before retrying. Task '+(job.id||'ID unavailable')+'.');
    if(job.state==='failed')throw Error(job.error||'The provider reported a failed request.')
  }

  async function review(records,choice,onConfirm){
    if(reviewing)return 0;
    if(busy)throw Error('Wait for the active submission to finish.');
    reviewing=true;
    const dialog=$('dialog');
    let locked=false,stopped=false,sent=0,attempted=false,canStop=false,reason='',activeName='';
    const stop=e=>{
      e?.preventDefault();
      stopped=true;
      if($('queueStop'))$('queueStop').disabled=true;
      if($('queueProgress'))$('queueProgress').textContent='Stopping after the current request…'
    };
    const progress=message=>{
      window.labQueueStatus(message);
      if($('queueProgress'))$('queueProgress').textContent=message
    };
    function unlock(){
      if(canStop){
        dialog.removeEventListener('cancel',stop);
        $('close').disabled=false;
        canStop=false
      }
      if(locked){
        $('editor').inert=false;
        $('generate').disabled=false;
        $('provider').disabled=false;
        if(attempted)busy=false;
        locked=false
      }
    }
    try{
      const rows=prepare(records),first=rows[0].request;
      const host=service(first),spec=host?.models.find(m=>m.id===first.model);
      if(!spec||spec.unavailable||(!onConfirm&&provider.id!==first.provider)||
         (choice?.provider&&choice.provider.id!==host.id)||(choice?.spec&&choice.spec.id!==spec.id)||
         (choice?.mode&&choice.mode.id!==first.mode))throw Error('Check the provider and model in Playground before generating.');
      const initial=provider.id;
      let version=accountRevision;
      const check=()=>{
        if(stopped||!dialog.open||!$('queueStop'))throw Error('The batch was stopped.');
        if(provider.id!==host.id||accountRevision!==version)throw Error('The connected account changed. Review the batch again.')
      };
      const length=rows.length;
      progress('Checking '+length+' drafts…');
      const info=await post('info',{provider:host.id},null,host.id);
      if(!info.connected)throw Error('Connect '+host.name+' in Playground, then review the batch again.');
      for(const [i,row] of rows.entries()){
        progress('Checking draft '+(i+1)+' of '+length+'…');
        try{await quote(row)}catch(e){throw Error(row.name+' · '+message(e.message))}
      }
      if(busy||provider.id!==initial||accountRevision!==version||dialog.open)
        throw Error('The active session changed. Review the batch again.');
      if(!await waitForConsent(rows,host,spec.name))return 0;
      if(busy||!dialog.open)return 0;
      locked=true;
      $('provider').disabled=true;
      $('editor').inert=true;
      $('generate').disabled=true;
      if(onConfirm){
        // Draft selection itself needs an idle studio. Keep the Lab and the
        // editor locked, and await dialog cleanup before restoring a draft.
        if(provider.id!==initial||accountRevision!==version){close();throw Error('The active session changed. Review the batch again.')}
        await new Promise(resolve=>{dialog.addEventListener('close',resolve,{once:true});close()});
        progress('Saving '+length+' local drafts…');
        if(await onConfirm()===false)return 0;
        if(busy||provider.id!==host.id||(initial===host.id&&accountRevision!==version))
          throw Error('Check the provider in Playground before generating.');
        version=accountRevision
      }
      attempted=busy=true;
      modal('Sending batch','<p id="queueProgress" role="status"></p><p>Keep this tab open. Stopping cannot cancel a request already sent.</p>'+
        '<div class="actions"><button class="secondary" id="queueStop">Stop batch</button></div>');
      $('queueStop').onclick=stop;
      $('close').disabled=true;canStop=true;
      dialog.addEventListener('cancel',stop);
      // Provider links live only in this approved run. Never add them to a
      // draft or snapshot, even when several requests use the same attachment.
      const uploaded=new WeakMap();
      for(const [index,row] of rows.entries()){
        activeName=row.name;
        check();
        const step=(index+1)+' of '+length+' · '+row.name;
        progress('Rechecking '+step);
        await quote(row);
        for(const [i,ref] of row.data.refs.entries()){
          check();
          if(!uploaded.has(ref.file)){
            progress('Uploading files for '+step);
            const upload=await post('upload?name='+encodeURIComponent(ref.name),ref.file,ref.mime||ref.file.type,host.id);
            if(!/^https:\/\//i.test(upload?.url))throw Error('The provider did not return a usable upload link.');
            uploaded.set(ref.file,upload.url)
          }
          row.request.refs[i].url=uploaded.get(ref.file)
        }
        check();
        progress('Submitting '+step);
        await submit(row,host,spec.name,check,()=>{sent++})
      }
    }catch(e){
      if(!attempted)throw e;
      reason=activeName+' · '+(message(e.message)||'Check provider history before retrying.')
    }finally{
      unlock();
      reviewing=false;
      window.labQueueStatus('');
      if(attempted){
        const summary=sent+' of '+records.length+' requests accepted. Check History for results.';
        modal(sent===records.length&&!reason?'Batch submitted':'Batch stopped','<p>'+summary+'</p>'+
          (reason?'<p>'+esc(reason)+'</p>':'')+
          '<div class="actions"><button class="secondary" id="queueDone">Close</button><button class="primary" id="queueHistory">Open History</button></div>');
        $('queueDone').onclick=close;
        $('queueHistory').onclick=()=>{close();window.openCharacterHistory()}
      }
    }
    return sent
  }
  return {review}
})();
