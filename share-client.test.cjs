'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {getLink,sharedInput,shortcutInput,shortcutPrompt}=require('./public/share.js');

test('the AI shortcut description uses the exact browser prefix for each language',()=>{
  const marker='f'.repeat(32),prefix='https://studio.example.test:10000/#share='+marker+'&url=';
  const url='https://pin.it/Example';
  for(const lang of ['en','pt-BR','es']){
    const prompt=shortcutPrompt(prefix,lang);
    assert.equal(prompt.split(prefix).length,2);
    const dest=new URL(prompt.split('"')[1]+encodeURIComponent(url));
    assert.deepEqual(shortcutInput(dest.hash,marker),{url,trusted:true});
    assert.equal(dest.search,'');
    assert.ok(!prompt.includes('/pair'));
  }
});

test('only this browser’s own shortcut can start a download without the Import button',()=>{
  const marker='a'.repeat(32),url='https://pin.it/Abc123';
  const hash='#share='+marker+'&url=Veja+isso+'+encodeURIComponent(url);
  assert.deepEqual(shortcutInput(hash,marker),{url,trusted:true});
  assert.deepEqual(shortcutInput(hash,'b'.repeat(32)),{url,trusted:false});
  assert.deepEqual(shortcutInput('#share='+url,''),{url,trusted:false});
  assert.equal(shortcutInput('#iphone-shortcut',marker),null);
});

test('a share sheet can send a URL or an encoded caption, discarding account tracking parameters',()=>{
  const link='https://www.instagram.com/reel/exAm_ple-1/';
  const caption='Olha só!\n('+link+'?igsh=tracker#part).';
  assert.equal(sharedInput('#share='+encodeURIComponent(caption)),link);
  assert.equal(sharedInput('#share='+link),link);
  assert.equal(getLink('https://example.org/ first https://instagram.com/share/reel/a1B2/!'),'https://instagram.com/share/reel/a1B2/');
  assert.equal(getLink('https://www.instagram.com/name.2/reel/item/'),'https://www.instagram.com/name.2/reel/item/');
});
test('an iPhone shortcut can receive an already escaped post and still verifies its marker',()=>{
  const marker='a'.repeat(32),url='https://www.instagram.com/reel/Ab_c9/';
  const hash='#share='+marker+'&url='+encodeURIComponent(encodeURIComponent(url+'?igsh=private'));
  assert.deepEqual(shortcutInput(hash,marker),{url,trusted:true});
  assert.deepEqual(shortcutInput(hash,'b'.repeat(32)),{url,trusted:false});
  assert.equal(sharedInput('#share='+marker+'&url='+encodeURIComponent(encodeURIComponent('https://example.org/x'))),'');
});
test('iPhone shares support rich text captions, escaped slashes and partial URL encoding',()=>{
  const marker='2'.repeat(32),prefix='#share='+marker+'&url=';
  const url='https://www.instagram.com/reel/Test_12-3/';
  for(const value of [
    'Reel de test\n'+url.slice(8)+'?igsh=private',
    'Share: “'+url+'”',
    '\u200e'+url+'\u200f',
    url.replaceAll('/','\\/'),
    url.replace(':','%3A'),
    url.replaceAll('/','%2F'),
    '50% off '+encodeURIComponent(url+'?igsh=private')
  ]){
    const hash=prefix+encodeURIComponent(value);
    assert.deepEqual(shortcutInput(hash,marker),{url,trusted:true});
    assert.deepEqual(shortcutInput(hash,'3'.repeat(32)),{url,trusted:false});
  }
  assert.equal(sharedInput(prefix+'100% sale '+encodeURIComponent(url)),url);
  assert.equal(sharedInput(prefix+encodeURIComponent('Veja pin.it/Abc-1')),'https://pin.it/Abc-1');
  assert.equal(sharedInput(prefix+encodeURIComponent('br.pinterest.com/pin/1234/')),'https://br.pinterest.com/pin/1234/');
});
test('a failed iOS handoff reports just the reason, without keeping the shortcut payload',()=>{
  const marker='2'.repeat(32),prefix='#share='+marker+'&url=';
  for(const [text,issue] of [['','empty'],[' \n','empty'],['Reel de example · instagram.com','noLink'],
    ['URL Encoded Text','noLink'],['https://www.instagram.com/','unsupported'],['https://example.com/','unsupported']]){
    assert.deepEqual(shortcutInput(prefix+encodeURIComponent(text),marker),{url:'',issue,trusted:true});
  }
  for(const text of ['http://instagram.com/reel/fake','https://other.example/instagram.com/reel/fake',
    'alice@pin.it/example','https://instagram.com.evil.org/reel/example','file:///instagram.com/reel/fake',
    'https://www.instagram.com/reel/'+'x'.repeat(81),'evil.instagram.com/reel/fake','http://pin.it/test']){
    assert.equal(sharedInput(prefix+encodeURIComponent(text)),'')
  }
});
test('the two-action shortcut uses the typed input directly and all share messages have translations',()=>{
  const prompt=shortcutPrompt('https://studio.example/#share=');
  assert.match(prompt,/Stop and Respond.*In Text.*Shortcut Input.*type to URL.*Open URLs/);
  const vm=require('node:vm'),fs=require('node:fs');
  const labels=new Set();
  vm.runInNewContext(fs.readFileSync(require.resolve('./public/i18n-share.js'),'utf8'),{
    CharacterI18n:{add(rows){for(const [en,pt,es] of rows){assert.ok(en&&pt&&es);labels.add(en)}}}
  });
  for(const msg of [...Object.values(require('./public/share.js').messages),'Copy shortcut fix'])assert.ok(labels.has(msg),msg)
});
test('a single URL magic variable is passed directly, with no encoding action or tracking',()=>{
  const marker='b'.repeat(32),link='https://www.instagram.com/reel/Abc012_-/';
  const raw=new URL('https://studio.example/#share='+marker+'&url='+link+'?evlk=example==&igsh=private');
  assert.deepEqual(shortcutInput(raw.hash,marker),{url:link,trusted:true});
  assert.deepEqual(shortcutInput('#share='+marker+'&url=',marker),{url:'',issue:'empty',trusted:true});
});
test('both short and regional Pinterest links work with mixed caption text',()=>{
  for(const url of ['https://pin.it/Ab-z_1','https://br.pinterest.com/pin/12345/sent/','https://www.pinterest.com.mx/pin/ejemplo--456/']){
    assert.equal(sharedInput('#share='+encodeURIComponent('¡Mira! '+url+'?share=tracking\nhttps://pin.it/another')),url);
  }
});
test('unsupported links are ignored with no arbitrary navigation, second decoding or login information',()=>{
  for(const value of ['',null,'javascript:alert(1)','http://pin.it/abc','https://pin.it:80/foo','https://user@pin.it/something',
    'https://www.instagram.com.evil.invalid/reel/test','https://instagram.com/login','https://www.pinterest.com/pin/slug',
    'https://instagram.com/reel/a/comment','https://pin.it/foo/bar','https://127.0.0.1/pin/123/','A'.repeat(16385)+' https://pin.it/abc']){
    assert.equal(getLink(value),'');
  }
  assert.equal(sharedInput('#foo'),null);
  assert.equal(sharedInput('#share=%EF%XY'),'');
  assert.equal(sharedInput('#share='+encodeURIComponent(encodeURIComponent('https://pin.it/a'))),'');
  assert.equal(sharedInput('#share='+'a'.repeat(16385)),'');
});
