'use strict';
(()=>{
  const remote=location.protocol==='https:';
  if(remote){
    document.documentElement.classList.add('pairedPhone');
    return
  }
  const glyph='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5.5" y="2.2" width="13" height="19.6" rx="3"/><path d="M10 18.8h4"/></svg>';
  const button=document.createElement('button');
  button.type='button';button.id='phoneControl';button.title='Private iPhone access';
  button.innerHTML=glyph+'<span>iPhone</span>';button.setAttribute('aria-label',button.title);
  button.setAttribute('aria-haspopup','dialog');
  document.querySelector('header').append(button);
  const box=document.createElement('dialog');
  box.id='phoneDialog';box.setAttribute('aria-labelledby','phoneHeading');
  box.innerHTML='<div class="bar"><h2 id="phoneHeading">Private iPhone access</h2><button aria-label="Close">'+icon('x')+'</button></div>'+
    '<div class="phoneBody"><strong id="phoneState" role="status"></strong><p>Install Tailscale on your iPhone and sign in with the same account as this PC. Keep Tailscale connected on both devices and leave the PC awake.</p>'+
    '<a href="https://tailscale.com/download/ios" target="_blank" rel="noopener noreferrer">Get Tailscale for iPhone ↗</a>'+
    '<div id="phoneQr" hidden><canvas aria-label="Pairing code" role="img"></canvas><p>Use the iPhone camera to scan this code within five minutes. Open the link in Safari. Keep the code private.</p></div>'+
    '<p id="pcUrl" translate="no" hidden></p><p id="phoneWarn" role="alert" hidden></p>'+
    '<div id="phoneDns" hidden><p>If Tailscale shows a welcome screen, finish adding your iPhone first. Then open DNS settings and enable HTTPS Certificates.</p><p>Certificate logs publish your Tailscale device name. Your Lab stays private.</p><a href="https://console.tailscale.com/admin/dns" target="_blank" rel="noopener noreferrer">Tailscale DNS settings ↗</a></div>'+
    '<div id="phoneSecret" hidden><label for="phoneCode">Reusable code</label>'+
    '<textarea id="phoneCode" rows="2" readonly translate="no" autocomplete="off" autocapitalize="none" spellcheck="false" dir="ltr"></textarea>'+
    '<p>Save this code privately now. It appears only once. Open the address above on your iPhone and paste the code there.</p>'+
    '<div class="actions"><span id="phoneCopyStatus" role="status"></span><button class="secondary" id="phoneCopy">Copy code</button></div></div>'+
    '<p class="phoneFine" id="phonePolicy"></p>'+
    '<div class="actions"><button class="secondary" id="phoneRemember" hidden></button><button class="primary" id="phoneGo">Check again</button></div>'+
    '<button id="phoneDisable" hidden>Turn off access</button></div>';
  document.body.append(box);
  const $p=id=>box.querySelector('#'+id), qr=$p('phoneQr'),canvas=qr.querySelector('canvas'),state=$p('phoneState'),dns=$p('phoneDns'),go=$p('phoneGo'),disable=$p('phoneDisable'),warn=$p('phoneWarn'),url=$p('pcUrl');
  const remember=$p('phoneRemember'),policy=$p('phonePolicy'),secret=$p('phoneSecret'),code=$p('phoneCode'),copyStatus=$p('phoneCopyStatus');
  const clearCode=()=>{code.value='';secret.hidden=true;copyStatus.textContent=''};
  const titles={unavailable:'Open Tailscale on this PC.','signed-out':'Sign in to Tailscale on this PC.','https-required':'Enable HTTPS for private access',off:'Ready to connect',on:'Private access is on'};
  const clear=()=>{canvas.width=0;qr.hidden=true;expire=0};
  function draw(rows){
    const size=rows.length,scale=Math.floor(730/(size+8));
    canvas.height=canvas.width=(size+8)*scale;
    const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='black';
    for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(rows[r][c]==='1')ctx.fillRect((4+c)*scale,(4+r)*scale,scale,scale);
    qr.hidden=false
  }
  let tick,expire=0,version=0,remembered=false;
  function show(info,action){
    if(info.qr){draw(info.qr);expire=info.expiresAt}
    if(!info.enabled||expire<=Date.now()||(!info.qr&&!info.pending))clear();
    state.textContent=info.state==='on'?(expire?'Waiting for your iPhone':info.paired?'iPhone paired':titles.on):titles[info.state];
    button.dataset.connected=info.enabled?'yes':'no';
    remembered=info.remembered===true;
    dns.hidden=info.state!=='https-required';disable.hidden=!info.enabled&&!remembered;
    disable.textContent=remembered?'Revoke code and turn off access':'Turn off access';
    remember.hidden=!info.enabled&&info.state!=='off';
    remember.textContent=remembered?'Replace reusable code':'Generate reusable code';
    policy.textContent=remembered?
      'Studio remembers up to six browsers and restarts private access automatically. Paired browsers can use saved accounts and spend credits.':
      'This browser can use the saved accounts and spend credits. Pairing another browser replaces the current one. Pair again after seven days or a Lab server restart.';
    url.hidden=!info.url;url.textContent=info.url||'';
    go.dataset.action=info.enabled?'pair':info.state==='off'?'enable':'status';
    go.textContent=info.enabled?'New QR code':info.state==='off'?'Turn on & show QR code':'Check again';
    if(action==='remember'&&info.enabled&&remembered&&/^[A-Za-z0-9_-]{43}$/.test(info.code)){
      code.value=info.code;secret.hidden=false;code.focus()
    }
    if(info.enabled&&expire)tick=setTimeout(()=>run('status'),3500)
  }
  async function run(action){
    clearTimeout(tick);
    const v=++version;
    go.disabled=disable.disabled=remember.disabled=true;warn.hidden=true;
    clearCode();
    try{
      const r=await fetch('/lab-phone',{method:'POST',cache:'no-store',redirect:'error',headers:{'X-Studio':'1','Content-Type':'application/json'},body:JSON.stringify({action})});
      const info=await r.json().catch(()=>{throw Error('Could not connect. Start Character Lab again.')});
      if(v!==version||!box.open)return;
      if(!r.ok)throw Error(info.error);
      show(info,action)
    }catch(error){
      if(v!==version||!box.open)return;
      if(!expire)state.textContent='Private iPhone access';
      // A damaged saved pairing can block status. Disable must remain reachable.
      disable.hidden=false;remember.hidden=true;
      warn.textContent=error.message;warn.hidden=false;
      if(/HTTPS|MagicDNS/.test(error.message))dns.hidden=false;
      go.dataset.action='status';go.textContent='Check again';
    }finally{if(v===version)go.disabled=disable.disabled=remember.disabled=false}
  }
  box.querySelector('.bar button').onclick=()=>box.close();
  box.addEventListener('close',()=>{version++;clearTimeout(tick);clear();clearCode();url.textContent=''});
  window.addEventListener('pagehide',()=>{if(box.open)box.close();clearCode()});
  $p('phoneCopy').onclick=async()=>{
    if(!box.open||!code.value)return;
    const v=version;
    try{
      await navigator.clipboard.writeText(code.value);
      if(v===version&&box.open)copyStatus.textContent='Copied'
    }catch{
      if(v!==version||!box.open)return;
      code.focus();code.select();copyStatus.textContent='Press Ctrl+C to copy.'
    }
  };
  remember.onclick=()=>{
    const message=remembered?
      'Replace the reusable code? The old code will stop working and all paired browsers will be signed out.':
      'Generate a reusable code? All paired browsers will be signed out. Private access will start with Studio. Anyone who can reach this address and has the code can spend credits.';
    if(confirm(message))run('remember')
  };
  go.onclick=()=>run(go.dataset.action);
  disable.onclick=()=>{
    if(confirm('Turn off private access? This revokes all codes and signs out every paired browser.'))run('disable')
  };
  button.onclick=()=>{url.hidden=dns.hidden=disable.hidden=remember.hidden=true;policy.textContent='';state.textContent='Checking Tailscale…';box.showModal();run('status')};
})();
