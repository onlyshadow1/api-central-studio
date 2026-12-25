'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const dns=require('node:dns/promises'),https=require('node:https');
const zlib=require('node:zlib');
const {Readable}=require('node:stream'),{EventEmitter}=require('node:events');
const {resolveVideo}=require('./share-video.cjs');

const ig='https://www.instagram.com/reel/Example_1/',pin='https://br.pinterest.com/pin/123456789/';
const igMp4='https://scontent.cdninstagram.com/v/clip.mp4',pinMp4='https://v1.pinimg.com/video/720p/clip.mp4';
function box(type,...parts){
  const body=Buffer.concat(parts),header=Buffer.alloc(8);
  header.writeUInt32BE(body.length+8);header.write(type,4);
  return Buffer.concat([header,body])
}
function movie(handler='vide'){
  return Buffer.concat([box('ftyp',Buffer.from('isom0000')),
    box('moov',box('trak',box('mdia',box('hdlr',Buffer.alloc(8),Buffer.from(handler))))),
    box('mdat',Buffer.alloc(30))])
}
const html=body=>({body,mime:'text/html; charset=utf-8'});
const mp4={mime:'video/mp4',body:movie()};
const redirect=location=>({status:302,headers:{location}});
const meta=u=>html('<meta content="'+u+'" property="og:video">');
const json=data=>html('<script type="application/json">'+JSON.stringify(data)+'</script>');
// No browser, live social media, provider key, real DNS or network required.
function stub(t,...steps){
  const calls=[],lookups=[];
  t.mock.method(dns,'lookup',async (name,options)=>{
    lookups.push({name,options});
    return steps[calls.length]?.answers||[{address:'93.184.216.34',family:4}]
  });
  t.mock.method(https,'request',(opts,cb)=>{
    const req=new EventEmitter();
    req.end=()=>{
      const step=steps[calls.length];calls.push(opts);
      if(!step||step.failure)return req.emit('error',step?.failure||new Error('Unexpected HTTP request'));
      const res=Readable.from([Buffer.from(step.body||'')]);
      res.headers={'content-type':step.mime,...step.headers};
      res.statusCode=step.status||200;
      cb(res)
    };
    return req
  });
  return {calls,lookups}
}
test('shared Instagram reel follows same-platform public redirects without forwarding source tracking or cookies',async t=>{
  const {calls,lookups}=stub(t,redirect(ig+'?igsh=private'),html(
    '<META CONTENT="'+igMp4+'?a=1&amp;b=2" property="og:video:secure_url">'),
  redirect('https://video.xx.fbcdn.net/clip.mp4?version=1'),mp4);
  const result=await resolveVideo('https://www.instagram.com/share/reel/abc123/?igsh=private#section');
  assert.deepEqual(result,{bytes:mp4.body,type:'video/mp4',name:'instagram-reel.mp4'});
  assert.deepEqual(calls.map(c=>c.path),['/share/reel/abc123/','/reel/Example_1/','/v/clip.mp4?a=1&b=2','/clip.mp4?version=1']);
  assert.equal(lookups.length,4);
  for(const [i,opt] of calls.entries()){
    assert.deepEqual(lookups[i],{name:opt.servername+'.',options:{all:true}});
    assert.equal(opt.hostname,'93.184.216.34');assert.equal(opt.headers.Host,opt.servername);
    assert.equal(opt.method,'GET');assert.equal(opt.rejectUnauthorized,true);assert.equal(opt.agent,false);
    assert.equal(opt.port,443);
    assert.equal(Object.keys(opt.headers).some(k=>/cookie|authorization|referer/i.test(k)),false)
  }
});
test('pin.it follows the matching public Pin, selects the highest width MP4 and ignores unrelated recommended Pins',async t=>{
  const {calls}=stub(t,{...redirect('https://api.pinterest.com/url_shortener/Ab2/redirect/?app=xx'),status:308},redirect(pin+'sent/?sender=test'),
    json({pins:[
      {id:'123456789',videos:{video_list:{
        V_HLS:{url:'https://v1.pinimg.com/video/master.m3u8',width:2160},
        V_360P:{url:'https://v1.pinimg.com/video/360.mp4',width:360},
        V_720P:{url:pinMp4,width:720}}}},
      {id:'987',videos:{video_list:{other:{width:4096,url:'https://v1.pinimg.com/other.mp4'}}}}]}),mp4);
  assert.equal((await resolveVideo('https://pin.it/Ab2')).name,'pinterest-pin.mp4');
  assert.deepEqual(calls.map(c=>c.path),['/Ab2','/url_shortener/Ab2/redirect/','/pin/123456789/','/video/720p/clip.mp4'])
});
test('short page canonical links and public VideoObject metadata resolve without JavaScript',async t=>{
  const {calls}=stub(t,html('<link rel="canonical" href="https://www.pinterest.com/pin/a-title--123456789/">'),
    html('<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'VideoObject',contentUrl:pinMp4}]})+'</script>'),mp4);
  assert.deepEqual((await resolveVideo('https://pin.it/Ab2')).bytes,mp4.body);
  assert.equal(calls.length,3)
});
test('compressed public pages use the same parser and cap the decompressed response',async t=>{
  const source=Buffer.from(meta(igMp4).body);
  const cases=[['gzip',zlib.gzipSync],['br',zlib.brotliCompressSync],['deflate',zlib.deflateSync]];
  const {calls}=stub(t,...cases.flatMap(([encoding,compress])=>[
    {...html(compress(source)),headers:{'content-encoding':encoding}},mp4
  ]),{...html(zlib.gzipSync(Buffer.concat([source,Buffer.alloc(6*1024**2)]))),headers:{'content-encoding':'gzip'}});
  for(const _ of cases)assert.deepEqual((await resolveVideo(ig)).bytes,mp4.body);
  await assert.rejects(resolveVideo(ig),{code:'unavailable'});
  assert.equal(calls.length,7)
});
test('unrelated recommendations, wrong canonical posts and ambiguous JSON-LD never become the source',async t=>{
  const ld=data=>html('<script type="application/ld+json">'+JSON.stringify(data)+'</script>');
  const video={'@type':'VideoObject',contentUrl:pinMp4};
  const cases=[
    ld({'@type':'ItemList',itemListElement:[video]}),ld([video,video]),
    ld({...video,url:'https://www.pinterest.com/pin/98765/'}),
    html('<link rel="canonical" href="https://www.pinterest.com/pin/98765/">'+meta(pinMp4).body),
    html('<video src="'+pinMp4+'"></video>'),json({id:'234',videos:{video_list:{HD:{url:pinMp4}}}})
  ];
  const {calls}=stub(t,...cases);
  for(const _ of cases)await assert.rejects(resolveVideo(pin),{code:'unavailable'});
  assert.equal(calls.length,cases.length)
});
test('public video with matching Instagram canonical can use its public player and post-specific video metadata',async t=>{
  const {calls}=stub(t,html('<meta property="og:type" content="video.other"><meta property="og:url" content="'+ig+'">'),
    json({items:[{code:'other',video_url:igMp4+'?other=1'},{shortcode:'Example_1',video_versions:[{url:igMp4}]}]}),mp4);
  assert.deepEqual((await resolveVideo(ig)).bytes,mp4.body);
  assert.deepEqual(calls.map(c=>c.path),['/reel/Example_1/','/reel/Example_1/embed/','/v/clip.mp4'])
});
test('a restricted Instagram landing page stops before an embed or unrelated download',async t=>{
  const {calls}=stub(t,html('<meta property="og:type" content="article"><meta property="og:image" content="cover.jpg">'+
    '<script type="application/json">{"notice":{"title":"Age-restricted content"}}</script>'+
    '<meta property="og:video" content="'+igMp4+'">'));
  await assert.rejects(resolveVideo(ig),{code:'restricted'});
  assert.equal(calls.length,1)
});
test('unsupported links fail before any DNS lookup',async t=>{
  const {lookups}=stub(t);
  for(const value of [null,{},'','http://pin.it/Ab2','https://evil.test/','https://instagram.com.attacker.test/reel/abc',
    'https://user@www.instagram.com/reel/abc/','https://www.instagram.com:9000/reel/abc/',
    'https://127.0.0.1/reel/abc/','https://www.instagram.com/accounts/login/','https://pin.it/abc/redirect',
    'https://www.pinterest.com/search/pins/?q=video','https://api.pinterest.com/url_shortener/a/redirect/','https://v1.pinimg.com/video/1.mp4']){
    await assert.rejects(resolveVideo(value),{code:'link'})
  }
  assert.equal(lookups.length,0)
});
test('invalid redirects, private posts and login pages stop before any alternative fetch',async t=>{
  const cases=[
    redirect('https://outside.example/path?sig=secret'),redirect('/accounts/login/?next=/'),redirect(pin),redirect(ig),
    redirect(ig.replace('Example_1','other')),redirect('https://127.0.0.1/'),{status:403},{status:429},
    html('<title>Login required</title><meta property="og:video" content="'+igMp4+'">'),
    html('<meta property="og:type" content="video"><link rel="canonical" href="https://instagram.com/p/wrong/">'),
    json({code:'unrelated',video_url:igMp4}),html('<script>let ignored="'+igMp4+'"</script>'),
    meta('https://evilcdninstagram.com/clip.mp4'),meta('https://scontent.cdninstagram.com.attacker.test/clip.mp4'),
    meta('https://v1.pinimg.com/clip.mp4'),meta('http://scontent.cdninstagram.com/clip.mp4'),
    meta('https://fixture:pwd@scontent.cdninstagram.com/clip.mp4'),meta('https://scontent.cdninstagram.com:123/clip.mp4'),
    meta('https://scontent.cdninstagram.com/video.m3u8?sig=secret')];
  const {calls}=stub(t,...cases);
  for(let i=0;i<cases.length;i++){
    await assert.rejects(resolveVideo(ig),e=>e.code==='unavailable'&&!e.message.includes('secret'));
    assert.equal(calls.length,i+1)
  }
});
test('every page and media hop requires all-public DNS and a safe CDN',async t=>{
  const mixed=[{address:'93.184.216.34',family:4},{address:'192.168.1.23',family:4}];
  const {calls}=stub(t,{answers:mixed});
  await assert.rejects(resolveVideo(ig),{code:'unavailable'});
  assert.equal(calls.length,0);
  const privateStep={...mp4,answers:[{address:'::1',family:6}]};
  t.mock.restoreAll();
  const second=stub(t,meta(igMp4),privateStep);
  await assert.rejects(resolveVideo(ig),{code:'unavailable'});
  assert.equal(second.calls.length,1);
  t.mock.restoreAll();
  const third=stub(t,meta(igMp4),redirect('https://127.0.0.1/share.mp4'));
  await assert.rejects(resolveVideo(ig),{code:'unavailable'});
  assert.equal(third.calls.length,2)
});
test('bounded downloads reject wrong MIME, truncated files, oversized content, audio-only and HTML disguised as video',async t=>{
  const cases=[
    [{...mp4,headers:{'content-length':String(100*1024**2+1)}},'size'],
    [{...mp4,headers:{'content-length':'1'}},'unavailable'],
    [{...mp4,mime:'text/html'},'unavailable'],[{...mp4,body:'<html>login</html>'},'unavailable'],
    [{...mp4,body:movie('soun')},'unavailable'],[{...mp4,body:movie().subarray(0,-1)},'unavailable'],
    [{...mp4,headers:{'content-encoding':'gzip'}},'unavailable'],
    [{failure:Object.assign(Error('private diagnostic'),{code:'ETIMEDOUT'})},'timeout']];
  stub(t,...cases.flatMap(([file])=>[meta(igMp4),file]));
  for(const [,code] of cases)await assert.rejects(resolveVideo(ig),e=>e.code===code&&!e.message.includes('private diagnostic'))
});
test('cancellation, concurrency and deadlines apply even during DNS lookup',async t=>{
  const dnsMock=t.mock.method(dns,'lookup',()=>new Promise(()=>{}));
  const a=new AbortController();
  const pending=[resolveVideo(ig,{signal:a.signal}),resolveVideo(pin,{signal:a.signal})];
  await assert.rejects(resolveVideo(ig),{code:'busy'});
  a.abort();
  for(const p of pending)await assert.rejects(p,{code:'timeout'});
  await assert.rejects(resolveVideo(ig,{signal:a.signal}),{code:'timeout'});
  assert.equal(dnsMock.mock.callCount(),2)
});
