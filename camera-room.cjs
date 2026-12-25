'use strict';
const fs=require('node:fs/promises'),{constants}=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {execFile}=require('node:child_process');
// A trusted local operator must explicitly supply all three paths before
// startup. Browser input can never configure the location of executable code.
function configured(env=process.env){
  return ['STUDIO_CAMERA_HOME','STUDIO_CAMERA_READY','STUDIO_CAMERA_DATA'].every(k=>{
    const value=env[k];
    return typeof value==='string'&&/^[a-z]:[\\/]/i.test(value)&&path.win32.parse(value).root!==path.win32.resolve(value);
  });
}
function requireConfiguration(){
  if(configured())return;
  const message='Camera Room is optional. Configure its local installation, data and READY folders before exporting.';
  throw Object.assign(Error(message),{publicMessage:message});
}

// Explorer's /select switch can leave a previous selection in an open folder.
// Reuse the folder view, select and scroll to the item, then confirm its path.
const revealScript=String.raw`
$ErrorActionPreference='Stop'
$file=$env:CAMERA_ROOM_REVEAL
$folder=[IO.Path]::GetDirectoryName($file)
$shell=New-Object -ComObject Shell.Application
function Find-ReadyWindow {
  foreach($view in $shell.Windows()){
    if($view.FullName -like '*\explorer.exe' -and $view.Document.Folder.Self.Path -eq $folder){return $view}
  }
}
$window=Find-ReadyWindow
if(!$window){
  $shell.Open($folder)
}
for($i=0;$i -lt 60;$i++){
  if(!$window){$window=Find-ReadyWindow}
  if($window -and $window.Document.Folder.Self.Path -eq $folder){
    $doc=$window.Document
    $item=$doc.Folder.ParseName([IO.Path]::GetFileName($file))
    if($item -and $item.Path -eq $file){
      $doc.SelectItem($item,29)
      Start-Sleep -Milliseconds 80
      $items=$doc.SelectedItems()
      if($items.Count -eq 1 -and $items.Item(0).Path -eq $file){
        $window.Visible=$true
        [void](New-Object -ComObject WScript.Shell).AppActivate($window.LocationName)
        exit 0
      }
    }
  }
  Start-Sleep -Milliseconds 120
}
exit 1
`;
function selectInExplorer(file){
  const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject)=>{
    execFile(powershell,['-NoProfile','-NonInteractive','-Command',revealScript],
      {windowsHide:true,shell:false,timeout:16000,env:{...process.env,CAMERA_ROOM_REVEAL:file}},
      error=>error?reject(error):resolve());
  });
}

// Only a completed export receipt determines which READY file can be selected.
async function revealExport(receipt,kind,{ready,select=selectInExplorer}={}){
  if(!ready){requireConfiguration();ready=process.env.STUDIO_CAMERA_READY}
  if(receipt?.status!=='done')throw Error('Wait for Camera Room to finish saving this export.');
  const names=receipt.filenames;
  const stem=Array.isArray(names)&&typeof names[0]==='string'&&names[0].match(/^IMG_\d{4}/)?.[0];
  const formats=kind==='image'?['PNG','JPG']:['MOV'];
  if(!stem||names.length!==formats.length||!formats.every(ext=>names.includes(stem+'.'+ext)))
    throw Error('Camera Room could not verify the saved filenames.');
  for(const ext of formats){
    const filename=stem+'.'+ext,file=path.join(ready,filename);
    try{
      if(!(await fs.lstat(file)).isFile())continue;
      if(path.normalize(await fs.realpath(file)).toLowerCase()!==file.toLowerCase())continue;
    }catch(error){
      if(error.code==='ENOENT')continue;
      throw Error('Camera Room could not access the local READY folder.');
    }
    try{await select(file)}
    catch{throw Error('Windows could not open File Explorer. Try opening the READY folder manually.')}
    return {filename};
  }
  throw Error('This export is no longer in READY. It may have been moved or renamed.');
}

// Load the installed Camera Room modules only when the user approves an export.
// Using its local processors directly avoids running an inbox watcher or
// sending a video into the watched Drive input folder.
function loadRoom(){
  requireConfiguration();
  const installed=process.env.STUDIO_CAMERA_HOME;
  const lib=name=>require(path.join(installed,'lib',name+'.cjs'));
  const {verifiedTools,makeRunner,hashFile}=lib('native');
  return {
    tools:()=>verifiedTools(installed),makeRunner,hashFile,
    regenerateMedia:lib('regenerate').regenerateMedia,processMedia:lib('media').processMedia,
    cameraJpeg:lib('camera-jpeg').cameraJpeg,cameraStem:lib('camera-filename').cameraStem,
    saveReady:lib('drive-watch-media').saveReady,drive:lib('drive-watch-google').createDriveWatchGoogle
  };
}
const mime={PNG:'image/png',JPG:'image/jpeg',MOV:'video/quicktime'};
const digest=s=>createHash('sha256').update(s).digest('hex');
const exists=async file=>fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
// Export errors persist in History. Only repeat known Camera Room diagnostics,
// never arbitrary exception text, tool output, file paths or provider details.
const photoChecks=new Set([
  'This source color space requires an embedded ICC profile for photo processing.',
  'Convert custom EXIF color characteristics to sRGB before processing this photo.',
  'The file contains conflicting colour-space information.',
  'The file has conflicting or unsupported display orientation information.',
  'The filename extension does not match the file format.',
  'This image exceeds the 40-megapixel limit.',
  'The image dimensions are unavailable or exceed the 40-megapixel limit.',
  'Qwen Q4 needs at least 16 pixels per side.',
  'Camera Room processes still images. Export the frame you want as a single image first.',
  'The PNG failed its chunk integrity check.',
  'The native PNG sRGB declaration failed verification.',
  'The PNG and EXIF print densities failed verification.',
  'The written iPhone 11 photo profile failed verification.'
]);
function photoError(error){
  if(error?.code==='MEDIA_VALIDATION'){
    const reason=error.message;
    if(photoChecks.has(reason)||typeof reason==='string'&&
      /^This photo is \d{1,8} × \d{1,8}\. The selected model accepts up to 40 megapixels and 8192 pixels per side\.$/.test(reason))return reason;
    return 'Camera Room could not validate the image or its photo profile. Check the file format and color profile.';
  }
  const detail=error?.publicMessage;
  if(typeof detail==='string'&&(
    detail==='Qwen Q4 is unavailable. Check the CameraRoom-V2 installation and model files. You can also choose a different photo workflow.'||
    detail==='Invalid Q4 output.'||detail==='Unexpected dimensions in the Q4 output.'||
    /^Local Qwen Q4 failed(?: at node \d{1,8})?\. (?:Check the NVIDIA GPU and close other GPU applications|Choose a less extreme aspect ratio and at least 16 pixels per side|Check the CameraRoom-V2 installation)\. No API credits were used\.$/.test(detail)
  ))return detail;
  if(error?.message==='Media tool timed out.'||error?.message==='The isolated Linux media operation timed out.')
    return 'Camera Room’s local media tool timed out while processing this photo. Retry the export.';
  if(error?.code==='MEDIA_WORKER'||error?.tool)
    return 'Camera Room’s local media tool could not read or write the photo metadata. Check the media tools and retry.';
  return 'Camera Room could not finish the local Qwen Q4 photo export. The original is still in History.';
}
async function regular(file,limit=196){
  const st=await fs.lstat(file);
  if(!st.isFile()||!st.size||st.size>limit*1024**2)throw Error('Invalid media file.');
}
async function nextStem(room,file,ready,formats){
  for(let i=0;i<256;i++){
    const stem=await room.cameraStem(path.parse(file).name);
    if(!/^IMG_\d{4}$/.test(stem))break;
    if(!(await Promise.all(formats.map(ext=>exists(path.join(ready,stem+'.'+ext))))).some(Boolean))return stem;
  }
  throw Error('No free export name.');
}
function createCameraRoom({root=process.env.STUDIO_CAMERA_DATA,ready=process.env.STUDIO_CAMERA_READY,load=loadRoom}={}){
  if(load===loadRoom)requireConfiguration();
  return async function exportApproved({file,kind,workDir,state={},save,signal}){
    const photo=kind==='image',formats=photo?['PNG','JPG']:['MOV'];
    const ext=path.extname(file).slice(1).toLowerCase();
    if(!(photo?['jpg','jpeg','webp','png'].includes(ext):kind==='video'&&['mp4','mov'].includes(ext)))
      throw Error('Camera Room accepts JPEG, PNG, WebP, MP4 and MOV results.');
    const checkpoint=async patch=>{
      const next={...state,...patch};
      await save(next);
      state=next;
    };
    let message='Camera Room could not load its local media tools.',scratch,room,stop,processingPhoto=false;
    try{
      signal?.throwIfAborted();
      room=load();
      if(!path.isAbsolute(workDir)||!path.isAbsolute(file)||!(await fs.lstat(workDir)).isDirectory())throw Error();
      if(!state.stem){
        message='Camera Room could not reserve an export name in READY.';
        await checkpoint({stem:await nextStem(room,file,ready,formats)});
      }
      if(!/^IMG_\d{4}$/.test(state.stem))throw Error();
      const name=type=>state.stem+'.'+type;
      const staged=(type,sha=state[type].sha256)=>{
        if(!/^[a-f0-9]{64}$/.test(sha))throw Error();
        return path.join(workDir,sha+'.'+type);
      };
      const verify=async(type,target)=>{
        await regular(target);
        if(await room.hashFile(target)!==state[type].sha256)throw Error();
      };
      // Keep the verified master across JPEG or Drive retries, even if the
      // archived original is no longer available. Never read a new upload
      // from READY, where the user may have edited a file since publication.
      if(formats.some(type=>!state[type])){
        message='Check Camera Room’s local media tools and retry.';
        const tools=await room.tools();
        scratch=await fs.mkdtemp(path.join(workDir,'camera-'));
        const deadline=AbortSignal.timeout((photo?180:5)*60_000);
        stop=signal?AbortSignal.any([signal,deadline]):deadline;
        const run=room.makeRunner(tools,scratch,stop);
        const keep=async(type,output)=>{
          stop.throwIfAborted();
          if(path.dirname(output)!==scratch)throw Error();
          await regular(output);
          if(type==='PNG')message='Camera Room could not save the processed PNG for retry. Check local disk space and permissions.';
          const sha256=await room.hashFile(output);
          // A previous attempt may have stopped between moving a verified
          // output and recording the checkpoint. Only reuse matching bytes.
          const target=staged(type,sha256);
          if(await exists(target)){
            await regular(target);
            if(await room.hashFile(target)!==sha256)throw Error();
          }else await fs.rename(output,target);
          await checkpoint({[type]:{sha256}});
        };
        const master=formats[0];
        if(!state[master]){
          message='Check that the archived result is available and within Camera Room’s '+(photo?'64':'192')+' MiB limit.';
          await regular(file,photo?64:192);
          const input=path.join(scratch,'input.'+ext);
          await fs.copyFile(file,input,constants.COPYFILE_EXCL);
          const args={input,dir:scratch,ext,tools,run};
          processingPhoto=photo;
          if(!photo)message='Camera Room could not verify a metadata-only MOV export.';
          const result=photo
            ?await room.regenerateMedia({...args,mode:'desynth-retouch',retouchModel:'qwen'},stop)
            :await room.processMedia({...args,mode:'metadata'});
          processingPhoto=false;
          if(photo)message='Camera Room could not verify the processed PNG returned by Qwen Q4.';
          if(result.ext!==master.toLowerCase()||result.file===input)throw Error();
          await keep(master,result.file);
        }
        if(photo&&!state.JPG){
          message='Camera Room kept the processed PNG. Retry to finish its JPEG copy.';
          await verify('PNG',staged('PNG'));
          const png=path.join(scratch,'verified.png');
          await fs.copyFile(staged('PNG'),png,constants.COPYFILE_EXCL);
          await keep('JPG',await room.cameraJpeg(png,scratch,tools,run));
        }
      }
      for(const type of formats){
        signal?.throwIfAborted();
        message='Could not save '+name(type)+' in READY. Check disk space and any existing file with that name.';
        await verify(type,staged(type));
        await room.saveReady({file:staged(type),filename:name(type),folder:ready});
        await verify(type,path.join(ready,name(type)));
      }
      message='Saved in READY. Google Drive delivery is pending. Check Camera Room’s Drive connection and private done folder, then retry.';
      const config=JSON.parse(await fs.readFile(path.join(root,'drive-destination.json'),'utf8'));
      const account=config.account.trim().toLowerCase(),accountHash=digest(account);
      if(state.accountHash&&state.accountHash!==accountHash)throw Error();
      const google=room.drive({root,account});
      if(!state.accountHash)await checkpoint({accountHash});
      const pinned=await google.knownDoneFolder();
      if(!pinned||pinned.name!=='done'||state.folderId&&state.folderId!==pinned.id)throw Error();
      if(!state.folderId)await checkpoint({folderId:pinned.id});
      const folder=await google.ensureDoneFolder();
      if(folder.name!=='done'||folder.id!==pinned.id)throw Error();
      for(const type of formats){
        signal?.throwIfAborted();
        if(state[type].uploaded)continue;
        // Persist the Google ID before sending bytes. A retry after a lost
        // response verifies the very same remote object instead of duplicating it.
        if(!state[type].id)await checkpoint({[type]:{...state[type],id:await google.allocateId()}});
        signal?.throwIfAborted();
        const {id,sha256}=state[type],filename=name(type);
        const receipt=await google.deliver({id,folderId:folder.id,file:staged(type),filename,mimeType:mime[type],
          sourceId:digest(filename+'\0'+sha256)});
        if(receipt.id!==id||receipt.name!==filename)throw Error();
        await checkpoint({[type]:{...state[type],uploaded:true}});
      }
      return {filenames:formats.map(name)};
    }catch(error){
      if(photo&&!state.PNG&&(signal?.reason?.name==='TimeoutError'||stop?.reason?.name==='TimeoutError'||error?.name==='TimeoutError'))
        message='The local Camera Room photo export timed out. Retry to resume.';
      else if(signal?.aborted)message='Camera Room export interrupted. Retry to resume.';
      else if(processingPhoto)message=photoError(error);
      throw Object.assign(Error(message),{publicMessage:message});
    }finally{
      if(scratch&&path.dirname(scratch)===workDir&&path.basename(scratch).startsWith('camera-'))
        await fs.rm(scratch,{recursive:true,force:true,maxRetries:2}).catch(()=>{});
    }
  };
}
module.exports={createCameraRoom,revealExport,configured};
