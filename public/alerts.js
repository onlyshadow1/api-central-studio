'use strict';
(()=>{
  if(location.protocol!=='https:')return;

  const messages={
    title:['Notifications','Notificações','Notificaciones'],
    close:['Close','Fechar','Cerrar'],
    install:['Add Studio to your Home Screen','Adicione o Studio à Tela de Início','Añade Studio a tu pantalla de inicio'],
    share:['Open Studio in Safari on your iPhone. Tap Share, then View More if needed.',
      'Abra o Studio no Safari do iPhone. Toque em Compartilhar e, se necessário, em Ver Mais.',
      'Abre Studio en Safari en tu iPhone. Toca Compartir y, si hace falta, Ver más.'],
    add:['Choose Add to Home Screen. Keep Open as Web App on, then tap Add.',
      'Escolha Adicionar à Tela de Início. Ative Abrir como App da Web e toque em Adicionar.',
      'Elige Añadir a pantalla de inicio. Activa Abrir como app web y toca Añadir.'],
    launch:['Open the new Studio icon, tap the bell and enable notifications.',
      'Abra o Studio pelo novo ícone, toque no sino e ative as notificações.',
      'Abre Studio desde el nuevo icono, toca la campana y activa las notificaciones.'],
    installHelp:['Missing the option? Tap Edit Actions at the bottom of the share menu.',
      'Não encontrou a opção? Toque em Editar Ações no fim do menu de compartilhamento.',
      '¿No aparece la opción? Toca Editar acciones al final del menú Compartir.'],
    info:['Get an alert when a generation, Camera Room export or video import finishes or fails.',
      'Receba um aviso quando uma geração, exportação do Camera Room ou importação de vídeo terminar ou falhar.',
      'Recibe un aviso cuando una generación, exportación de Camera Room o importación de vídeo termine o falle.'],
    privacy:['Alerts leave out prompts and media. Keep Studio running on your PC.',
      'Os avisos não incluem prompts nem arquivos de mídia. Mantenha o Studio aberto no PC.',
      'Los avisos no incluyen prompts ni archivos multimedia. Mantén Studio abierto en tu PC.'],
    checking:['Checking this iPhone…','Verificando este iPhone…','Comprobando este iPhone…'],
    off:['Notifications are off','Notificações desativadas','Notificaciones desactivadas'],
    on:['Notifications are on','Notificações ativadas','Notificaciones activadas'],
    enable:['Enable notifications','Ativar notificações','Activar notificaciones'],
    disable:['Turn off notifications','Desativar notificações','Desactivar notificaciones'],
    test:['Send a test','Enviar teste','Enviar prueba'],
    sent:['Test sent. Check Notification Center.','Teste enviado. Confira a Central de Notificações.','Prueba enviada. Revisa el centro de notificaciones.'],
    saving:['Updating…','Atualizando…','Actualizando…'],
    sending:['Sending test…','Enviando teste…','Enviando prueba…'],
    retry:['Try again','Tentar de novo','Volver a intentar'],
    unavailable:['Use the Studio Home Screen app on an iPhone with iOS 16.4 or later.',
      'Use o Studio pela Tela de Início do iPhone com iOS 16.4 ou posterior.',
      'Usa Studio desde la pantalla de inicio de un iPhone con iOS 16.4 o posterior.'],
    blocked:['In Settings → Notifications, select Studio and turn on Allow Notifications. Then reopen this screen.',
      'Em Ajustes → Notificações, selecione o Studio e ative Permitir Notificações. Depois, reabra esta tela.',
      'En Ajustes → Notificaciones, selecciona Studio y activa Permitir notificaciones. Luego vuelve a abrir esta pantalla.'],
    failed:['Couldn’t reach Studio. Check Tailscale and your PC, then try again.',
      'Não foi possível acessar o Studio. Confira o Tailscale e o PC e tente novamente.',
      'No se pudo conectar con Studio. Comprueba Tailscale y tu PC e inténtalo de nuevo.'],
    refused:['Couldn’t enable notifications. Check your notification settings and connection.',
      'Não foi possível ativar as notificações. Confira os ajustes de notificações e sua conexão.',
      'No se pudieron activar las notificaciones. Comprueba los ajustes de notificaciones y tu conexión.'],
    testFailed:['Test failed. Reopen this panel to check your connection.',
      'O teste falhou. Reabra este painel para verificar sua conexão.',
      'La prueba falló. Vuelve a abrir este panel para comprobar la conexión.'],
    reset:['Studio’s notification key has changed. Tap Enable notifications to reconnect.',
      'A chave de notificações do Studio mudou. Toque em Ativar notificações para reconectar.',
      'La clave de notificaciones de Studio ha cambiado. Toca Activar notificaciones para volver a conectar.']
  };
  const locale=()=>CharacterI18n.locale;
  const t=key=>messages[key][{'pt-BR':1,es:2}[locale()]||0];
  const by=id=>document.getElementById(id);
  const installed=navigator.standalone===true||window.matchMedia?.('(display-mode: standalone)').matches;
  const supported=!!(navigator.serviceWorker&&window.PushManager&&window.Notification);
  const phone=/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.standalone!==undefined;
  const bell='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 5 2.5 5.5 2.5 7.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1C3.5 14.5 6 14 6 9Z"/><path d="M10 21q2 1.6 4 0"/></svg>';
  const trigger=document.createElement('button');
  trigger.id='studioAlertButton';trigger.type='button';trigger.translate=false;
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.setAttribute('aria-controls','studioAlerts');
  trigger.innerHTML=bell;
  document.querySelector('header').append(trigger);
  const dialog=document.createElement('dialog');
  dialog.id='studioAlerts';dialog.translate=false;dialog.setAttribute('aria-labelledby','alertTitle');
  dialog.innerHTML='<div class="bar"><h2 id="alertTitle"></h2><button type="button" id="alertDismiss" autofocus>'+icon('x')+'</button></div>'+
    '<div class="alertBody"><div class="alertHero">'+bell+'<strong id="alertState" role="status"></strong></div>'+
    '<ol id="alertSteps"><li id="alertShare"></li><li id="alertAdd"></li><li id="alertLaunch"></li></ol>'+
    '<p id="alertInfo"></p><p id="alertHint"></p><p id="alertNotice" role="status"></p>'+
    '<button type="button" id="alertAction" class="primary" hidden></button>'+
    '<button type="button" id="alertDisable" hidden></button></div>';
  document.body.append(dialog);
  const action=by('alertAction'),disable=by('alertDisable');
  let worker,subscription,key,enabled=false,phase='off',notice='';
  function draw(){
    trigger.title=t('title');trigger.setAttribute('aria-label',t('title'));
    trigger.dataset.enabled=String(enabled);
    by('alertTitle').textContent=t('title');
    by('alertDismiss').setAttribute('aria-label',t('close'));
    const guide=phase==='install',busy=['checking','saving','sending'].includes(phase);
    by('alertState').textContent=t(phase);
    by('alertSteps').hidden=!guide;
    by('alertShare').textContent=t('share');by('alertAdd').textContent=t('add');by('alertLaunch').textContent=t('launch');
    by('alertInfo').textContent=t('info');by('alertInfo').hidden=guide||phase==='unavailable';
    by('alertHint').textContent=t(guide?'installHelp':'privacy');
    by('alertHint').hidden=phase==='unavailable';
    by('alertNotice').textContent=notice?t(notice):'';
    by('alertNotice').dataset.success=String(notice==='sent');
    action.hidden=guide||busy||phase==='unavailable'||phase==='blocked';
    action.textContent=t(phase==='failed'?'retry':enabled?'test':'enable');
    disable.hidden=!enabled||busy||phase==='failed';disable.textContent=t('disable');
  }
  function show(next,detail=''){phase=next;notice=detail;draw()}
  async function send(action,fields={}){
    const response=await fetch('/phone-alerts',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json','X-Studio':'1'},body:JSON.stringify({action,...fields}),signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw Error('Studio unavailable');
    return response.json()
  }
  function decode(value){
    const raw=atob(value.replace(/-/g,'+').replace(/_/g,'/'));
    if(raw.length!==65||raw.charCodeAt(0)!==4)throw Error('Invalid key');
    return Uint8Array.from(raw,c=>c.charCodeAt(0))
  }
  function differentKey(){
    const old=subscription?.options?.applicationServerKey;
    return !!old&&(old.byteLength!==key.length||new Uint8Array(old).some((v,i)=>v!==key[i]))
  }
  async function getWorker(){
    let timer;
    try{
      const ready=navigator.serviceWorker.register('/studio-sw.js',{scope:'/',updateViaCache:'none'})
        .then(()=>navigator.serviceWorker.ready);
      return await Promise.race([ready,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Service worker unavailable')),15000)
      })])
    }finally{clearTimeout(timer)}
  }
  async function check(){
    show('checking');
    try{
      worker=await getWorker();
      subscription=await worker.pushManager.getSubscription();
      const state=await send('status',subscription?{endpoint:subscription.endpoint,locale:locale()}:{});
      key=decode(state.publicKey);
      enabled=!!(subscription&&state.subscribed&&!differentKey());
      if(Notification.permission==='denied')show('blocked');
      else show(enabled?'on':'off',differentKey()?'reset':'')
    }catch{show('failed')}
  }
  async function enable(){
    show('saving');
    try{
      // An expired VAPID key requires a new subscription. A second tap keeps
      // Apple's permission dialog directly attached to a user gesture.
      if(differentKey()){
        await subscription.unsubscribe();subscription=null;show('off','reset');return
      }
      // Prepare the worker and server key in check(), never between this
      // click and subscribe(). The browser asks for permission here.
      subscription??=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      if(!/^https:\/\/(?:[a-z0-9-]+\.)*push\.apple\.com\//i.test(subscription.endpoint)){
        await subscription.unsubscribe();subscription=null;show('unavailable');return
      }
      const result=await send('subscribe',{subscription:subscription.toJSON(),locale:locale()});
      if(!result.subscribed)throw Error('Subscription refused');
      enabled=true;show('on')
    }catch{
      if(Notification.permission==='denied')show('blocked');
      else show('off','refused')
    }
  }
  async function turnOff(){
    show('saving');
    try{
      const result=await send('unsubscribe',{endpoint:subscription.endpoint});
      if(!result.ok)throw Error('Still subscribed');
      enabled=false;
      await subscription.unsubscribe();
      subscription=null;show('off')
    }catch{show('failed')}
  }
  async function test(){
    show('sending');
    try{
      const result=await send('test',{endpoint:subscription.endpoint});
      if(!result.ok)throw Error('Could not send');
      show('on','sent')
    }catch{show('on','testFailed')}
  }
  trigger.onclick=()=>{
    if(!installed)show('install');
    else if(!supported||!phone)show('unavailable');
    else if(!['checking','saving','sending'].includes(phase))void check();
    dialog.showModal()
  };
  by('alertDismiss').onclick=()=>dialog.close();
  action.onclick=()=>{
    if(phase==='off')return enable();
    if(phase==='on')return test();
    if(phase==='failed')return check()
  };
  disable.onclick=()=>{if(enabled&&(phase==='on'||phase==='blocked'))return turnOff()};
  document.addEventListener('lab-language-change',()=>{
    draw();
    if(enabled&&subscription)void send('status',{endpoint:subscription.endpoint,locale:locale()}).catch(()=>{});
  });
  draw();
  // Refresh the bell's indicator after a relaunch. A status check never
  // subscribes or asks for permission, even if the PC has been re-paired.
  if(installed&&supported&&phone&&Notification.permission==='granted')void check();

  // A tap can open a new window or focus a running one. Respect edits and
  // dialogs by using Studio's ordinary tab controls and import handler.
  function navigate(target){
    if(document.querySelector('dialog[open]'))return;
    if(target==='import'){
      if(!location.hash&&by('clipImport'))location.hash='import';
      return
    }
    if(target!=='history')return;
    if(location.hash==='#history')history.replaceState(null,'',location.pathname+location.search);
    if(document.body.classList.contains('labActive'))by('studioTab').click();
    if(document.body.classList.contains('labActive')||document.querySelector('dialog[open]'))return;
    const tab=document.querySelector('[data-tab="history"]');
    tab.click();tab.scrollIntoView({block:'start'})
  }
  function route(target){
    if(window.characterLabReady)navigate(target);
    else window.addEventListener('characterlabready',()=>navigate(target),{once:true})
  }
  if(location.hash==='#history')route('history');
  navigator.serviceWorker?.addEventListener('message',event=>{
    if(event.data?.type==='studio-notification')route(event.data.target)
  });
})();
