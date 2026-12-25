'use strict';
const fs=require('node:fs'),path=require('node:path');
const port=43917,origin='http://127.0.0.1:'+port,app='api-central-studio';
const base=process.env.LOCALAPPDATA || path.join(require('node:os').homedir(),'AppData','Local');
const folder='APICentralStudio';
const dataDirectory=path.join(base,folder);

// Start with an empty, per-user store. Never discover or import other apps'
// keys, files, generation queues or models, even when installed side by side.
function prepareLab(root=base){
  const lab=path.join(root,folder);
  fs.mkdirSync(root,{recursive:true});
  try{fs.mkdirSync(lab,{mode:0o700})}
  catch(err){
    if(err.code!=='EEXIST')throw err;
    if(!fs.lstatSync(lab).isDirectory())throw Error('API Central Studio needs a separate local data folder.');
  }
  return lab;
}
module.exports={port,origin,app,dataDirectory,prepareLab};
