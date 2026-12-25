'use strict';
// Optional private pairing. No listeners or CLI calls on import.
// The PC's local POST /lab-phone endpoint is the only control plane.
// The actual app never listens on a LAN address or a Tailscale interface.
const http = require('node:http');
const path = require('node:path');
const {execFile, spawn} = require('node:child_process');
const {promisify} = require('node:util');
const {randomBytes, createHash, timingSafeEqual} = require('node:crypto');
const {setTimeout: wait} = require('node:timers/promises');
const lab = require('./lab-config.cjs');
const loopback = '127.0.0.1', proxyPort = 43918, httpsPort = 10000;
const backend = 'http://' + loopback + ':' + proxyPort;
// The only setup link is a constant, never a string supplied by the CLI.
const setupUrl = 'https://console.tailscale.com/admin/dns';
const exe = path.join(process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
const sessionSeconds = 7 * 24 * 3600, pairMillis = 300000;
const rememberedSeconds = 365 * 24 * 3600;
const cookieName = '__Host-APICentralStudio';
const fresh = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest();
const fingerprint = owner => digest(JSON.stringify([owner.host,owner.login,owner.id,owner.node])).toString('hex');
const savedMatch = (hash,value) => typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash) &&
  /^[\w-]{43}$/.test(value) && timingSafeEqual(Buffer.from(hash,'hex'),digest(value));
function setSessionCookie(res,value,seconds){
  res.setHeader('Set-Cookie',cookieName+'='+value+'; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age='+seconds);
}

async function cli(...args) {
  const {stdout} = await promisify(execFile)(exe, args, {windowsHide:true,timeout:5000,maxBuffer:8*1024**2});
  return JSON.parse(stdout);
}
function ownerOf(status) {
  const self = status?.Self, user = status?.User?.[self?.UserID];
  const login = String(user?.LoginName || '').trim().toLowerCase();
  const name = String(self?.DNSName || '').toLowerCase().replace(/\.$/, '');
  if (status?.BackendState !== 'Running' || !self?.UserID || self.Tags?.length ||
      !/^[^\s,<>@]+@[^\s,<>@]+$/.test(login) || !/^[\x21-\x7e]+$/.test(login) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net$/.test(name)) return null;
  const host = name + ':' + httpsPort;
  // Provisioning an HTTPS certificate publishes the DNS name in certificate
  // transparency logs. Do not invoke Serve to prompt or opt the user in.
  // On versions omitting CertDomains fall back to the same "https" node
  // capability used by Serve. Neither an arbitrary https URL nor a Funnel
  // permission is evidence that this machine can provision a certificate.
  const capability = Object.hasOwn(self.CapMap || {},'https') ||
    (Array.isArray(self.Capabilities) && self.Capabilities.includes('https'));
  const https = status.MagicDNSEnabled !== false && status.CurrentTailnet?.MagicDNSEnabled !== false &&
    (status.CertDomains == null ? capability : Array.isArray(status.CertDomains) &&
      status.CertDomains.some(domain => typeof domain === 'string' && domain.toLowerCase().replace(/\.$/, '') === name));
  return {login, host, origin:'https://' + host, id:self.UserID, node:self.ID, https};
}
function serveState(config, host) {
  // Do not touch another service. Even secure cookies are shared across
  // ports on the same DNS name, so require this host's web service to be ours.
  let active = false;
  for (const group of [config, ...Object.values(config?.Foreground || {})]) {
    if (!group) continue;
    const web = group.Web || {}, tcp = group.TCP || {};
    if (Object.values(group.AllowFunnel || {}).some(Boolean) ||
        Object.keys(web).some(key => key !== host) ||
        Object.keys(tcp).some(key => key !== String(httpsPort) && tcp[key]?.HTTPS) ||
        (tcp[httpsPort] && !tcp[httpsPort]?.HTTPS)) return 'conflict';
    if (web[host] || tcp[httpsPort]) {
      const handlers = web[host]?.Handlers;
      if (active || !tcp[httpsPort]?.HTTPS || handlers?.['/']?.Proxy !== backend ||
          Object.keys(handlers).length !== 1) return 'conflict';
      active = true;
    }
  }
  return active ? 'active' : 'free';
}
function send(res, code, data) {
  res.writeHead(code, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}
function reject(res, code, message) {
  if (res.headersSent) return res.destroy();
  return send(res, code, {error:message});
}

// This function runs in the paired browser. Its source contains no server
// variables or credentials. Keep the host-only Strict cookie on every route.
async function pairInBrowser(canPair) {
  const fragment=location.hash.slice(1),landing=location.search==='';
  history.replaceState(null,'','/');
  const valid=value=>/^[A-Za-z0-9_-]{43}$/.test(value);
  const shared=!canPair&&fragment.startsWith('share=')&&fragment.length<16384;
  const destination=shared?'/?shared#'+fragment:'/?studio'+(['history','import','iphone-shortcut'].includes(fragment)?'#'+fragment:'');
  const get=id=>document.getElementById(id);
  const status=get('status'),manual=get('manual'),input=get('pairCode'),button=get('pairSubmit');
  const lang=navigator.language.slice(0,2);
  const messages={
    en:['Pair this browser','Pairing code','Pair & open Studio','Paste your reusable code or scan a five-minute QR code from your PC.','Checking your connection…','Connecting…','Paste the complete code or pairing link.','Check your code. If you used a QR code, scan a new one.','The browser did not save the session. Allow cookies and try again.','Could not reach Studio. Check Tailscale and try again.'],
    pt:['Parear este navegador','Código de pareamento','Parear e abrir o Studio','Cole seu código reutilizável ou escaneie o QR code do PC, válido por cinco minutos.','Verificando a conexão…','Conectando…','Cole o código completo ou o link de pareamento.','Verifique o código. Se usou um QR code, escaneie um novo.','O navegador não salvou a sessão. Permita cookies e tente novamente.','Não foi possível acessar o Studio. Verifique o Tailscale e tente novamente.'],
    es:['Vincular este navegador','Código de vinculación','Vincular y abrir Studio','Pega tu código reutilizable o escanea el código QR del PC, válido durante cinco minutos.','Comprobando la conexión…','Conectando…','Pega el código completo o el enlace de vinculación.','Comprueba el código. Si usaste un código QR, escanea uno nuevo.','El navegador no guardó la sesión. Permite las cookies y vuelve a intentarlo.','No se pudo acceder a Studio. Comprueba Tailscale e inténtalo de nuevo.']
  };
  const [title,label,submit,help,checking,connecting,invalid,expired,cookies,offline]=messages[lang]||messages.en;
  get('pairTitle').textContent=title;get('pairHelp').textContent=help;get('pairLabel').textContent=label;
  button.textContent=submit;status.textContent=checking;
  let busy=false;
  function show(message=''){
    status.textContent=message;
    busy=false;button.disabled=input.disabled=false;manual.hidden=false;
  }
  async function resume(){
    const ready=await fetch('/share-ready',{credentials:'same-origin',cache:'no-store',redirect:'error'});
    if(!ready.ok)return false;
    location.replace(destination);
    return true;
  }
  async function pair(value,typed=false){
    if(busy)return;
    let code=value.trim();
    input.value='';
    if(code.startsWith(location.origin+'/pair#')){code=code.slice(code.indexOf('#')+1);typed=false}
    if(!valid(code))return show(invalid);
    busy=true;button.disabled=input.disabled=true;status.textContent=connecting;
    try{
      const r=await fetch('/pair',{method:'POST',headers:{'X-Studio':'1','Content-Type':'text/plain','X-Studio-Pair':typed?'manual':'qr'},
        body:code,credentials:'same-origin',cache:'no-store',redirect:'error'});
      // An old link can open in a browser that already holds a valid cookie.
      if(await resume())return;
      show(r.ok?cookies:r.status===403?expired:offline);
    }catch{show(offline)}
  }
  button.onclick=()=>pair(input.value,true);
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();button.click()}};
  if(canPair&&valid(fragment))return pair(fragment);
  // An external launch may omit a Strict cookie on its first request.
  // Re-check from this origin, at most once per navigation.
  if(landing){
    try{if(await resume())return}catch{return show(offline)}
  }
  show();
}

function pairPage(res, canPair) {
  const nonce = fresh();
  res.writeHead(canPair ? 200 : 401, {
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'"
  });
  res.end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>API Central Studio</title><style nonce="'+nonce+'">'+
    '*{box-sizing:border-box}body{color:#f5f3ff;background:#0c0b11;font:16px/1.5 system-ui;margin:0;padding:12vh 6vw 36px}main{max-width:400px;margin:auto}'+
    'header{color:#bda6ff;font-size:15px;font-weight:650}h1{font-size:27px;letter-spacing:-.8px;margin:12px 0}p{color:#bcb8cd}label{display:block;font-size:14px;font-weight:600;margin:24px 0 8px}'+
    'input,button{width:100%;font:inherit;padding:12px;border-radius:11px;border:1px solid #4c465f;background:#1a1723;color:inherit}input:focus{outline:2px solid #b79bff}button{margin-top:12px;font-weight:650;background:#c2adff;color:#191030;border:0}button:disabled{opacity:.6}#status{color:#dbceff}</style>'+
    '<main><header>API Central Studio</header><h1 id="pairTitle">Pair this browser</h1><div id="manual" hidden>'+
    '<p id="pairHelp"></p><label for="pairCode" id="pairLabel">Pairing code</label>'+
    '<input id="pairCode" type="password" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="go" maxlength="512">'+
    '<button id="pairSubmit" type="button">Pair &amp; open Studio</button></div><p id="status" role="status">Checking your connection…</p></main>'+
    '<script nonce="'+nonce+'">('+pairInBrowser.toString()+')('+(canPair?'true':'false')+');</script></html>');
}
async function readToken(req) {
  let value = '';
  for await (const chunk of req) {
    if (value.length + chunk.length > 43) return '';
    value += chunk.toString('utf8');
  }
  return value;
}
function verified(record, value, now) {
  return !!record && now < record.expiresAt && /^[\w-]{43}$/.test(value) &&
    timingSafeEqual(record.hash, digest(value));
}
function getCookie(value) {
  const matches = String(value || '').split(';').map(part => part.trim()).filter(part => part.startsWith(cookieName+'='));
  return matches.length === 1 ? matches[0].slice(cookieName.length+1) : '';
}

// Positive allowlists only. Never forward the management endpoint, account
// mutations, arbitrary pathnames, authorization, cookies or Tailscale headers.
const postPaths = new Set(['/info','/balance','/quote','/validate','/upload','/generate','/status',
  '/archive','/archive-check','/camera-run','/camera-status','/reference-ai','/lab-library','/share-video','/share-file','/phone-alerts','/phone-shortcut']);
const installAssets=new Set(['/studio.webmanifest','/studio-180.png','/studio-192.png','/studio-512.png','/studio-sw.js']);
const result = /^\/results\/[a-f0-9]{64}\.(?:mp4|mov|webm|jpg|png|webp)$/;
const asset = /^\/(?:[\w-][\w.-]*\.(?:js|css|html|jpg|ttf|txt|svg)|providers\.json)?$/;
function allowed(method, route) {
  if (method === 'POST') return postPaths.has(route);
  if (method === 'GET') return route==='/share-ready'||asset.test(route) || result.test(route);
  return method === 'HEAD' && result.test(route);
}
function pick(headers, names) {
  return Object.fromEntries(names.filter(k => typeof headers[k] === 'string').map(k => [k,headers[k]]));
}
function relay(req, res, request) {
  const headers = pick(req.headers, ['accept','range','if-range']);
  headers.host = loopback + ':' + lab.port;
  // The proxy alone sets this marker, including for analysis. The local
  // service refuses settings or credential changes from a paired phone.
  headers['x-studio-phone'] = '1';
  if (req.method === 'POST') {
    headers.origin = lab.origin;
    headers['x-studio'] = '1';
    Object.assign(headers, pick(req.headers, ['content-type','content-length','x-provider']));
  }
  const upstream = request({host:loopback,port:lab.port,method:req.method,path:req.url,headers}, incoming => {
    if (incoming.statusCode >= 300 && incoming.statusCode < 400) {
      incoming.resume();
      return reject(res, 502, 'Unexpected redirect from API Central Studio.');
    }
    res.writeHead(incoming.statusCode, pick(incoming.headers, ['content-type','content-length','content-range',
      'accept-ranges','content-security-policy','cross-origin-resource-policy','x-camera-available','x-clip-id','x-clip-source']));
    incoming.on('error', () => res.destroy());
    incoming.pipe(res);
  });
  upstream.on('error', () => reject(res, 502, 'API Central Studio is unavailable. Check History before retrying a generation.'));
  res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
  req.on('error', () => upstream.destroy());
  if (req.method === 'POST') req.pipe(upstream);
  else upstream.end();
}

function createPhoneService({
  run = cli, start = spawn, createServer = http.createServer, request = http.request,
  now = Date.now, pause = wait, store=null, alerts=null
} = {}) {
  let current, pending, session, queue = Promise.resolve(),retry,closed=false;
  // Persistence is opt-in and only the original PC and account may resume it.
  // All saved identifiers are digests. No credential is returned by status.
  let saved=null,readError=false;
  try{saved=store?.read()||null}catch{readError=true}
  function owns(owner){
    return !!saved && !!owner?.node && saved.owner===fingerprint(owner);
  }
  function remember(owner){
    if(!store||!owner.node)throw Error('Check the PC identity in Tailscale.');
    const code=fresh(),data={owner:fingerprint(owner),code:digest(code).toString('hex'),sessions:[]};
    try{store.write(data)}
    catch{throw Error('Could not save the reusable code. Check PC storage and try again.')}
    saved=data;readError=false;
    session=pending=null;
    alerts?.revoke();
    return code;
  }
  function audience(){
    if(!current?.ready)return null;
    const sessions=owns(current.owner)?saved.sessions.slice():
      session&&session.expiresAt>now()?[session.hash.toString('hex')]:[];
    return {origin:current.owner.origin,sessions};
  }
  function stop(instance = current) {
    if (!instance || current !== instance) return;
    current = pending = session = null;
    clearInterval(instance.timer);
    process.off('exit', instance.onExit);
    instance.server.close();
    instance.server.closeAllConnections?.();
    if (instance.child && !instance.child.killed && instance.child.exitCode == null) instance.child.kill();
  }
  function resultFor(state) {
    const enabled = state === 'on';
    return {state,enabled,paired:enabled && ((!!session && session.expiresAt > now()) || (owns(current.owner)&&saved.sessions.length>0)),
      ...(saved||readError?{remembered:true}:{}),
      ...(enabled ? {url:current.owner.origin + '/'} : {}),
      ...(enabled && pending && pending.expiresAt>now() ? {pending:true} : {})};
  }
  async function inspect(instance) {
    if (!instance.checking) {
      instance.checking = (async () => {
        try {
          const owner = ownerOf(await run('status','--json'));
          if (!owner?.https || owner.login !== instance.owner.login || owner.host !== instance.owner.host ||
              owner.id !== instance.owner.id || owner.node !== instance.owner.node ||
              serveState(await run('serve','status','--json'), owner.host) !== 'active') {
            stop(instance);
            return false;
          }
          instance.checkedAt = now();
          return instance === current;
        } catch {
          stop(instance);
          return false;
        }
      })().finally(() => {instance.checking = null});
    }
    return instance.checking;
  }
  async function handle(instance, req, res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    const h = req.headers, {host, origin, login} = instance.owner, write = req.method === 'POST';
    const deny = () => reject(res,403,'Private API Central Studio access only.');
    if (current !== instance || !instance.ready || req.socket.remoteAddress !== loopback ||
        h.host !== host || h['x-forwarded-host'] !== host || h['x-forwarded-proto'] !== 'https' ||
        h['tailscale-funnel-request'] !== undefined || h['tailscale-user-login']?.toLowerCase() !== login ||
        (h.origin !== undefined && h.origin !== origin) ||
        (write && (h.origin !== origin || h['x-studio'] !== '1')) ||
        !/^\/[a-zA-Z0-9/_.-]*(?:\?[^#\\\s]*)?$/.test(req.url)) return deny();
    if (now() - instance.checkedAt >= 15000 && !await inspect(instance)) return deny();
    if (instance !== current) return deny();
    if (req.url === '/pair' && req.method === 'GET') return pairPage(res,true);
    if (req.url === '/pair' && write) {
      const token = await readToken(req);
      // No awaits between verification, consumption and session rotation.
      if (current !== instance) return deny();
      const qr=verified(pending,token,now());
      const durable=owns(instance.owner);
      if(!qr&&!(durable&&h['x-studio-pair']==='manual'&&savedMatch(saved.code,token)))return deny();
      const secret = fresh();
      if(durable){
        const previous=getCookie(h.cookie);
        const sessions=saved.sessions.filter(hash=>!savedMatch(hash,previous));
        const data={...saved,sessions:[digest(secret).toString('hex'),...sessions].slice(0,6)};
        store.write(data);saved=data;
      }else session = {hash:digest(secret), expiresAt:now()+sessionSeconds*1000};
      if(qr)pending = null;
      setSessionCookie(res,secret,durable?rememberedSeconds:sessionSeconds);
      return send(res,200,{paired:true});
    }
    const route = req.url.split('?')[0];
    // iOS may fetch installation assets without a cookie. Still require this
    // PC's verified Tailscale identity and never serve application data here.
    if(req.method==='GET'&&installAssets.has(route))return relay(req,res,request);
    if (!allowed(req.method,route)) return reject(res,403,'Use API Central Studio on the PC for this action.');
    const cookie=getCookie(h.cookie);
    const remembered=owns(instance.owner)&&saved.sessions.some(hash=>savedMatch(hash,cookie));
    if (!remembered && !verified(session, cookie, now())) {
      if (req.method === 'GET' && route === '/') return pairPage(res,false);
      return reject(res,401,'Pair this phone again from API Central Studio on the PC.');
    }
    if(remembered&&route==='/')setSessionCookie(res,cookie,rememberedSeconds);
    if(route==='/share-ready')return send(res,200,{paired:true});
    if(route==='/phone-alerts'||route==='/phone-shortcut'){
      if((route==='/phone-alerts'&&!alerts)||req.url!==route)return deny();
      try{
        const chunks=[];let length=0;
        for await(const chunk of req){
          length+=chunk.length;
          if(length>8192)return reject(res,413,'Request too large.');
          chunks.push(chunk);
        }
        const id=digest(cookie).toString('hex');
        if(current!==instance||!audience()?.sessions.includes(id))return deny();
        const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(route==='/phone-shortcut'){
          // Bind the shortcut to this owner's pairing. A browser can register
          // its own marker, never a marker taken from an incoming link.
          if(!remembered||!owns(instance.owner))return deny();
          const valid=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
          if(!valid(data.local)||(data.match!==undefined&&!valid(data.match)))return deny();
          const hash=marker=>digest('studio-share-v1:'+marker).toString('hex');
          const known=saved.shortcuts||[],local=hash(data.local);
          const recognized=!!data.match&&known.includes(hash(data.match));
          if(!known.includes(local)){
            const next={...saved,shortcuts:[local,...known].slice(0,6)};
            store.write(next);saved=next
          }
          return send(res,200,{recognized})
        }
        return send(res,200,await alerts.handle(data,id));
      }catch{return reject(res,400,'Could not update this phone setting.')}
    }
    relay(req,res,request);
  }
  async function enable(owner) {
    let config;
    try {config = await run('serve','status','--json')}
    catch {throw Error('Unable to check Tailscale Serve. Check Tailscale on this PC.')}
    if (serveState(config,owner.host) !== 'free') {
      throw Error('Another Tailscale web service is already active. No settings were changed.');
    }
    if(closed)throw Error('Studio is shutting down.');
    const instance = {owner,ready:false,onExit:() => stop(instance)};
    instance.server = createServer((req,res) => handle(instance,req,res)
      .catch(() => reject(res,502,'Phone request failed. Check History before retrying a generation.')));
    current = instance;
    try {
      await new Promise((resolve,reject) => {
        instance.server.once('error',() => reject(Error('The local phone port is unavailable.')));
        instance.server.listen(proxyPort,loopback,resolve);
      });
      if(closed||instance!==current)throw Error('Studio is shutting down.');
      instance.server.on('error',() => stop(instance));
      // Foreground mode ties Serve to this CLI session. Never run Funnel,
      // reset another user's configuration, or leave a --bg rule behind.
      const child = instance.child = start(exe,['serve','--https='+httpsPort,backend],{windowsHide:true,stdio:'ignore'});
      child.once('error',instance.onExit);
      child.once('exit',instance.onExit);
      process.once('exit',instance.onExit);
      for (let attempt=0; attempt<22 && current === instance; attempt++) {
        await pause(300);
        if (instance !== current) break;
        const status = serveState(await run('serve','status','--json'),owner.host);
        if (status === 'conflict') break;
        if (status === 'active' && current === instance) {
          instance.checkedAt = now();
          instance.ready = true;
          instance.timer = setInterval(() => void inspect(instance),30000);
          instance.timer.unref();
          return;
        }
      }
      throw Error('Tailscale Serve did not start.');
    } catch (error) {
      stop(instance);
      if (error.message === 'The local phone port is unavailable.') throw error;
      throw Error('Tailscale Serve could not start. Check MagicDNS and HTTPS in the Tailscale admin console.');
    }
  }
  async function perform(action) {
    if(closed)throw Error('Studio is shutting down.');
    if (action === 'disable') {
      stop();
      alerts?.revoke();
      const remove=!!saved||readError;
      saved=null;
      if(remove){
        try{store.clear();readError=false}
        catch{readError=true;throw Error('Access stopped. Cannot remove saved pairing. Check PC storage and try again before restarting.')}
      }
      return resultFor('off')
    }
    if (!['status','enable','pair','remember','restore'].includes(action)) throw Error('Unknown phone action.');
    if(action==='restore'&&(!saved||current))return resultFor(current?.ready?'on':'off');
    if(readError)throw Error('Saved pairing could not be read. Turn off access on the PC and try again.');
    if (current) await inspect(current);
    const alreadyEnabled=!!current;
    if (!current) {
      let status;
      try {status = await run('status','--json')}
      catch {return resultFor('unavailable')}
      const owner = ownerOf(status);
      if (!owner) return resultFor('signed-out');
      if (!owner.https) return {...resultFor('https-required'),setupUrl};
      if (closed||!['enable','restore','remember'].includes(action)) return resultFor('off');
      if (saved&&!owns(owner))return resultFor('signed-out');
      await enable(owner);
    }
    if (!current?.ready) return resultFor('off');
    if(action==='remember'){
      try{
        const code=remember(current.owner);
        return {...resultFor('on'),code};
      }catch(error){
        if(!alreadyEnabled)stop();
        throw error;
      }
    }
    const result = resultFor('on');
    if (action === 'enable' || action === 'pair') {
      const token = fresh();
      pending = {hash:digest(token),expiresAt:now()+pairMillis};
      result.pairUrl = result.url+'pair#'+token;
      result.expiresAt = pending.expiresAt;
    }
    return result;
  }
  function control(action) {
    const next = queue.then(() => perform(action));
    queue = next.catch(() => {});
    return next;
  }
  function restore(){
    if(!store||closed||retry)return;
    const resume=()=>{
      if(!closed&&saved&&!current)void control('restore').catch(()=>{});
    };
    resume();
    // Windows can start Studio before Tailscale finishes connecting.
    retry=setInterval(resume,30000);retry.unref();
  }
  return {control,restore,audience,close:()=>{closed=true;clearInterval(retry);stop()}};
}

// PC-only convenience wrapper. It talks to the already running clone, never to
// the phone proxy and never to the production app. Tokens stay off argv.
async function main(action) {
  if (!['enable','status','pair','disable'].includes(action)) throw Error('Choose enable, status, pair, or disable.');
  const response = await fetch(lab.origin+'/lab-phone',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(35000),
    headers:{Origin:lab.origin,'X-Studio':'1','Content-Type':'application/json'},body:JSON.stringify({action})
  });
  const info = await response.json();
  if (!response.ok) throw Error(info.error || 'Phone control failed.');
  const message = {
    unavailable:'Install or start Tailscale on this PC first.',
    'signed-out':'Connect this PC and iPhone to Tailscale with the same personal account.',
    'https-required':'Private access is off. Review MagicDNS and HTTPS Certificates in Tailscale.\n'+
      'When a certificate is issued, the device DNS name becomes public in certificate logs.\n'+
      'Review or rename the PC in Tailscale first. The app itself stays private.\n'+setupUrl,
    off:'iPhone access is off.',
    on:'Private iPhone access is on. '+(info.paired ? 'A browser is paired.' : 'Waiting for pairing.')
  };
  console.log(message[info.state] || 'Unknown status.');
  if (info.url) console.log(info.url);
  if (info.pairUrl) console.log('\nOpen this private, single-use link in Safari within five minutes. Do not share it.\n'+info.pairUrl);
}
if (require.main === module) main(process.argv[2]).catch(error => {
  console.error(error.message === 'fetch failed' ? 'Start API Central Studio on the PC first.' : error.message);
  process.exitCode = 1;
});
module.exports = {createPhoneService};
