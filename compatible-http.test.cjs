'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const dns=require('node:dns/promises'),https=require('node:https'),net=require('node:net');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const {normalizeBase,request}=require('./compatible-http.cjs');
const base='https://api.example.test/v1',key='fixture-key-729';

// All DNS and TLS requests terminate at these local stubs.
function stub(t,{ips=['93.184.216.34'],status=200,content=['{"data":[]}'],headers={},failure}={}){
  const calls=[],names=[];
  t.mock.method(dns,'lookup',async(name,opts)=>{
    names.push(name);
    assert.equal(opts.all,true);
    return ips.map(address=>({address,family:net.isIP(address)}))
  });
  t.mock.method(https,'request',(opts,cb)=>{
    const client=new EventEmitter();
    client.end=bytes=>{
      calls.push({opts,bytes});
      if(failure)return client.emit('error',failure);
      const res=Readable.from(content.map(item=>Buffer.from(item)));
      res.headers=headers;res.statusCode=status;
      cb(res)
    };
    return client
  });
  return {calls,names}
}
test('normalizes HTTPS bases without credentials, query, alternate port or local names',()=>{
  assert.equal(normalizeBase('  HTTPS://Api.Example.TEST:443/v1/// '),base);
  assert.equal(normalizeBase('https://api.example.test/'),'https://api.example.test');
  for(const invalid of ['http://example.test','https://server','https://localhost','https://api.test.local',
    'https://api.internal','https://user:pass@api.example.test','https://@api.example.test',
    'https://api.example.test:8443','https://127.0.0.1','https://2130706433','https://[::1]',
    base+'?key=fixture',base+'?',base+'#fragment',base+'/../private',base+'/%2e%2e/api',base+'\\test'])
    assert.throws(()=>normalizeBase(invalid),/HTTPS|API base URL/)
});
test('every DNS answer must be public and a configured key cannot switch origin',async t=>{
  const ips=[],{calls,names}=stub(t,{ips});
  await assert.rejects(request('https://other.example.test/v1',{base,key}),/configured provider/);
  await assert.rejects(request(base,{key:key+'\r\nX-Secret: true'}),/API key/);
  await assert.rejects(request(base,{key,auth:'cookie'}),/authentication/);
  assert.equal(names.length,0);
  for(const address of ['0.0.0.0','10.1.2.3','100.64.0.2','127.0.0.1','169.254.169.254',
    '168.63.129.16','172.17.0.1','192.168.1.1','192.0.2.1','198.18.1.1','224.0.0.1',
    '::','::1','::ffff:127.0.0.1','fe80::1','fd00::1','64:ff9b::a00:1','2001:db8::3',
    '2002:7f00:0001::','2001::127:1','::ffff:10.0.0.1']){
    ips.splice(0,ips.length,'93.184.216.34',address);
    await assert.rejects(request(base,{key}),/public internet/,address)
  }
  assert.equal(calls.length,0)
});
test('pins one vetted address per request while preserving TLS identity, path and key header',async t=>{
  const {calls,names}=stub(t,{ips:['2606:4700:4700::1111']});
  for(const [auth,field,value] of [['bearer','Authorization','Bearer '+key],['key','Authorization','Key '+key],
    ['x-api-key','x-api-key',key],['api-key','api-key',key]]){
    assert.deepEqual(await request(base+'/models?cursor=2',{key,auth,base}),{data:[]});
    const {opts}=calls.at(-1);
    assert.equal(opts.hostname,'2606:4700:4700::1111');assert.equal(opts.family,6);
    assert.equal(opts.servername,'api.example.test');assert.equal(opts.headers.Host,'api.example.test');
    assert.equal(opts.path,'/v1/models?cursor=2');assert.equal(opts.port,443);
    assert.equal(opts.headers[field],value);assert.equal(opts.rejectUnauthorized,true);assert.equal(opts.agent,false)
  }
  assert.deepEqual(names,Array(4).fill('api.example.test.'))
});
test('only the direct Claude Messages endpoint gets the Anthropic API revision',async t=>{
  const {calls}=stub(t);
  for(const url of ['https://api.anthropic.com/v1/messages',base+'/messages'])
    await request(url,{method:'POST',auth:'x-api-key',key,body:{}});
  assert.equal(calls[0].opts.headers['anthropic-version'],'2026-10-21');
  assert.equal(calls[1].opts.headers['anthropic-version'],undefined);
});
test('the request deadline covers DNS resolution and no late request is sent',async t=>{
  t.mock.method(dns,'lookup',()=>new Promise(resolve=>{
    setTimeout(()=>resolve([{address:'93.184.216.34',family:4}]),30)
  }));
  const client=t.mock.method(https,'request',()=>assert.fail('TLS should never start'));
  await assert.rejects(request(base,{key,timeoutMs:5}),/timed out/);
  assert.equal(client.mock.callCount(),0)
});
test('JSON and multipart bodies have matching content lengths and generated boundaries',async t=>{
  const {calls}=stub(t);
  const body={prompt:'Soleil 🌥️',model:'test-model'};
  await request(base+'/images/generations',{key,method:'POST',body});
  const one=calls[0];assert.deepEqual(JSON.parse(one.bytes.toString()),body);
  assert.equal(one.opts.headers['Content-Type'],'application/json');
  assert.equal(one.opts.headers['Content-Length'],one.bytes.length);
  const data=new FormData();data.append('image',new Blob(['bytes'],{type:'image/png'}),'photo.png');
  await request(base+'/images/edits',{key,method:'POST',body:data});
  const two=calls[1],type=two.opts.headers['Content-Type'];
  assert.match(type,/^multipart\/form-data; boundary=/);
  assert.ok(two.bytes.toString().startsWith('--'+type.split('boundary=')[1]));
  assert.match(two.bytes.toString(),/filename="photo.png"/);assert.equal(two.opts.headers['Content-Length'],two.bytes.length)
});
test('redirects and provider errors return only status and local messages',async t=>{
  for(const status of [302,401,403,429,500]){
    const {calls}=stub(t,{status,headers:{location:'https://other.example.test/'},content:['private '+key]});
    await assert.rejects(request(base,{key}),e=>e.status===status&&!e.message.includes(key));
    assert.equal(calls.length,1);
    t.mock.restoreAll()
  }
  stub(t,{failure:Error('failed with '+key)});
  await assert.rejects(request(base,{key}),e=>!e.message.includes(key))
});
test('JSON and binary response limits apply with and without Content-Length',async t=>{
  for(const headers of [{'content-length':'100'},{}]){
    stub(t,{headers,content:['1234','5678']});
    await assert.rejects(request(base,{maxBytes:6}),/size limit/);
    await assert.rejects(async()=>{const res=await request(base,{format:'media',maxBytes:6});await res.arrayBuffer()},/size limit/);
    t.mock.restoreAll()
  }
});
test('binary output is a Web Response and signed external links carry no key',async t=>{
  const {calls}=stub(t,{headers:{'content-type':'image/png','content-length':'8'},content:['1234','5678']});
  const res=await request('https://static.example.test/photo.png?signature=stub',{format:'media'});
  assert.ok(res instanceof Response);assert.equal(res.status,200);
  assert.equal(res.headers.get('content-length'),'8');assert.equal(res.headers.get('content-type'),'image/png');
  assert.equal(await res.text(),'12345678');
  assert.deepEqual(Object.keys(calls[0].opts.headers).sort(),['Accept','Accept-Encoding','Host'])
});
test('successful JSON responses that reflect a secret or contain malformed JSON fail safely',async t=>{
  for(const text of ['{"name":"'+key+'"}','{"'+key+'":1}','<html>'+key+'</html>']){
    stub(t,{content:[text]});
    await assert.rejects(request(base,{key}),e=>/JSON/.test(e.message)&&!e.message.includes(key));
    t.mock.restoreAll()
  }
});
