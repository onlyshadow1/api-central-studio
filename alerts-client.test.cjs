'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'public','alerts.js'),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function screen(opts={}){
  const nodes={},listeners={},calls=[],steps=[];
  function element(){
    return {
      dataset:{},classList:{contains:()=>!!s.inLab},setAttribute(k,v){this[k]=v},
      append(el){nodes[el.id]=el},showModal(){this.open=true},close(){this.open=false},
      click(){return this.onclick()},scrollIntoView(){steps.push('scroll')},
      set innerHTML(value){for(const [,id] of value.matchAll(/id="([^"]+)"/g))nodes[id]=element()}
    }
  }
  const s={nodes,listeners,calls,steps,inLab:true,permission:opts.permission||'default',opted:false};
  const location=s.location={protocol:opts.protocol||'https:',pathname:'/',search:'',hash:opts.hash||''};
  const listener=(name,handler)=>{listeners[name]=handler};
  const i18n=s.i18n={locale:opts.lang||'en'};
  const document={
    body:element(),getElementById:id=>nodes[id],createElement:element,addEventListener:listener,
    querySelector:q=>q==='dialog[open]'?(s.busy||nodes.studioAlerts?.open):nodes[q]
  };
  nodes.header=element();nodes.studioTab=element();nodes.clipImport=element();
  nodes.studioTab.onclick=()=>{s.inLab=false;steps.push('playground')};
  nodes['[data-tab="history"]']=element();
  nodes['[data-tab="history"]'].onclick=()=>steps.push('history');
  const key=Buffer.alloc(65,4),endpoint='https://web.push.apple.com/mock';
  const sub={
    endpoint,options:{applicationServerKey:Uint8Array.from(key).buffer},
    toJSON:()=>({endpoint,keys:{auth:'mock',p256dh:'public'}}),
    unsubscribe:async()=>{s.current=null;steps.push('unsubscribe');return true}
  };
  if(opts.active){s.current=sub;s.opted=true}
  const pushManager={
    getSubscription:async()=>s.current,
    subscribe:async options=>{
      steps.push('subscribe');
      assert.equal(options.userVisibleOnly,true);
      assert.deepEqual(Buffer.from(options.applicationServerKey),key);
      if(opts.reject){s.permission='denied';throw Error('blocked')}
      s.permission='granted';return s.current=sub
    }
  };
  const navigator={
    standalone:opts.installed!==false,userAgent:'iPhone',
    serviceWorker:{register:async(url,opts)=>{assert.equal(opts.scope,'/');steps.push(url)},
      ready:Promise.resolve({pushManager}),addEventListener:listener}
  };
  const Notification={get permission(){return s.permission}};
  const window=s.window={characterLabReady:opts.ready!==false,addEventListener:listener,Notification,PushManager:!opts.unsupported};
  async function fetch(url,config){
    assert.equal(url,'/phone-alerts');assert.equal(config.method,'POST');
    assert.equal(config.credentials,'same-origin');assert.equal(config.redirect,'error');
    assert.equal(config.headers['X-Studio'],'1');
    const data=JSON.parse(config.body);calls.push(data);
    if(s.error)return {ok:false};
    if(data.action==='subscribe')s.opted=true;
    if(data.action==='unsubscribe')s.opted=false;
    return {ok:true,json:async()=>({publicKey:key.toString('base64url'),subscribed:s.opted,ok:true})}
  }
  const history={replaceState:()=>{location.hash=''}};
  vm.runInNewContext(code,{document,window,navigator,Notification,CharacterI18n:i18n,icon:()=>'',fetch,location,history,
    setTimeout,clearTimeout,AbortSignal,atob,Uint8Array});
  s.bell=async()=>{nodes.studioAlertButton.click();await flush()};
  return s
}
test('Studio PC is unchanged and Safari shows the Home Screen guide without requesting permission',async()=>{
  assert.equal(screen({protocol:'http:'}).nodes.studioAlertButton,undefined);
  const s=screen({installed:false,lang:'pt-BR'});
  await s.bell();
  assert.match(s.nodes.alertAdd.textContent,/Tela de Início/);
  assert.equal(s.nodes.alertAction.hidden,true);
  s.i18n.locale='es';s.listeners['lab-language-change']();
  assert.match(s.nodes.alertLaunch.textContent,/campana/);
  assert.deepEqual(s.calls,[]);assert.deepEqual(s.steps,[])
});
test('only an explicit tap subscribes, then test and unsubscribe use the current Apple endpoint',async()=>{
  const s=screen({lang:'es'});
  assert.deepEqual(s.calls,[]);
  await s.bell();
  assert.deepEqual(s.calls,[{action:'status'}]);
  assert.deepEqual(s.steps,['/studio-sw.js']);
  const permission=s.nodes.alertAction.click();
  assert.equal(s.steps.at(-1),'subscribe','subscribe is called synchronously from the click');
  await permission;
  assert.equal(s.calls[1].locale,'es');
  assert.equal(s.calls[1].subscription.endpoint,s.current.endpoint);
  assert.equal(s.nodes.alertDisable.hidden,false);
  assert.equal(s.nodes.studioAlertButton.dataset.enabled,'true');
  await s.nodes.alertAction.click();
  assert.deepEqual(s.calls.at(-1),{action:'test',endpoint:s.current.endpoint});
  await s.nodes.alertDisable.click();
  assert.equal(s.calls.at(-1).action,'unsubscribe');
  assert.equal(s.current,null);assert.equal(s.nodes.alertDisable.hidden,true);
  assert.equal(s.nodes.studioAlertButton.dataset.enabled,'false')
});
test('a remembered subscription can send a test without triggering another permission prompt',async()=>{
  const s=screen({active:true,permission:'granted'});
  await flush();assert.equal(s.nodes.studioAlertButton.dataset.enabled,'true');
  await s.bell();assert.equal(s.calls[0].endpoint,s.current.endpoint);
  await s.nodes.alertAction.click();
  assert.equal(s.calls.at(-1).action,'test');
  assert.equal(s.steps.includes('subscribe'),false)
});
test('unsupported, denied and offline cases stay recoverable without background subscriptions',async()=>{
  const old=screen({unsupported:true});await old.bell();
  assert.match(old.nodes.alertState.textContent,/iOS 16/);assert.deepEqual(old.calls,[]);
  const blocked=screen({reject:true});await blocked.bell();await blocked.nodes.alertAction.click();
  assert.match(blocked.nodes.alertState.textContent,/Settings/);assert.equal(blocked.nodes.alertAction.hidden,true);
  assert.deepEqual(blocked.calls,[{action:'status'}]);
  const retry=screen();retry.error=true;await retry.bell();
  assert.equal(retry.nodes.alertAction.textContent,'Try again');
  retry.error=false;await retry.nodes.alertAction.click();
  assert.equal(retry.nodes.alertAction.textContent,'Enable notifications')
});
test('notification taps enter History only after startup and preserve active dialogs',()=>{
  const s=screen({ready:false,hash:'#history'});
  assert.deepEqual(s.steps,[]);
  s.window.characterLabReady=true;s.listeners.characterlabready();
  assert.deepEqual(s.steps,['playground','history','scroll']);assert.equal(s.location.hash,'');
  const tap=target=>s.listeners.message({data:{type:'studio-notification',target}});
  s.busy=true;tap('history');tap('import');
  assert.equal(s.steps.length,3);assert.equal(s.location.hash,'');
  s.busy=false;tap('https://example.org/');assert.equal(s.location.hash,'');
  tap('import');assert.equal(s.location.hash,'import')
});
