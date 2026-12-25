'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {createCameraRoom,revealExport,configured}=require('./camera-room.cjs');

test('Camera Room cannot implicitly attach to another local app or use network paths',()=>{
  const valid={STUDIO_CAMERA_HOME:'C:\\Projects\\Camera',STUDIO_CAMERA_DATA:'D:\\RoomData',STUDIO_CAMERA_READY:'E:\\Ready'};
  assert.equal(configured(valid),true);
  for(const key of Object.keys(valid)){
    for(const path of ['','..\\other','C:\\','\\\\server\\share','D:relative',undefined])
      assert.equal(configured({...valid,[key]:path}),false);
  }
});

async function fixture(t,kind='image'){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'api-central-room-'));
  t.after(async()=>{if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('api-central-room-'))
    await fs.rm(dir,{recursive:true,force:true});});
  const workDir=path.join(dir,'work'),ready=path.join(dir,'READY'),root=path.join(dir,'room');
  for(const folder of [workDir,ready,root])await fs.mkdir(folder);
  const file=path.join(dir,kind==='image'?'result.png':'result.mp4');
  await fs.writeFile(file,'original');
  const config=account=>fs.writeFile(path.join(root,'drive-destination.json'),JSON.stringify({account}));
  await config('configured@example.test');
  const count={load:0,photos:0,videos:0,jpegs:0,stem:0,ids:0},sent=[],state={};
  const output=async(args,ext)=>{
    assert.equal(await fs.readFile(args.input,'utf8'),'original');
    assert.equal(path.dirname(args.input),args.dir);
    assert.equal(path.dirname(args.dir),workDir);
    const target=path.join(args.dir,'profiled.'+ext);
    await fs.writeFile(target,ext);
    return {ext,file:target};
  };
  const folder={id:'verified-folder',name:'done'};
  const google={
    knownDoneFolder:async()=>folder,ensureDoneFolder:async()=>folder,
    allocateId:async()=>'drive-'+(++count.ids),
    async deliver(params){
      const ext=path.extname(params.filename).slice(1);
      assert.equal(params.folderId,folder.id);
      assert.equal(params.id,state[ext].id);
      assert.equal(state.folderId,folder.id);
      assert.equal(await fs.readFile(params.file,'utf8'),ext.toLowerCase());
      assert.equal(await fs.readFile(path.join(ready,params.filename),'utf8'),ext.toLowerCase());
      sent.push(params);
      return {id:params.id,name:params.filename};
    }
  };
  const room={
    tools:async()=>({}),makeRunner:()=>{},cameraStem:async()=>count.stem++?'IMG_0002':'IMG_0001',
    hashFile:async f=>createHash('sha256').update(await fs.readFile(f)).digest('hex'),
    async regenerateMedia(args,signal){
      count.photos++;
      assert.equal(signal.aborted,false);
      assert.equal(args.mode,'desynth-retouch');
      assert.equal(args.retouchModel,'qwen');
      assert.ok(!args.provider&&!args.providerKey);
      return output(args,'png');
    },
    async cameraJpeg(png,dest){
      count.jpegs++;
      assert.equal(await fs.readFile(png,'utf8'),'png');
      const out=path.join(dest,'camera.jpg');
      await fs.writeFile(out,'jpg');
      return out;
    },
    async processMedia(args){
      count.videos++;
      assert.equal(args.mode,'metadata');
      assert.equal(args.ext,'mp4');
      return output(args,'mov');
    },
    async saveReady({file,filename,folder}){
      assert.equal(folder,ready);
      const target=path.join(folder,filename);
      try{await fs.copyFile(file,target,fs.constants.COPYFILE_EXCL);}
      catch(e){if(e.code!=='EEXIST'||await room.hashFile(file)!==await room.hashFile(target))throw e;}
    },
    drive(opts){assert.deepEqual(opts,{account:'configured@example.test',root});return google;}
  };
  const render=createCameraRoom({root,ready,load:()=>{count.load++;return room;}});
  const run=(custom={})=>render({file,kind,workDir,state:structuredClone(state),
    save:async next=>Object.assign(state,structuredClone(next)),...custom});
  return {run,file,workDir,ready,room,google,count,sent,state,config};
}
test('Open in Files selects a verified video or the PNG first and falls back to JPG only if necessary',async t=>{
  const {ready}=await fixture(t),selected=[];
  const options={ready,select:file=>selected.push(file)};
  const photo={status:'done',filenames:['IMG_0007.JPG','IMG_0007.PNG']};
  const movie={status:'done',filenames:['IMG_0008.MOV']};
  const png=path.join(ready,'IMG_0007.PNG'),jpg=path.join(ready,'IMG_0007.JPG'),mov=path.join(ready,'IMG_0008.MOV');
  for(const file of [png,jpg,mov])await fs.writeFile(file,'fixture');
  assert.deepEqual(await revealExport(movie,'video',options),{filename:'IMG_0008.MOV'});
  assert.deepEqual(await revealExport(photo,'image',options),{filename:'IMG_0007.PNG'});
  await fs.unlink(png);
  assert.deepEqual(await revealExport(photo,'image',options),{filename:'IMG_0007.JPG'});
  await fs.unlink(jpg);
  await assert.rejects(revealExport(photo,'image',options),/no longer in READY/);
  assert.deepEqual(selected,[mov,png,jpg]);
});
test('Open in Files refuses unverified receipts, paths, mismatched pairs and folders and keeps OS errors private',async t=>{
  const {ready}=await fixture(t),options={ready,select:()=>assert.fail('unverified file')};
  for(const status of ['idle','running','queued','failed'])
    await assert.rejects(revealExport({status,filenames:['IMG_0001.MOV']},'video',options),/finish saving/);
  for(const filenames of [null,[],['../IMG_0001.MOV'],['IMG_0001.MOV.exe'],['IMG_0001.MOV\n'],['IMG_0001.PNG','IMG_0002.JPG']])
    await assert.rejects(revealExport({status:'done',filenames},filenames?.length===2?'image':'video',options),/verify the saved/);
  await fs.mkdir(path.join(ready,'IMG_0001.MOV'));
  await assert.rejects(revealExport({status:'done',filenames:['IMG_0001.MOV']},'video',options),/no longer in READY/);
  await fs.writeFile(path.join(ready,'IMG_0002.MOV'),'fixture');
  await assert.rejects(revealExport({status:'done',filenames:['IMG_0002.MOV']},'video',
    {ready,select:async()=>{throw Error('private file path')}}),e=>/File Explorer/.test(e.message)&&!e.message.includes('private'));
});
test('Camera Room Q4 pair preserves original, reserves one free name, verifies READY and delivers both to done',async t=>{
  const f=await fixture(t);
  assert.equal(f.count.load,0);
  await fs.writeFile(path.join(f.ready,'IMG_0001.JPG'),'existing');
  assert.deepEqual(await f.run(),{filenames:['IMG_0002.PNG','IMG_0002.JPG']});
  assert.equal(await fs.readFile(f.file,'utf8'),'original');
  assert.equal(await fs.readFile(path.join(f.ready,'IMG_0001.JPG'),'utf8'),'existing');
  assert.deepEqual(f.sent.map(p=>p.mimeType),['image/png','image/jpeg']);
  assert.equal(f.count.photos,1);
  assert.equal(f.count.videos,0);
  assert.ok((await fs.readdir(f.workDir)).every(path=>!path.startsWith('camera-')));
});
test('Camera Room exports videos with local metadata processing only',async t=>{
  const f=await fixture(t,'video');
  assert.deepEqual(await f.run(),{filenames:['IMG_0001.MOV']});
  assert.equal(f.count.photos+f.count.jpegs,0);
  assert.equal(f.count.videos,1);
  assert.deepEqual(f.sent.map(p=>p.mimeType),['video/quicktime']);
});
test('Photo checks report color, size and profile problems without blaming the GPU',async t=>{
  const f=await fixture(t);
  for(const message of [
    'This source color space requires an embedded ICC profile for photo processing.',
    'This photo is 9000 × 1000. The selected model accepts up to 40 megapixels and 8192 pixels per side.',
    'The native PNG sRGB declaration failed verification.',
    'The written iPhone 11 photo profile failed verification.'
  ]){
    f.room.regenerateMedia=async()=>{throw Object.assign(Error(message),{code:'MEDIA_VALIDATION'});};
    await assert.rejects(f.run(),{message,publicMessage:message});
  }
  assert.equal(f.count.jpegs+f.sent.length,0);
});
test('Only known Q4 public messages and safe media tool diagnostics reach History',async t=>{
  const f=await fixture(t);
  const secret='C:\\private\\source.png token=secret';
  const q4='Local Qwen Q4 failed at node 37. Check the NVIDIA GPU and close other GPU applications. No API credits were used.';
  for(const [error,expected] of [
    [{publicMessage:q4,submissionStatus:'not-submitted'},q4],
    [{publicMessage:'Invalid Q4 output.'},'Invalid Q4 output.'],
    [{code:'MEDIA_WORKER',stderr:secret},/local media tool could not read or write/],
    [{tool:'exiftool.exe',stderr:secret},/local media tool could not read or write/],
    [{message:'Media tool timed out.'},/local media tool timed out/],
    [{message:'The isolated Linux media operation timed out.'},/local media tool timed out/],
    [{code:'MEDIA_VALIDATION'},/could not validate the image/],
    [{publicMessage:q4+' '+secret,submissionStatus:'not-submitted'},/could not finish the local Qwen Q4 photo export/],
    [{},'Camera Room could not finish the local Qwen Q4 photo export. The original is still in History.']
  ]){
    f.room.regenerateMedia=async()=>{throw Object.assign(Error(secret),error);};
    await assert.rejects(f.run(),e=>{
      assert.equal(e.message,e.publicMessage);
      assert.doesNotMatch(e.publicMessage,/private|token|secret/);
      if(typeof expected==='string')assert.equal(e.publicMessage,expected);
      else assert.match(e.publicMessage,expected);
      return true;
    });
  }
  assert.equal(f.count.jpegs+f.sent.length,0);
});
test('A photo deadline is distinct from a user interruption',async t=>{
  const f=await fixture(t);
  const control=new AbortController();
  f.room.regenerateMedia=async()=>{
    control.abort(new DOMException('internal text','TimeoutError'));
    throw Error('worker stopped');
  };
  await assert.rejects(f.run({signal:control.signal}),/photo export timed out/);
  await assert.rejects(f.run({signal:AbortSignal.abort()}),/interrupted/);
});
test('Invalid or missing Q4 PNGs fail verification before checkpointing',async t=>{
  const f=await fixture(t);
  for(const ext of ['jpg','png']){
    f.room.regenerateMedia=async({dir})=>({ext,file:path.join(dir,'missing.png')});
    await assert.rejects(f.run(),/could not verify the processed PNG/);
  }
  assert.equal(f.state.PNG,undefined);
  assert.equal(f.count.jpegs+f.sent.length,0);
});
test('A failed PNG checkpoint reports storage instead of a Q4 error',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.run({save:async state=>{
    if(state.PNG)throw Object.assign(Error('private path'),{publicMessage:'Invalid Q4 output.'});
  }}),/could not save the processed PNG for retry/);
  assert.equal(f.count.photos,1);
  assert.equal(f.count.jpegs+f.sent.length,0);
});
test('Lost second Drive response retries that same ID without Q4, re-uploading the PNG, or needing the original',async t=>{
  const f=await fixture(t);
  const deliver=f.google.deliver;
  f.google.deliver=async p=>{
    const receipt=await deliver(p);
    if(f.sent.length===2)throw Error('do not show internal error');
    return receipt;
  };
  await assert.rejects(f.run(),/Saved in READY. Google Drive delivery is pending/);
  await fs.unlink(f.file);
  assert.deepEqual(await f.run(),{filenames:['IMG_0001.PNG','IMG_0001.JPG']});
  assert.deepEqual(f.sent.map(p=>p.id),['drive-1','drive-2','drive-2']);
  assert.equal(f.count.photos,1);
  assert.equal(f.count.jpegs,1);
  assert.equal(f.count.ids,2);
});
test('An interrupted JPEG conversion resumes from the verified PNG',async t=>{
  const f=await fixture(t);
  const jpeg=f.room.cameraJpeg;
  f.room.cameraJpeg=async()=>{throw Error();};
  await assert.rejects(f.run(),/kept the processed PNG/);
  f.room.cameraJpeg=jpeg;
  await f.run();
  assert.equal(f.count.photos,1);
  assert.equal(f.sent.length,2);
});
test('A missing done folder never falls back to the Drive input folder',async t=>{
  const f=await fixture(t,'video');
  f.google.knownDoneFolder=async()=>null;
  await assert.rejects(f.run(),/Saved in READY/);
  assert.equal(f.count.ids,0);
  assert.deepEqual(await fs.readdir(f.ready),['IMG_0001.MOV']);
});
test('A lost first connection does not allow retry to silently switch destination',async t=>{
  const f=await fixture(t,'video');
  f.google.ensureDoneFolder=async()=>{throw Error();};
  await assert.rejects(f.run(),/Saved in READY/);
  assert.equal(f.state.folderId,'verified-folder');
  const different=async()=>({id:'new-folder',name:'done'});
  f.google.knownDoneFolder=f.google.ensureDoneFolder=different;
  await assert.rejects(f.run(),/Saved in READY/);
  assert.equal(f.count.ids,0);
});
test('Drive retry rejects an account change or a change to READY',async t=>{
  const f=await fixture(t,'video');
  const send=f.google.deliver;
  f.google.deliver=async()=>{throw Error();};
  await assert.rejects(f.run(),/Saved in READY/);
  f.google.deliver=send;
  await f.config('different@example.test');
  await assert.rejects(f.run(),/Saved in READY/);
  await f.config('configured@example.test');
  const dest=path.join(f.ready,'IMG_0001.MOV');
  await fs.writeFile(dest,'edited by user');
  await assert.rejects(f.run(),/Could not save/);
  assert.equal(await fs.readFile(dest,'utf8'),'edited by user');
  assert.equal(f.sent.length,0);
});
test('Unsupported video and cancelled jobs do not start processing or upload',async t=>{
  const f=await fixture(t,'video');
  await assert.rejects(f.run({file:f.file+'.webm'}),/MP4 and MOV/);
  await assert.rejects(f.run({signal:AbortSignal.abort()}),/interrupted/);
  assert.equal(f.count.load,0);
  assert.deepEqual(await fs.readdir(f.ready),[]);
});
