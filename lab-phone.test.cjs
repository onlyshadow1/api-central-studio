'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const {Readable, Writable} = require('node:stream');
const {createPhoneService} = require('./lab-phone.cjs');
const host = 'desktop.tail-example.ts.net:10000';
const origin = 'https://' + host;
const login = 'tester@example.com';
const owner = () => ({BackendState:'Running',Self:{UserID:77,DNSName:'desktop.tail-example.ts.net.'},
  User:{77:{LoginName:login}},CertDomains:['desktop.tail-example.ts.net']});
const serve = () => ({Foreground:{only:{TCP:{10000:{HTTPS:true}},Web:{[host]:{
  Handlers:{'/':{Proxy:'http://127.0.0.1:43918'}}}}}}});

// All networking and child processes are replaced, including the listener,
// Serve status checks and loopback forwarding. No keys, files or uploads.
function setup(t) {
  const fx = {clock:1000,status:owner(),config:null,starts:[],forwards:[],runCalls:[],closed:0};
  const service = createPhoneService({
    now:() => fx.clock,
    pause:async () => {},
    run:async (...args) => {
      fx.runCalls.push(args);
      assert.ok(['status --json','serve status --json'].includes(args.join(' ')));
      if (fx.offline) throw Error('mock offline');
      return args[0] === 'status' ? fx.status : fx.config;
    },
    start:(file,args,options) => {
      fx.starts.push({file,args,options});
      const child = fx.child = new EventEmitter();
      child.kill = () => {child.killed=true; fx.config=null; child.emit('exit')};
      if (!fx.delayed) fx.config=serve();
      return child;
    },
    createServer:handler => {
      fx.handle=handler;
      const server = new EventEmitter();
      server.listen = (port,addr,ready) => {
        fx.address={port,addr};
        if (fx.busy) return server.emit('error',Error('mock address busy'));
        ready();
      };
      server.close = () => fx.closed++;
      server.closeAllConnections = () => fx.dropped=true;
      return server;
    },
    request:(opts,reply) => {
      const record = {...opts,body:[]};
      fx.forwards.push(record);
      return new Writable({
        write(chunk,encoding,done) {record.body.push(chunk);done()},
        final(done) {
          record.body = Buffer.concat(record.body);
          const input = Readable.from([Buffer.from('reply')]);
          input.statusCode = fx.responseCode || 200;
          input.headers = {'content-type':'image/png','content-length':'5','accept-ranges':'bytes',
            'content-range':'bytes 0-4/99','x-camera-available':'1','set-cookie':'injection=1',
            location:'https://elsewhere.invalid/','cache-control':'public','x-private':'do not forward'};
          reply(input);
          done();
        }
      });
    }
  });
  t.after(() => service.close());
  fx.control = service.control;
  fx.send = async (url, {method='GET',headers={},body='',ip='127.0.0.1',cookie}={}) => {
    const req=Readable.from([Buffer.from(body)]);
    Object.assign(req,{url,method,socket:{remoteAddress:ip},headers:{
      host,'x-forwarded-host':host,'x-forwarded-proto':'https','tailscale-user-login':login,
      ...(method === 'POST' ? {origin,'x-studio':'1'} : {}),cookie,...headers
    }});
    const chunks=[];
    const res=new Writable({write(data,encoding,done){chunks.push(data);done()}});
    res.headers={};
    res.setHeader=(key,value) => {res.headers[key.toLowerCase()]=value};
    res.writeHead=(code,headers) => {
      res.code=code;
      for (const [name,val] of Object.entries(headers || {})) res.setHeader(name,val);
      res.headersSent=true;
    };
    const finished=once(res,'finish');
    await fx.handle(req,res);
    await finished;
    return {code:res.code,headers:res.headers,body:Buffer.concat(chunks).toString()};
  };
  fx.pair = async source => fx.send('/pair',{method:'POST',body:new URL(source.pairUrl).hash.slice(1)});
  fx.signIn = async () => {
    const link=await fx.control('enable');
    const result=await fx.pair(link);
    assert.equal(result.code,200);
    return result.headers['set-cookie'].split(';')[0];
  };
  return fx;
}

test('default off, missing Tailscale, tagged nodes and unknown account all fail closed',async t => {
  const fx=setup(t);
  assert.deepEqual(await fx.control('status'),{state:'off',enabled:false,paired:false});
  assert.equal((await fx.control('pair')).state,'off');
  fx.offline=true;
  assert.equal((await fx.control('enable')).state,'unavailable');
  fx.offline=false;
  for (const state of [
    {...owner(),BackendState:'Stopped'},
    {...owner(),User:{}},
    {...owner(),Self:{...owner().Self,Tags:['tag:server']}},
    {...owner(),Self:{...owner().Self,DNSName:'evil.test'}},
    {...owner(),User:{77:{LoginName:'not a login'}}}
  ]) {
    fx.status=state;
    assert.equal((await fx.control('enable')).state,'signed-out');
  }
  await assert.rejects(fx.control('restart'),/Unknown phone/);
  assert.equal(fx.starts.length,0);
  assert.equal(fx.address,undefined);
});
test('HTTPS opt-in stays with the user and no Serve command runs before the private DNS setup',async t => {
  const fx=setup(t);
  for (const status of [
    {...owner(),CertDomains:null},{...owner(),CertDomains:undefined},{...owner(),CertDomains:[]},
    {...owner(),CertDomains:['different.tail-example.ts.net']},
    {...owner(),CertDomains:null,Self:{...owner().Self,CapMap:{'https://tailscale.com/cap/is-owner':null}}},
    {...owner(),CurrentTailnet:{MagicDNSEnabled:false}}
  ]) {
    fx.status=status;
    for (const action of ['status','enable','pair']) {
      assert.deepEqual(await fx.control(action),{state:'https-required',enabled:false,paired:false,
        setupUrl:'https://console.tailscale.com/admin/dns'});
    }
  }
  assert.equal(fx.starts.length,0);
  assert.equal(fx.address,undefined);
  assert.ok(fx.runCalls.every(args => args.join(' ')==='status --json'));
  fx.status=owner();
  await fx.signIn();
  fx.status.CertDomains=[];
  assert.equal((await fx.control('status')).state,'https-required');
  assert.equal(fx.child.killed,true);
});
test('omitted CertDomains can use Tailscale HTTPS capability when explicitly present',async t => {
  const fx=setup(t);
  for (const caps of [{CapMap:{https:null}},{Capabilities:['https']}]) {
    fx.status={...owner(),Self:{...owner().Self,...caps}};
    delete fx.status.CertDomains;
    assert.equal((await fx.control('status')).state,'off');
    assert.equal((await fx.control('enable')).state,'on');
    await fx.control('disable');
  }
});
test('only foreground Serve on an unused host and loopback, no global reset or other service changes', async t => {
  const fx=setup(t);
  for (const config of [serve(),{AllowFunnel:{[host]:true}},{Web:{'other.example:443':{}}},
    {TCP:{10000:{HTTP:true}}}]) {
    fx.config=config;
    await assert.rejects(fx.control('enable'),/already active/);
  }
  assert.equal(fx.starts.length,0);
  fx.config={};
  const [first,second]=await Promise.all([fx.control('enable'),fx.control('enable')]);
  assert.equal(fx.starts.length,1);
  const start=fx.starts[0];
  assert.match(start.file,/Tailscale[\\/]tailscale.exe$/);
  assert.deepEqual(start.args,['serve','--https=10000','http://127.0.0.1:43918']);
  assert.equal(start.options.windowsHide,true);
  assert.deepEqual(fx.address,{port:43918,addr:'127.0.0.1'});
  assert.equal(first.url,origin+'/');
  assert.equal(first.expiresAt,fx.clock+300000);
  assert.notEqual(first.pairUrl,second.pairUrl);
  assert.equal((await fx.pair(first)).code,403);
  assert.equal((await fx.pair(second)).code,200);
  assert.deepEqual(await fx.control('status'),{state:'on',enabled:true,paired:true,url:origin+'/'});
  assert.equal((await fx.control('disable')).state,'off');
  assert.ok(fx.child.killed && fx.dropped);
  assert.equal(fx.closed,1);
  assert.equal((await fx.send('/')).code,403);
});
test('blocked ports and stalled Serve never report that the phone is connected',async t => {
  const fx=setup(t);
  fx.busy=true;
  await assert.rejects(fx.control('enable'),/port/);
  assert.equal(fx.starts.length,0);
  fx.busy=false;
  fx.delayed=true;
  await assert.rejects(fx.control('enable'),/HTTPS/);
  assert.equal((await fx.control('status')).state,'off');
  assert.equal(fx.child.killed,true);
});
test('owner and trusted Tailscale HTTPS host are mandatory before pairing or browsing',async t => {
  const fx=setup(t);
  const link=await fx.control('enable');
  const token=new URL(link.pairUrl).hash.slice(1);
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  const page=await fx.send('/pair');
  assert.equal(page.code,200);
  assert.ok(!page.body.includes(token));
  assert.match(page.body,/history.replaceState/);
  assert.match(page.headers['content-security-policy'],/nonce-/);
  assert.match(page.headers['cache-control'],/no-store/);
  assert.equal((await fx.send('/pair?token='+token)).code,403);
  assert.equal((await fx.send('/')).code,401);
  for (const headers of [{host:'evil.example'},{'x-forwarded-host':'bad'},{'x-forwarded-proto':'http'},
    {'tailscale-user-login':null},{'tailscale-user-login':'other@example.com'},
    {'tailscale-funnel-request':'?1'},{origin:'https://other.invalid'}]) {
    assert.equal((await fx.send('/pair',{headers})).code,403);
    assert.equal((await fx.send('/pair',{method:'POST',body:token,headers})).code,403);
  }
  assert.equal((await fx.send('/pair',{ip:'192.168.1.2'})).code,403);
  for (const headers of [{origin:undefined},{origin:'null'},{'x-studio':undefined}]) {
    assert.equal((await fx.send('/pair',{method:'POST',body:token,headers})).code,403);
  }
  assert.equal(fx.forwards.length,0);
  const attempts=await Promise.all([fx.pair(link),fx.pair(link)]);
  assert.deepEqual(attempts.map(a => a.code).sort(),[200,403]);
  const success=attempts.find(a => a.code===200);
  assert.match(success.headers['set-cookie'],/^__Host-APICentralStudio=[\w-]{43}; Secure; HttpOnly; Path=\/; SameSite=Strict; Max-Age=604800$/);
  assert.equal(success.body,'{"paired":true}');
});
test('expired links, rotated sessions and expired cookies are not accepted',async t => {
  const fx=setup(t);
  const link=await fx.control('enable');
  fx.clock=link.expiresAt;
  assert.equal((await fx.pair(link)).code,403);
  const first=await fx.signIn();
  const second=(await fx.pair(await fx.control('pair'))).headers['set-cookie'].split(';')[0];
  assert.equal((await fx.send('/',{cookie:first})).code,401);
  assert.equal((await fx.send('/',{cookie:second+'; '+second})).code,401);
  assert.equal((await fx.send('/',{cookie:second})).code,200);
  fx.clock+=604800000;
  assert.equal((await fx.send('/',{cookie:second})).code,401);
  assert.equal((await fx.control('status')).paired,false);
});

test('authorized phone cannot call control, change connections, reveal or delete PC archives',async t => {
  const fx=setup(t);
  const cookie=await fx.signIn();
  for (const route of ['/lab-phone','/provider-add','/provider-update','/connect','/disconnect',
    '/archive-delete','/camera-reveal','/catalog-refresh','/foo/../lab-phone','//evil.invalid/test',
    '/%2f%2elab-phone','https://evil.invalid','/generate/../lab-phone','/generate?foo#bar']) {
    assert.equal((await fx.send(route,{method:'POST',cookie})).code,403,route);
  }
  for (const route of ['/lab-phone','/api.json','/../server.cjs','/results/file.mp4','/generate']) {
    assert.equal((await fx.send(route,{cookie})).code,403,route);
  }
  for (const headers of [{origin:undefined},{origin:'https://evil.example'},{'x-studio':'0'}]) {
    assert.equal((await fx.send('/generate',{cookie,method:'POST',headers})).code,403);
  }
  assert.equal((await fx.send('/generate',{method:'POST'})).code,401);
  assert.equal(fx.forwards.length,0);
});
test('authorized requests preserve only vetted headers, media, queries and range reads',async t => {
  const fx=setup(t);
  const cookie=await fx.signIn();
  const body=Buffer.from([0,255,4,6,128,42]);
  const response=await fx.send('/lab-library?action=upload&id=abcf',{method:'POST',cookie,body,
    headers:{'content-type':'image/png','content-length':'6','x-provider':'gengen',
      'x-forwarded-for':'100.100.100.1',authorization:'private','x-private':'never','x-studio-phone':'0'}});
  assert.equal(response.code,200);
  assert.equal(response.body,'reply');
  assert.equal(response.headers['x-camera-available'],'1');
  assert.equal(response.headers['set-cookie'],undefined);
  assert.equal(response.headers.location,undefined);
  assert.equal(response.headers['x-private'],undefined);
  assert.match(response.headers['cache-control'],/no-store/);
  assert.deepEqual(fx.forwards[0],{
    method:'POST',host:'127.0.0.1',port:43917,path:'/lab-library?action=upload&id=abcf',
    headers:{host:'127.0.0.1:43917',origin:'http://127.0.0.1:43917','x-studio':'1','x-studio-phone':'1','x-provider':'gengen',
      'content-type':'image/png','content-length':'6'},body
  });
  for (const route of ['/','/character-lab.js?v=2','/studio.css','/providers.json','/icons.svg']) {
    assert.equal((await fx.send(route,{cookie})).code,200,route);
  }
  for (const route of ['/info','/balance','/quote','/validate','/upload?name=abc%20x.png',
    '/generate','/status','/archive','/archive-check','/camera-run','/camera-status','/reference-ai',
    '/lab-library?action=load','/lab-library?action=save','/lab-library?action=photo&id=1234']) {
    assert.equal((await fx.send(route,{cookie,method:'POST',body:'{}'})).code,200,route);
  }
  fx.responseCode=206;
  const media='/results/'+'a'.repeat(64)+'.mp4';
  const bytes=await fx.send(media,{cookie,headers:{range:'bytes=0-4'}});
  assert.equal(bytes.code,206);
  assert.equal(bytes.headers['content-range'],'bytes 0-4/99');
  assert.equal(fx.forwards.at(-1).headers.range,'bytes=0-4');
  assert.equal((await fx.send(media,{cookie,method:'HEAD'})).code,206);
  fx.responseCode=302;
  assert.equal((await fx.send('/',{cookie})).code,502);
});
test('stopped child or changed account, network and Serve rules revoke existing access',async t => {
  const fx=setup(t);
  const cookie=await fx.signIn();
  fx.child.kill();
  assert.equal((await fx.send('/',{cookie})).code,403);
  assert.equal((await fx.control('status')).state,'off');
  for (const change of [() => fx.status.User[77].LoginName='other@example.com',
    () => fx.config.AllowFunnel={[host]:true}, () => fx.offline=true]) {
    fx.status=owner();
    fx.offline=false;
    const cookie=await fx.signIn();
    change();
    fx.clock+=30000;
    assert.equal((await fx.send('/',{cookie})).code,403);
    assert.ok(fx.child.killed);
  }
  assert.equal(fx.forwards.length,0);
});
