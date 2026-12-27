'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {createSession,savedLibrary}=require('./reference-mcp.cjs');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBgAnkBk8AAAAASUVORK5CYII=';
const prefix='io.modelcontextprotocol/',meta={
  [prefix+'protocolVersion']:'2026-07-28',
  [prefix+'clientInfo']:{name:'test',version:'1'},
  [prefix+'clientCapabilities']:{sampling:{}}
};
const request=(id,method,params={})=>({jsonrpc:'2.0',method,id,params});
const hello=(capabilities={})=>request(1,'initialize',{protocolVersion:'2025-11-25',capabilities,clientInfo:{name:'fixture',version:'1'}});
const analyze=(id,args,extra={})=>request(id,'tools/call',{name:'analyze_reference',arguments:args,...extra});
const sample={role:'assistant',model:'demo',content:{type:'text',text:'A bright studio with a tall window.'}};
function session(options={}){
  const messages=[],calls=[];
  const rpc=createSession({ai:{analyze:async input=>{calls.push(input);return {text:sample.content.text}}},
    write:x=>messages.push(x),...options});
  return {messages,calls,send:rpc.receive,close:rpc.close}
}
test('stdio only emits JSON-RPC and handles a malformed line without leaking its contents',()=>{
  const transcript=[
    '{this is private',
    JSON.stringify(hello()),JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),
    JSON.stringify(request(2,'tools/list')),JSON.stringify(request(3,'ping')),
    JSON.stringify(request(4,'tools/call',{name:'compose_scene_prompt',arguments:{mode:'exact',description:'Quiet café.'}}))
  ].join('\n')+'\n';
  const {status,stdout,stderr}=spawnSync(process.execPath,[path.join(__dirname,'reference-mcp.cjs')],{
    windowsHide:true,input:transcript,encoding:'utf8',timeout:8000
  });
  assert.equal(status,0);assert.equal(stderr,'');
  assert.doesNotMatch(stdout,/this is private/);
  const lines=stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s));
  assert.equal(lines[0].error.code,-32700);
  assert.equal(lines[1].result.protocolVersion,'2025-11-25');
  assert.deepEqual(lines[2].result.tools.map(t=>t.name),['analyze_reference','compose_scene_prompt']);
  assert.deepEqual(lines[3].result,{});
  assert.match(lines[4].result.content[0].text,/same background.*Quiet café/s)
});
test('legacy host sampling returns only text and never falls back to the paid provider',async()=>{
  const {messages,calls,send}=session();
  await send(hello({sampling:{}}));
  const work=send(analyze(2,{image,role:'scene',engine:'host'}));
  const ask=messages.at(-1);
  assert.equal(ask.method,'sampling/createMessage');
  assert.equal(ask.params.messages[0].content.data,image.split(',')[1]);
  assert.equal(ask.params.messages[0].content.mimeType,'image/png');
  assert.ok(!ask.params.tools&&!ask.params.includeContext);
  await send({jsonrpc:'2.0',id:ask.id,result:sample});await work;
  assert.deepEqual(messages.at(-1).result.content,[sample.content]);
  const retry=send(analyze(3,{image,role:'scene',engine:'host'}));
  await send({jsonrpc:'2.0',id:messages.at(-1).id,error:{code:-1,message:'rejected'}});await retry;
  assert.equal(messages.at(-1).result.isError,true);
  assert.equal(calls.length,0)
});
test('host sampling requires capability and an associated request, and cancellation stops the response',async()=>{
  const {messages,calls,send}=session();
  await send(hello());
  await send(analyze(4,{image,role:'scene',engine:'host'}));
  assert.equal(messages.at(-1).result.isError,true);
  assert.equal(calls.length,0);
  const other=session();
  await other.send(hello({sampling:{}}));
  const pending=other.send(analyze(10,{image,role:'outfit',engine:'host'}));
  await other.send({jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:10}});await pending;
  assert.equal(other.messages.length,2);
  assert.equal(other.calls.length,0)
});
test('modern discovery and input-required sampling work without an initialization handshake',async()=>{
  const {messages,calls,send}=session();
  await send(request(1,'server/discover',{_meta:meta}));
  assert.equal(messages.at(-1).result.resultType,'complete');
  assert.ok(messages.at(-1).result.supportedVersions.includes('2026-07-28'));
  await send(request(2,'tools/list',{_meta:{...meta,[prefix+'protocolVersion']:'2000-01-01'}}));
  assert.equal(messages.at(-1).error.code,-32022);
  const args={image,role:'scene',engine:'host',mode:'free'};
  await send(analyze(3,args,{_meta:meta}));
  assert.equal(messages.at(-1).result.resultType,'input_required');
  assert.match(messages.at(-1).result.inputRequests.vision.params.systemPrompt,/different setting/);
  await send(analyze(4,args,{_meta:meta,inputResponses:{vision:sample}}));
  assert.equal(messages.at(-1).result.resultType,'complete');
  assert.deepEqual(messages.at(-1).result.content,[sample.content]);
  assert.equal(calls.length,0)
});
test('configured direct mode rejects unlisted properties and library access by default',async()=>{
  const {messages,calls,send}=session();
  await send(hello());
  for(const args of [{image,role:'scene',endpoint:'https://elsewhere.test'},{libraryId:'123',role:'scene'},{path:'test'}]){
    await send(analyze(2,args));
    assert.equal(messages.at(-1).error.code,-32602)
  }
  await send(request(3,'tools/call',{name:'list_references'}));
  assert.equal(messages.at(-1).error.code,-32602);
  await send(analyze(4,{image,role:'scene'}));
  assert.equal(calls.length,1);
  assert.equal(calls[0].image,image);
  assert.equal(messages.at(-1).result.isError,false)
});
test('explicit library mode limits reads to the requested role, gallery record and verified file',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'studio-mcp-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const directory=path.join(base,'character-library-v1');
  fs.mkdirSync(directory);
  const bytes=Buffer.from(image.split(',')[1],'base64'),hash=createHash('sha256').update(bytes).digest('hex');
  const file=path.join(directory,hash+'.blob');
  fs.writeFileSync(file,bytes);
  fs.writeFileSync(path.join(directory,'library.json'),JSON.stringify({
    people:[],scene:[{id:'blue',name:'Blue',text:'private notes',files:[{hash,name:'test.png'}]}],
    outfit:[
      {id:'base',name:'Base',text:'private notes',files:[{hash,name:'test.png'}]},
      {id:'accessory_1',name:'Ring',text:'private notes',files:[{hash,name:'test.png'}]}
    ],version:'test',missing:[]
  }));
  const {messages,calls,send}=session({library:savedLibrary(base)});
  await send(hello());
  await send(request(2,'tools/call',{name:'list_references'}));
  assert.deepEqual(JSON.parse(messages.at(-1).result.content[0].text),[
    {role:'scene',id:'blue',name:'Blue',count:1},
    {role:'outfit',id:'base',name:'Base',count:1},
    {role:'accessory',id:'accessory_1',name:'Ring',count:1}
  ]);
  const input={role:'scene',libraryId:'blue'};
  await send(analyze(3,input));
  assert.equal(calls[0].image,image);
  await send(analyze(6,{role:'accessory',libraryId:'accessory_1'}));
  assert.equal(calls[1].image,image);
  assert.equal(calls[1].role,'accessory');
  for(const arg of [{...input,index:0},{...input,role:'people'},{...input,libraryId:'../invalid'},{...input,image},
    {role:'outfit',libraryId:'accessory_1'},{role:'accessory',libraryId:'base'}]){
    await send(analyze(4,arg));assert.equal(messages.at(-1).result.isError,true)
  }
  fs.writeFileSync(file,'file changed');
  await send(analyze(5,input));assert.equal(messages.at(-1).result.isError,true);
  assert.equal(calls.length,2)
});
