'use strict';
// npm run portable -- <optional-output-directory>
// Build from source, the public lockfile and a pinned Node runtime only.
// Never copy an existing installation, user data or the build machine's
// node_modules. No installer, admin rights or package manager on target PCs.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),version=require('../package.json').version;
const output=path.resolve(process.argv[2]||path.join(root,'../api-central-studio-release'));
const nodeVersion='v26.14.0',name='API Central Studio';
const archive='API-Central-Studio-v'+version+'-windows-x64.zip';
const sha=b=>createHash('sha256').update(b).digest('hex');
const must=(condition,message)=>{if(!condition)throw Error(message)};
const nodeFiles=[
  // https://nodejs.org/dist/v26.14.0/SHASUMS256.txt
  ['node.exe','https://nodejs.org/dist/'+nodeVersion+'/win-x64/node.exe',
    '14c768f33959dd5678c37be4d8c31784f6821dedd3b7fe49831858d6d1345623'],
  ['LICENSE-node-'+nodeVersion+'.txt','https://raw.githubusercontent.com/nodejs/node/'+nodeVersion+'/LICENSE',
    '8e603aa87c70d36e497004f0dec63111511cb61b7d65ace12e10ea791599286c']
];
async function runtime(target){
  fs.mkdirSync(target);
  for(const [filename,url,digest] of nodeFiles){
    const local=filename==='node.exe'?process.execPath:path.join(output,'cache',filename);
    let bytes;
    if(fs.existsSync(local)&&fs.lstatSync(local).isFile())bytes=fs.readFileSync(local);
    if(!bytes||sha(bytes)!==digest){
      const result=await fetch(url,{signal:AbortSignal.timeout(180000)});
      must(result.ok,'Cannot fetch the pinned Node distribution');
      bytes=Buffer.from(await result.arrayBuffer());
    }
    must(sha(bytes)===digest,'Node distribution failed verification for '+filename);
    fs.writeFileSync(path.join(target,filename),bytes,{flag:'wx'});
  }
}
function install(studio){
  const lock=require('../package-lock.json');
  for(const [key,info] of Object.entries(lock.packages)){
    if(key)must(/^https:\/\/registry\.npmjs\.org\//.test(info.resolved)&&info.integrity?.startsWith('sha512-'),
      'Package has no pinned registry artifact. Review '+key);
  }
  must(process.env.npm_execpath,'Build using npm run portable');
  execFileSync(process.execPath,[process.env.npm_execpath,'ci','--omit=dev','--no-audit','--no-fund','--ignore-scripts','--prefer-offline'],
    {cwd:studio,windowsHide:true,stdio:'inherit'});
  // SDK documentation for programming agents is not application content.
  for(const file of ['AGENTS.md','llms-full.txt','llms.txt'])
    fs.rmSync(path.join(studio,'node_modules','@sogni-ai','sogni-client',file),{force:true});
  const report=Object.entries(lock.packages).filter(([key,v])=>key&&!v.dev).map(([key,v])=>
    [key.split('node_modules/').at(-1),v.version,v.license,v.resolved].join('  '));
  fs.writeFileSync(path.join(studio,'DEPENDENCIES.txt'),report.join('\r\n')+'\r\n');
}
function copy(studio,relative){
  const file=path.join(root,relative),target=path.join(studio,relative);
  must(fs.lstatSync(file).isFile()&&fs.realpathSync.native(file).toLowerCase()===file.toLowerCase(),
    'Expected a project file at '+relative);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
}
async function main(){
  must(process.platform==='win32','Windows x64 build host required.');
  const relative=path.relative(root,output);
  must(path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep),'Choose a release folder outside the repository.');
  fs.mkdirSync(output,{recursive:true});
  const staging=fs.mkdtempSync(path.join(output,'stage-')),studio=path.join(staging,name);
  const tar=path.join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe');
  try{
    fs.mkdirSync(studio);
    for(const file of [
      'Start API Central Studio.cmd','Stop API Central Studio.cmd','Pair iPhone.cmd',
      'package.json','package-lock.json','README.md','docs/MCP.md','docs/Share.md','THIRD_PARTY.md',
      'apipod-catalog.json','gengen-models.json','gengen-rates.json','sogni-catalog.json','wan-pricing.json'
    ])copy(studio,file);
    for(const file of ['LICENSE','LICENSE.md','API Central.ico'])
      if(fs.existsSync(path.join(root,file)))copy(studio,file);
    for(const file of fs.readdirSync(root))
      if(/^[a-z][a-z0-9-]+\.cjs$/.test(file)&&file!=='test.cjs')copy(studio,file);
    for(const file of fs.readdirSync(path.join(root,'public')))
      if(/^(?:[\w.-]+\.(?:html|js|css|svg|ttf)|studio\.webmanifest|studio-(?:180|192|512)\.png|scene\d\.jpg|[\w-]+-license\.txt)$/.test(file))copy(studio,'public/'+file);
    await runtime(path.join(studio,'runtime'));
    install(studio);
    const node=path.join(studio,'runtime','node.exe');
    execFileSync(node,['-e',"require('qrcode-generator');require('@sogni-ai/sogni-client');require('./server.cjs');require('./reference-ai.cjs')"],
      {cwd:studio,windowsHide:true,timeout:30000,env:{...process.env,NODE_PATH:'',LOCALAPPDATA:path.join(staging,'test-profile')}});
    must(fs.existsSync(path.join(studio,'reference-mcp.cjs')),'MCP server absent');
    const zip=path.join(staging,archive);
    execFileSync(tar,['-a','-cf',zip,'-C',staging,name],{windowsHide:true});
    const hash=sha(fs.readFileSync(zip));
    fs.renameSync(zip,path.join(output,archive));
    fs.writeFileSync(path.join(output,archive+'.sha256'),hash+'  '+archive+'\n');
    console.log(path.join(output,archive)+'\nSHA256 '+hash);
  }finally{
    const checked=fs.realpathSync.native(staging);
    if(path.dirname(checked)===fs.realpathSync.native(output)&&/^stage-[a-z0-9]{6}$/i.test(path.basename(checked)))
      fs.rmSync(checked,{recursive:true,force:true,maxRetries:3});
  }
}
main().catch(err=>{console.error(err.message);process.exitCode=1});
