'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {randomBytes}=require('node:crypto');
const webPush=require('web-push');
const {createPhoneAlerts}=require('./phone-alerts.cjs');

function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'studio-push-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const id=randomBytes(32).toString('hex');
  const other=randomBytes(32).toString('hex');
  const state={origin:'https://studio.example.org',sessions:[id,other]};
  const sent=[];
  const push={generateVAPIDKeys:()=>webPush.generateVAPIDKeys(),
    async sendNotification(sub,payload,options){
      const request=webPush.generateRequestDetails(sub,payload,options);
      sent.push({sub,payload,request});
    }};
  const create=()=>createPhoneAlerts({directory,audience:()=>state,push,
    crypt:(raw,save)=>save?Buffer.from(raw).toString('base64'):Buffer.from(raw,'base64').toString()});
  const subscriptions=()=>({
    endpoint:'https://web.push.apple.com/'+randomBytes(48).toString('base64url'),
    keys:{auth:randomBytes(16).toString('base64url'),p256dh:webPush.generateVAPIDKeys().publicKey}
  });
  return {create,state,id,other,sent,push,subscriptions,directory};
}

test('private Web Push is opt-in, persists across restart, sends an encrypted test and generic jobs, and turns off',async t=>{
  const {create,id,other,sent,subscriptions,directory}=setup(t);
  const alerts=create(),subscription=subscriptions(),endpoint=subscription.endpoint;
  assert.equal(alerts.enabled(),false);
  await alerts.notify('generation-ready');
  assert.deepEqual(fs.readdirSync(directory),[]);
  const first=await alerts.handle({action:'status'},id);
  assert.equal(first.subscribed,false);
  assert.deepEqual(Object.keys(first).sort(),['publicKey','subscribed']);
  await alerts.handle({action:'subscribe',subscription,locale:'pt-BR'},id);
  assert.equal(alerts.enabled(),true);
  const restart=create();
  assert.deepEqual(await restart.handle({action:'status',endpoint},id),{...first,subscribed:true});
  assert.equal((await restart.handle({action:'status',endpoint},other)).subscribed,false);
  await assert.rejects(restart.handle({action:'test',endpoint},other));
  await restart.handle({action:'unsubscribe',endpoint},other);
  assert.deepEqual(await restart.handle({action:'test',endpoint},id),{ok:true});
  for(const event of ['generation-ready','generation-failed','export-ready','export-failed','import-ready','import-failed']){
    await restart.notify(event);
  }
  await restart.notify('someone else’s prompt');
  assert.equal(sent.length,7);
  assert.deepEqual(JSON.parse(sent[0].payload),{event:'test',locale:'pt-BR'});
  assert.equal(sent[0].request.headers['Content-Encoding'],'aes128gcm');
  assert.ok(sent[0].request.body.length>sent[0].payload.length);
  assert.equal(sent[0].request.body.includes(sent[0].payload),false);
  await restart.handle({action:'status',endpoint,locale:'es'},id);
  await create().notify('generation-failed');
  assert.equal(JSON.parse(sent.at(-1).payload).locale,'es');
  await restart.handle({action:'unsubscribe',endpoint},id);
  assert.equal(create().enabled(),false);
});

test('unpaired and revoked devices cannot use alerts and stale sessions stop receiving them',async t=>{
  const {create,state,id,sent,subscriptions}=setup(t);
  const alerts=create(),subscription=subscriptions();
  await assert.rejects(alerts.handle({action:'status'},'absent'));
  await alerts.handle({action:'subscribe',subscription},id);
  state.sessions=[];
  await alerts.notify('generation-failed');
  assert.equal(sent.length,0);
  assert.equal(alerts.enabled(),false);
  alerts.revoke();
  state.sessions=[id];
  assert.equal(create().enabled(),false);
});

test('subscription destinations are restricted to Apple Push and invalid key data is rejected',async t=>{
  const {create,id,sent,subscriptions}=setup(t);
  const alerts=create(),sub=subscriptions();
  for(const endpoint of ['https://example.org/a','https://push.apple.com.example.org/a','http://web.push.apple.com/abc','https://web.push.apple.com:8888/a']){
    await assert.rejects(alerts.handle({action:'subscribe',subscription:{...sub,endpoint}},id));
  }
  await assert.rejects(alerts.handle({action:'subscribe',subscription:{...sub,keys:{}}},id));
  assert.equal(sent.length,0);
  assert.equal(alerts.enabled(),false);
});

test('temporary push failures leave the opt-in intact, expired subscriptions are removed',async t=>{
  const {create,push,id,subscriptions}=setup(t);
  const alerts=create();
  await alerts.handle({action:'subscribe',subscription:subscriptions()},id);
  push.sendNotification=async()=>{throw {statusCode:503}};
  await alerts.notify('export-ready');
  assert.equal(alerts.enabled(),true);
  push.sendNotification=async()=>{throw {statusCode:410}};
  await alerts.notify('export-ready');
  assert.equal(create().enabled(),false);
});

test('Home Screen icon and standalone start address are stable and credential-free',()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'public/studio.webmanifest'),'utf8'));
  assert.equal(manifest.display,'standalone');
  for(const k of ['scope','start_url','id'])assert.equal(manifest[k],'/');
  for(const size of [180,192,512]){
    const png=fs.readFileSync(path.join(__dirname,'public/studio-'+size+'.png'));
    assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
    if(size!==180)assert.ok(manifest.icons.some(i=>i.src==='/studio-'+size+'.png'&&i.sizes===size+'x'+size));
  }
});

test('the service worker shows translated notifications and only opens Studio paths',async()=>{
  const handlers={},shown=[],opened=[],messages=[];
  const self={addEventListener:(name,callback)=>{handlers[name]=callback},
    registration:{showNotification:async(title,options)=>shown.push({title,...options})},
    location:{origin:'https://studio.example.org'},clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'public/studio-sw.js'),'utf8'),{self,URL});
  assert.equal(handlers.fetch,undefined);
  const run=async(type,params)=>{let pending;handlers[type]({...params,waitUntil:p=>{pending=p}});await pending};
  await run('push',{data:{json:()=>({event:'import-ready',locale:'pt-BR'})}});
  assert.match(shown[0].body,/vídeo/);
  await run('notificationclick',{notification:{...shown[0],close(){}}});
  assert.deepEqual(opened,['https://studio.example.org/#import']);
  await run('notificationclick',{notification:{close(){},data:{target:'https://outside.invalid'}}});
  assert.equal(opened[1],'https://studio.example.org/');
  self.clients.matchAll=async()=>[{url:self.location.origin+'/',focus:async()=>{},postMessage:m=>messages.push(m)}];
  await run('push',{data:{json:()=>({event:'generation-ready'})}});
  await run('notificationclick',{notification:{...shown[1],close(){}}});
  assert.equal(messages[0].target,'history');
});
