'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{Readable}=require('node:stream');
const {origin,app,prepareLab}=require('./lab-config.cjs');
const {createServer}=require('./server.cjs');

function scratch(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'character-lab-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

// Exercise the real route guards in memory, without opening any sockets.
function requestJSON(server,url,data={},headers={},method='POST'){
  return new Promise((resolve,reject)=>{
    const req=Readable.from([Buffer.from(JSON.stringify(data))]);
    req.method=method;req.url=url;
    req.headers={host:origin.slice(7),origin,'x-studio':'1',...headers};
    let status=200;
    const res={setHeader(){},writeHead(code){status=code;return this},end(body){
      try{resolve({status,body:body?JSON.parse(body):null})}catch(e){reject(e)}
    }};
    server.emit('request',req,res);
  });
}

test('first launch starts empty even with a previous installation and subsequent launches retain only Studio data',t=>{
  const root=scratch(t),live=path.join(root,'GenGenStudio');
  for(const name of ['model-cache-v1','results','camera-jobs','backups'])fs.mkdirSync(path.join(live,name),{recursive:true});
  const key='account-apipod.bin',catalog='model-cache-v1/apipod.json';
  for(const name of [key,catalog,'account.bin','unrelated.txt','results/private.jpg','camera-jobs/old.json','backups/old.bin'])
    fs.writeFileSync(path.join(live,name),'fixture');
  const directory=prepareLab(root);
  assert.equal(directory,path.join(root,'APICentralStudio'));
  assert.deepEqual(fs.readdirSync(directory),[]);
  fs.writeFileSync(path.join(directory,'account.bin'),'modified');
  assert.equal(prepareLab(root),directory);
  assert.equal(fs.readFileSync(path.join(directory,'account.bin'),'utf8'),'modified');
  assert.ok(!fs.existsSync(path.join(directory,key)));
  for(const name of [key,catalog,'account.bin'])assert.equal(fs.readFileSync(path.join(live,name),'utf8'),'fixture');
});

test('the lab launcher checks only its own local service and rejects conflicting services',async t=>{
  const {ready}=require('./launch.cjs');
  const fetch=t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,origin+'/lab-health');
    return Response.json({app});
  });
  assert.equal(await ready(),true);
  fetch.mock.mockImplementation(async()=>Response.json({app:'another-app'}));
  await assert.rejects(ready(),/Another app/);
  fetch.mock.mockImplementation(async()=>{throw Object.assign(new Error('refused'),{cause:{code:'ECONNREFUSED'}})});
  assert.equal(await ready(),false);
});

test('stopping requires the exact runtime, server path and launch session',()=>{
  const {matchesHost}=require('./launch.cjs');
  const record={pid:process.pid,session:require('node:crypto').randomUUID()};
  const command='"'+process.execPath+'" "'+path.resolve(__dirname,'server.cjs')+'" '+record.session;
  assert.equal(matchesHost(record,command),true);
  for(const wrong of [command+' --unexpected',command.replace('server.cjs','other.cjs'),command.replace(process.execPath,'node.exe'),command.slice(0,-1)])
    assert.equal(matchesHost(record,wrong),false);
  assert.equal(matchesHost({...record,pid:-1},command),false);
  assert.equal(matchesHost({...record,session:'..\\other'},command),false);
});

test('studio health reports the app identifier and the library requires a same-origin request',async t=>{
  const directory=scratch(t),server=createServer({directory,providers:[{id:'gengen',models:[]}]});
  const health=await requestJSON(server,'/lab-health',{},{},'GET');
  assert.equal(health.status,200);
  assert.deepEqual(health.body,{app});
  for(const headers of [{host:'127.0.0.1:43882'},{origin:'http://127.0.0.1:43882'},{'x-studio':'0'}])
    assert.equal((await requestJSON(server,'/lab-library?action=load',{},headers)).status,403);
  assert.deepEqual(fs.readdirSync(directory),[]);
});

test('Character Lab exports require both approvals and a valid local selection and save only lab receipts',async t=>{
  const directory=scratch(t);
  const processor=require('./camera-room.cjs'),calls=[];
  t.mock.method(processor,'createCameraRoom',()=>async job=>{
    calls.push(job);
    return {filenames:['IMG_0321.MOV']}
  });
  t.mock.method(processor,'revealExport',async receipt=>{
    if(receipt?.status!=='done')throw Error('Nothing to reveal.');
    return {filename:receipt.filenames[0]}
  });
  t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected network call')});
  const model={id:'clip',output:'video'},id='lab-video';
  const providers=[{id:'gengen',models:[model]}];
  const archive=new (require('./results.cjs').ResultArchive)(path.join(directory,'results'));
  const hash=archive.digest(model.id,id,true),file=hash+'.mp4';
  fs.writeFileSync(path.join(archive.directory,file),'fixture');
  const selection={provider:'gengen',model:model.id,id,index:0,localUrl:'/results/'+file};
  const server=createServer({directory,providers});
  const request=(name,data={},headers={})=>requestJSON(server,'/camera-'+name,{...selection,...data},headers);
  const approvals={approved:true,confirmLabExport:true};
  for(const headers of [{host:'127.0.0.1:43882'},{origin:'http://127.0.0.1:43882'},{'x-studio':'0'}])
    for(const name of ['run','status','reveal'])assert.equal((await request(name,approvals,headers)).status,403);
  for(const value of [undefined,'true',1,{},false]){
    assert.equal((await request('run',{approved:true,confirmLabExport:value})).status,403);
    assert.equal((await request('run',{approved:value,confirmLabExport:true})).status,403)
  }
  assert.equal((await request('run',{...approvals,localUrl:'/results/other.mp4'})).status,400);
  assert.equal((await request('status',approvals)).body.status,'idle');
  assert.equal((await request('reveal',approvals)).status,400);
  assert.equal(calls.length,0);
  assert.equal(fs.existsSync(path.join(directory,'camera-jobs')),false);
  assert.equal((await request('run',approvals)).body.status,'queued');
  let result;
  for(let i=0;i<100;i++){
    result=(await request('status')).body;
    if(result.status==='done')break;
    await new Promise(r=>setTimeout(r,10))
  }
  assert.equal(result.status,'done');
  assert.equal((await request('reveal')).body.filename,'IMG_0321.MOV');
  assert.equal((await request('run',approvals)).body.status,'done');
  assert.equal(calls.length,1);
  assert.equal(calls[0].file,path.join(directory,'results',file));
  assert.equal(calls[0].workDir,path.join(directory,'camera-jobs',hash));
  assert.equal(fs.existsSync(path.join(directory,'camera-jobs',hash+'.json')),true);
});
test('previewing, canceling and switching results never approve a lab export',async()=>{
  const calls=[],questions=[];
  const node=()=>({
    children:[],replaceChildren(...children){this.children=children},append(child){this.children.push(child)}
  });
  const host=node(),pending=node(),item={id:'clip',uid:'one',settings:{model:'video'},state:'succeeded',localUrl:'/results/sample.mp4'};
  let allow=false;
  const context={window:{confirm:text=>{questions.push(text);return allow}},document:{createElement:node},clearTimeout};
  const source=fs.readFileSync(path.join(__dirname,'public','camera-flow.js'),'utf8');
  const flow=require('node:vm').runInNewContext(source+'\ncreateCameraFlow',context)({
    host,pending,showJob(){},owner:()=> 'gengen',output:()=>'video',
    post:async(route,body)=>{calls.push({route,body});return {status:'idle'}}
  });
  const display=async it=>{flow.show(it);await new Promise(r=>setImmediate(r));return host.children[2].children[1]};
  flow.offer(item);assert.equal(calls.length,0);
  const first=await display(item);
  assert.equal(calls[0].route,'camera-status');assert.equal(calls[0].body.approved,undefined);
  first.onclick();
  assert.match(questions[0],/video.*Character Lab.*READY.*Google Drive/);
  assert.equal(calls.length,1);
  const second=await display({...item,uid:'two',id:'second',localUrl:'/results/second.mp4'});
  allow=true;
  first.onclick();assert.equal(questions.length,1);
  await second.onclick();
  assert.deepEqual(calls.map(x=>x.route),['camera-status','camera-status','camera-run']);
  assert.equal(calls[2].body.id,'second');
  assert.equal(calls[2].body.approved,true);
  assert.equal(calls[2].body.confirmLabExport,true);
});
