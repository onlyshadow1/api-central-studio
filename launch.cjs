'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {origin,app,dataDirectory}=require('./lab-config.cjs');
const script=path.join(__dirname,'server.cjs'),lock=path.join(dataDirectory,'studio-host.json');
const marker=session=>path.join(dataDirectory,'stop-'+session);
const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');

async function ready(){
  try{
    const response=await fetch(origin+'/lab-health',{redirect:'error',signal:AbortSignal.timeout(3000)});
    if(response.ok&&(await response.json()).app===app)return true;
  }catch(error){
    if(error.cause?.code==='ECONNREFUSED')return false;
  }
  throw Error('Another app is using '+origin+', or API Central Studio is still starting. Try again in a moment.');
}

// The launcher leaves the local service running after the browser closes.
// Only this installation's own process can honor its per-launch stop marker.
// No HTTP shutdown endpoint and no killing a process found by port or PID.
function watchForStop(server){
  const session=process.argv[2];
  if(!/^[a-f0-9-]{36}$/.test(session))return;
  server.once('listening',()=>{
    const request=marker(session),host=JSON.stringify({pid:process.pid,session});
    const tmp=lock+'.'+session;
    fs.writeFileSync(tmp,host,{flag:'wx',mode:0o600});
    fs.renameSync(tmp,lock);
    fs.watchFile(request,{interval:600,persistent:false},stat=>{
      if(!stat.isFile())return;
      fs.unwatchFile(request);
      fs.rmSync(request,{force:true});
      server.close();
    });
    server.once('close',()=>{
      fs.unwatchFile(request);
      try{if(fs.readFileSync(lock,'utf8')===host)fs.unlinkSync(lock)}catch{}
    });
  });
}
function matchesHost({pid,session},command){
  if(!Number.isSafeInteger(pid)||pid<1||!/^[a-f0-9-]{36}$/.test(session))return false;
  const variants=s=>[s,'"'+s+'"'];
  const current=command.toLowerCase();
  return variants(process.execPath).some(exe=>variants(script).some(target=>variants(session).some(token=>
    current===[exe,target,token].join(' ').toLowerCase())));
}
async function stop(){
  if(!await ready())return;
  const message='Cannot verify this installation. Stop the app from its original folder.';
  let record;
  try{
    const stat=fs.lstatSync(lock);
    if(!stat.isFile()||stat.size>512)throw Error();
    record=JSON.parse(fs.readFileSync(lock,'utf8'));
    if(!Number.isSafeInteger(record.pid)||record.pid<1)throw Error();
    const command=execFileSync(powershell,['-NoProfile','-NonInteractive','-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter "ProcessId=$env:STUDIO_PROCESS_PID").CommandLine'],
      {encoding:'utf8',windowsHide:true,timeout:10000,env:{...process.env,STUDIO_PROCESS_PID:String(record.pid)}}).trim();
    if(!matchesHost(record,command))throw Error();
  }catch{throw Error(message)}
  fs.writeFileSync(marker(record.session),'stop',{flag:'wx',mode:0o600});
  for(let i=0;i<25;i++){
    await delay(200);
    if(!await ready())return;
  }
  throw Error('Studio is still shutting down. Wait for active requests to finish.');
}
function start(exe,args,hidden){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{cwd:__dirname,windowsHide:hidden,detached:true,stdio:'ignore'});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve()});
  });
}
async function launch(){
  if(process.argv.includes('--stop'))return stop();
  if(!await ready()){
    await start(process.execPath,[script,randomUUID()],true);
    for(let i=0;i<60;i++){
      await delay(250);
      if(await ready())break;
      if(i===59)throw Error('API Central Studio could not start. Run node server.cjs in its folder to see the error.');
    }
  }
  if(process.argv.includes('--server-only'))return;
  const chrome=['ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA']
    .filter(k=>process.env[k])
    .map(k=>path.join(process.env[k],'Google','Chrome','Application','chrome.exe')).find(file=>fs.existsSync(file));
  if(chrome)try{await start(chrome,['--new-tab',origin+'/'],false);return}catch{}
  try{await start(path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe'),[origin+'/'],false)}
  catch{throw Error('Open '+origin+'/ in your browser.')}
}
if(require.main===module)launch().catch(error=>{console.error(error.message);process.exitCode=1});
module.exports={ready,watchForStop,matchesHost};
