'use strict';
// Push only. Never cache personal references or cache an authenticated page.
const messages={
  'test':['Studio notifications are on.','As notificações do Studio estão ativadas.','Las notificaciones de Studio están activadas.'],
  'generation-ready':['Generation complete.','Geração concluída.','Generación completada.'],
  'generation-failed':['Generation failed. Check History where you started it.','A geração falhou. Veja o Histórico no navegador usado para iniciar a geração.','Falló la generación. Consulta el Historial del navegador donde la iniciaste.'],
  'export-ready':['Camera Room finished your export.','O Camera Room terminou a exportação.','Camera Room terminó la exportación.'],
  'export-failed':['Camera Room could not finish your export.','O Camera Room não conseguiu concluir a exportação.','Camera Room no pudo terminar la exportación.'],
  'import-ready':['Your video is ready in Recent Shares.','Seu vídeo está nos compartilhamentos recentes.','Tu video está en los elementos compartidos recientemente.'],
  'import-failed':['Video import failed. Try a saved video file.','A importação falhou. Tente usar um vídeo salvo.','Falló la importación. Prueba con un video guardado.']
};
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
  let data;
  try{data=event.data?.json()}catch{}
  const type=typeof data?.event==='string'&&Object.hasOwn(messages,data.event)?data.event:'test';
  const index=data?.locale==='pt-BR'?1:data?.locale==='es'?2:0;
  const target=type.startsWith('import-')?'import':type==='test'?'':'history';
  event.waitUntil(self.registration.showNotification('API Central Studio',{
    body:messages[type][index],icon:'/studio-192.png',data:{target}
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const name=event.notification.data?.target;
  const target=name==='history'||name==='import'?name:'';
  const url=new URL(target?'/#'+target:'/',self.location.origin);
  event.waitUntil((async()=>{
    const pages=await self.clients.matchAll({type:'window'});
    const page=pages.find(p=>new URL(p.url).origin===url.origin&&new URL(p.url).pathname==='/');
    if(page){
      try{
        await page.focus();
        if(target)page.postMessage({type:'studio-notification',target});
        return;
      }catch{}
    }
    await self.clients.openWindow(url.href);
  })());
});
