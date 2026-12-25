'use strict';
// Private iPhone Web Push. Bind each subscription to a paired session and
// verify that it is still authorized at delivery time, including after restart.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const webPush=require('web-push');
const events=new Set(['generation-ready','generation-failed','export-ready','export-failed','import-ready','import-failed']);
const language=value=>['pt-BR','es'].includes(value)?value:'en';
function check(condition){if(!condition)throw Error('Invalid phone alert settings.')}
function endpoint(value){
  // No user-controlled destination hosts, credentials, alternate ports or redirects.
  check(typeof value==='string'&&value.length<=2048&&/^https:\/\/(?:[a-z0-9-]+\.)*push\.apple\.com\/[a-zA-Z0-9_~.\/%+=:-]+$/.test(value));
  const u=new URL(value);
  check(u.href===value&&u.pathname.length>1);
  return value;
}
function key(value,size){
  check(typeof value==='string'&&value.length<=100&&/^[\w-]+$/.test(value));
  const decoded=Buffer.from(value,'base64url');
  check(decoded.length===size&&decoded.toString('base64url')===value&&(size!==65||decoded[0]===4));
  return value;
}
function subscription(input){
  return {endpoint:endpoint(input?.endpoint),keys:{auth:key(input?.keys?.auth,16),p256dh:key(input?.keys?.p256dh,65)}};
}
function createPhoneAlerts({directory,crypt,audience,push=webPush}){
  const file=path.join(directory,'phone-alerts-v1.bin');
  let cache;
  function save(data){
    const encrypted=crypt(JSON.stringify(data),true);
    const tmp=file+'.'+randomUUID();
    try{
      fs.writeFileSync(tmp,encrypted,{mode:0o600,flag:'wx'});
      fs.renameSync(tmp,file);
      cache=data;
    }finally{try{fs.unlinkSync(tmp)}catch{}}
  }
  function load(create=false){
    if(cache)return cache;
    if(!fs.existsSync(file)){
      if(create)save({vapid:push.generateVAPIDKeys(),devices:[]});
      return cache;
    }
    const stat=fs.lstatSync(file);
    check(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=65536);
    const data=JSON.parse(crypt(fs.readFileSync(file,'utf8'),false));
    check(Array.isArray(data.devices)&&data.devices.length<=8);
    const vapid={publicKey:key(data.vapid?.publicKey,65),privateKey:key(data.vapid?.privateKey,32)};
    const devices=data.devices.map(item=>{
      check(/^[0-9a-f]{64}$/.test(item.session));
      return {session:item.session,locale:language(item.locale),sub:subscription(item.sub)};
    });
    return cache={vapid,devices};
  }
  function permitted(id){
    const info=audience();
    return info?.sessions.includes(id)?info.origin:null;
  }
  function recipients(){
    if(!audience()?.sessions?.length)return [];
    return load()?.devices.filter(item=>permitted(item.session))||[];
  }
  function enabled(){
    try{return recipients().length>0}catch{return false}
  }
  function revoke(){
    // The new session list is authoritative even if disk cleanup fails.
    try{
      const data=load();
      if(data?.devices.length)save({...data,devices:[]});
    }catch{cache=undefined}
  }
  function remove(item){
    if(cache?.devices.includes(item))save({...cache,devices:cache.devices.filter(x=>x!==item)});
  }
  async function send(item,event){
    const subject=permitted(item.session);
    if(!subject||!cache?.devices.includes(item))return false;
    try{
      // No prompts, links, filenames, user data or credentials in a push payload.
      await push.sendNotification(item.sub,JSON.stringify({event,locale:item.locale}),{
        TTL: event==='test'?60:3600,urgency:event==='test'?'high':'normal',timeout:12000,
        vapidDetails:{subject:subject+'/',...cache.vapid}
      });
      return true;
    }catch(e){
      if(e?.statusCode===404||e?.statusCode===410)remove(item);
      return false;
    }
  }
  async function notify(event){
    if(!events.has(event))return;
    try{await Promise.allSettled(recipients().map(item=>send(item,event)))}catch{}
  }
  async function handle(input,session){
    check(permitted(session)&&['status','subscribe','unsubscribe','test'].includes(input?.action));
    const data=load(true);
    if(input.action==='subscribe'){
      const sub=subscription(input.subscription);
      const devices=data.devices.filter(item=>item.sub.endpoint!==sub.endpoint&&permitted(item.session));
      // Safari may copy a cookie to more than one installed Home Screen app.
      check(devices.length<8);
      devices.push({session,locale:language(input.locale),sub});
      save({...data,devices});
      return {subscribed:true};
    }
    const own=data.devices.find(item=>item.session===session&&item.sub.endpoint===input.endpoint);
    if(input.action==='status'){
      if(own&&input.locale&&language(input.locale)!==own.locale){
        const devices=data.devices.map(item=>item===own?{...item,locale:language(input.locale)}:item);
        save({...data,devices});
      }
      return {publicKey:data.vapid.publicKey,subscribed:!!own};
    }
    if(input.action==='unsubscribe'){if(own)remove(own);return {ok:true}}
    check(own&&await send(own,'test'));
    return {ok:true};
  }
  return {handle,notify,enabled,revoke};
}
module.exports={createPhoneAlerts};
