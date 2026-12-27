'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),pod=require('./apipod.cjs');
const prefs=require('./public/model-preferences.js'),order=require('./public/reference-order.js');
const catalog=require('./apipod-catalog.json');
function example(m){
 return {...prefs.resolve({},m),model:m.id,prompt:m.promptMax?'A still lake':'',
 refs:m.modes[0].roles.filter(t=>!/^happywan(-prime)?$/.test(m.id)||!['firstFrame','lastFrame'].includes(t.id)).map(t=>({url:'https://example.org/'+t.id,kind:t.kind,role:t.id,seconds:4}))}
}
test('Every APIPod entry has a distinct ID and a buildable request using form controls',()=>{
 assert.deepEqual(['video','image','text'].map(k=>pod.models.filter(m=>m.output===k).length),[161,44,35]);
 assert.equal(new Set(pod.models.map(m=>m.id)).size,catalog.length);
 for(const m of pod.models){
   const row=catalog.find(x=>x.id===m.id),b=pod.build(example(m));
   assert.equal(b.model,m.id);
   if(m.output==='text'){assert.ok(b.messages.length);continue}
   for(const field of Object.keys(b))assert.ok(row.schema.properties[field],m.id+' unknown '+field);
   for(const field of row.schema.required||[])assert.ok(field in b,m.id+' missing '+field);
 }
});
test('Default Wan sends native numbered references with correct media and no unsupported flags',()=>{
 const m=pod.models[0],i=example(m);assert.equal(m.id,'wan3.0-spicy-r2v');assert.equal(m.nativeTags,true);
 i.prompt=order.convert('@image_1, @video_1, @audio_1',true).prompt;
 i.options.nsfw_checker=true;
 const b=pod.build(i);
 assert.equal(b.prompt,'@Image1, @Video1, @Audio1');
 assert.deepEqual(b.image_urls,['https://example.org/referenceImages']);
 assert.deepEqual(b.video_urls,['https://example.org/referenceVideos']);
 assert.deepEqual(b.audio_urls,['https://example.org/referenceAudios']);
 assert.equal(b.resolution,'1080P');assert.equal(b.duration,5);assert.equal(b.generate_audio,true);
 assert.ok(!('nsfw_checker' in b));
 assert.throws(()=>pod.build({...i,refs:[]}),/reference/);
 assert.throws(()=>pod.build({...i,prompt:'@Video2'}),/Missing/);
 assert.throws(()=>pod.build({...i,documentUrl:'https://example.org/a',pageUrl:'https://example.org/b'}),/Choose one/);
 assert.throws(()=>pod.build({...i,refs:i.refs.map(r=>({...r,seconds:16}))}),/15 seconds/);
});
test('Reordering native tags preserves the files referenced by the prompt',()=>{
 const m=pod.models[0],i=example(m);
 i.refs.push({...i.refs.find(r=>r.kind==='image'),url:'https://example.org/second'});
 const moved=order.move(i.refs,'@Image1 and @Image2 with @Video1',3,0,true);
 const b=pod.build({...i,...moved});
 assert.equal(b.prompt,'@Image2 and @Image1 with @Video1');assert.equal(b.image_urls[0],'https://example.org/second')
});


