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
const cookieName = '__Host-APICentralStudio';
const fresh = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest();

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
  return {login, host, origin:'https://' + host, id:self.UserID, https};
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

function pairPage(res, canPair) {
  // The fragment never reaches Tailscale's HTTP logs, the PC server, or a
  // Referer header. No third-party QR service, script, font or other asset.
  const nonce = fresh();
  res.writeHead(canPair ? 200 : 401, {
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'"
  });
  res.end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>API Central Studio</title><style nonce="' + nonce + '">body{color:#f0f5f5;background:#101415;font:18px/1.55 system-ui;margin:15vh auto;padding:0 8vw;max-width:28em}h1{color:#55dfca;font-size:24px}</style>' +
    '<h1>API Central Studio</h1><p id="status" role="status">Scan a new pairing code on your PC.</p>' +
    '<script nonce="' + nonce + '">(async()=>{' +
    'const token=location.hash.slice(1); history.replaceState(null,"","/");' +
    'const status=document.getElementById("status"),lang=navigator.language.slice(0,2);' +
    'const [start,again]=({pt:["Conectando…","No PC, gere um novo código QR e escaneie com o iPhone."],es:["Conectando…","Genera un nuevo código QR en el PC y escanéalo con el iPhone."]})[lang]||["Connecting…","Create a new QR code on your PC and scan it with your iPhone."];' +
    'status.textContent=again;' +
    (canPair ? 'if(!/^[A-Za-z0-9_-]{43}$/.test(token))return;status.textContent=start;' +
    'try{const r=await fetch("/pair",{method:"POST",headers:{"X-Studio":"1","Content-Type":"text/plain"},body:token,redirect:"error"});if(r.ok){location.replace("/");return}}catch{}status.textContent=again;' : '') +
    '})();</script></html>');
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
  '/archive','/archive-check','/camera-run','/camera-status','/reference-ai','/lab-library']);
const result = /^\/results\/[a-f0-9]{64}\.(?:mp4|mov|webm|jpg|png|webp)$/;
const asset = /^\/(?:[\w-][\w.-]*\.(?:js|css|html|jpg|ttf|txt|svg)|providers\.json)?$/;
function allowed(method, route) {
  if (method === 'POST') return postPaths.has(route);
  if (method === 'GET') return asset.test(route) || result.test(route);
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
      'accept-ranges','content-security-policy','cross-origin-resource-policy','x-camera-available']));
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
  now = Date.now, pause = wait
} = {}) {
  let current, pending, session, queue = Promise.resolve();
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
    return {state,enabled,paired:enabled && !!session && session.expiresAt > now(),
      ...(enabled ? {url:current.owner.origin + '/'} : {}),
      ...(enabled && pending && pending.expiresAt>now() ? {pending:true} : {})};
  }
  async function inspect(instance) {
    if (!instance.checking) {
      instance.checking = (async () => {
        try {
          const owner = ownerOf(await run('status','--json'));
          if (!owner?.https || owner.login !== instance.owner.login || owner.host !== instance.owner.host ||
              owner.id !== instance.owner.id || serveState(await run('serve','status','--json'), owner.host) !== 'active') {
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
      if (current !== instance || !verified(pending, token, now())) return deny();
      pending = null;
      const secret = fresh();
      session = {hash:digest(secret), expiresAt:now()+sessionSeconds*1000};
      res.setHeader('Set-Cookie',cookieName+'='+secret+'; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age='+sessionSeconds);
      return send(res,200,{paired:true});
    }
    const route = req.url.split('?')[0];
    if (!allowed(req.method,route)) return reject(res,403,'Use API Central Studio on the PC for this action.');
    if (!verified(session, getCookie(h.cookie), now())) {
      if (req.method === 'GET' && route === '/') return pairPage(res,false);
      return reject(res,401,'Pair this phone again from API Central Studio on the PC.');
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
    const instance = {owner,ready:false,onExit:() => stop(instance)};
    instance.server = createServer((req,res) => handle(instance,req,res)
      .catch(() => reject(res,502,'Phone request failed. Check History before retrying a generation.')));
    current = instance;
    try {
      await new Promise((resolve,reject) => {
        instance.server.once('error',() => reject(Error('The local phone port is unavailable.')));
        instance.server.listen(proxyPort,loopback,resolve);
      });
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
    if (action === 'disable') {stop();return resultFor('off')}
    if (!['status','enable','pair'].includes(action)) throw Error('Unknown phone action.');
    if (current) await inspect(current);
    if (!current) {
      let status;
      try {status = await run('status','--json')}
      catch {return resultFor('unavailable')}
      const owner = ownerOf(status);
      if (!owner) return resultFor('signed-out');
      if (!owner.https) return {...resultFor('https-required'),setupUrl};
      if (action !== 'enable') return resultFor('off');
      await enable(owner);
    }
    if (!current?.ready) return resultFor('off');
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
  return {control,close:() => stop()};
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
