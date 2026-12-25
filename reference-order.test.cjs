'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const ReferenceOrder = require('./public/reference-order.js');
const {move, remove, add, compact, repair, parse, convert, replace} = ReferenceOrder;

const role = {image:'referenceImages', video:'referenceVideos', audio:'referenceAudios', page:'page'};
function ref(kind, name) {
  return Object.freeze({kind, role:role[kind], name, url:'https://example.invalid/' + name});
}
const a = ref('image', 'first.jpg');
const b = ref('image', 'second.jpg');
const c = ref('image', 'third.jpg');
const v = ref('video', 'left.mp4');
const w = ref('video', 'right.mp4');
const sound = ref('audio', 'sound.wav');
const page = ref('page', 'setting');
const mixed = Object.freeze([a, v, b, sound, c, w, page]);

test('typed, spaced, hashed and written numbers identify the same ordered reference',()=>{
 const tokens=['@image1','#Image1','@ image 1','@ image one','#\tImAgE\u00a0One','@IMAGE_01','#image-one'];
 const prompt=tokens.join(', ');
 assert.deepEqual(parse(prompt),tokens.map(token=>({token,kind:'image',n:1})));
 for(const [format,label] of [[true,'@Image1'],['sogni','@image1'],[false,'@image_1']])
   assert.equal(convert(prompt,format).prompt,tokens.map(()=>label).join(', '));
 const other='Focus # VIDEO two. Then @ViDeO_1 to #audioOne and @image sixteen.';
 assert.equal(convert(other,true).prompt,'Focus @Video2. Then @Video1 to @Audio1 and @Image16.');
 for(const {token,offset} of parse(other,true))assert.equal(other.slice(offset,offset+token.length),token);
 assert.deepEqual(parse('@image_removed #audio zero'),[
   {token:'@image_removed',kind:'image',n:NaN},{token:'#audio zero',kind:'audio',n:0}
 ])
});

test('aliases only match complete marked references outside words, URLs and email addresses',()=>{
 const prose='Image 1 video one. me@image1.org é@image1 @@image2 ##Video1 #@image2 @#image2 '+
   '@image_1_extra #video twofold @image1cat #image1é @photo one @\nimage 1 #image\none '+
   'https://example.invalid/#image1 www.example.invalid/?q=@image2';
 assert.deepEqual(parse(prose),[]);
 assert.equal(convert(prose,true).prompt,prose);
 assert.equal(replace('(@ image one)/#Image2 + #VideoOne',(token,k,n)=>k==='image'&&n===1?'':token),'()/#Image2 + #VideoOne')
});

test('renumber, drag, replace and compact keep repeated aliases attached by media type',()=>{
 const prompt='# Image ONE + @image01 + @imageTwo. # video two and @Video_1. #audio one';
 const swapped='# Image TWO + @image02 + @imageOne. # video two and @Video_1. #audio one';
 assert.equal(ReferenceOrder.swapTags(mixed,prompt,'image',1,2).prompt,swapped);
 const moved=move(mixed,prompt,0,2);
 assert.equal(moved.prompt,swapped);
 assert.equal(move(moved.refs,moved.prompt,2,0).prompt,prompt);
 const gap=remove(mixed,prompt,5);
 assert.equal(gap.refs[5].empty,true);
 assert.deepEqual(add(gap.refs,gap.prompt,w),{refs:mixed,prompt});
 const first=remove(mixed,prompt,0);
 assert.equal(compact(first.refs,'#ImageTwo with @ video One').prompt,'#ImageOne with @ video One');
 assert.equal(compact(first.refs,'#image one + #image2').prompt,'@image_removed + #image1')
});

test('compound number words target one slot even in large batches',()=>{
 const text='@ image twenty one, #image-Forty-Two and @VIDEO Fifty';
 assert.deepEqual(parse(text).map(m=>m.n),[21,42,50]);
 assert.equal(convert(text,true).prompt,'@Image21, @Image42 and @Video50');
 const cards=Array.from({length:50},()=>({kind:'image'}));
 assert.deepEqual(parse(move(cards,text,20,41).prompt).map(m=>m.n),[42,41,50]);
});

test('switching modes never redirects a removed role to a different file in the same slot',()=>{
 const source={...v,role:'sourceVideo'},frame={...a,role:'firstFrame'};
 const before=[frame,source,b,w,sound],after=[w,b,sound];
 const prompt='#video one @ Video Two. @image1 # image two. @audio_1 #image_removed @video9';
 const expected='@video_removed @ Video One. @image_removed # image one. @audio_1 #image_removed @video9';
 assert.equal(ReferenceOrder.remap(before,after,prompt),expected);
 assert.equal(ReferenceOrder.remap(after,before,expected),
   '@video_removed @ Video Two. @image_removed # image two. @audio_1 #image_removed @video9');
 assert.equal(ReferenceOrder.remap(before,before,prompt),prompt)
});

test('tag conversion preserves selections in and around spaced references',()=>{
 const source='Use #   IMAGE   Twelve and @ video two here.';
 const output='Use @image_12 and @video_2 here.';
 const r=convert(source,false,source.indexOf('Twelve'),source.indexOf(' here'));
 assert.deepEqual(r,{prompt:output,start:output.indexOf('12'),end:output.indexOf(' here')});
 let prior=0;
 for(let i=0;i<=source.length;i++){
   const {start,end}=convert(source,false,i);
   assert.ok(start>=prior&&start<=output.length);
   assert.equal(start,end);
   prior=start
 }
});

test('autocomplete handles both markers, words, spaces, native labels and partial replacements',()=>{
 const {partial,matches}=ReferenceOrder;
 for(const phrase of ['#','@','# iM','@ imAge  tW','#image_2','#image-two']){
   const part=partial('Use '+phrase,4+phrase.length);
   assert.equal(part.start,4);
   assert.ok(matches('@Image2',part.query));
   assert.ok(matches('@image_2',part.query));
   assert.equal(part.complete,phrase==='#image_2'||phrase==='#image-two')
 }
 const v=partial('Use # video two.',12);
 assert.equal(v.end,15);
 assert.ok(matches('@video2',v.query));
 assert.ok(!matches('@image2',v.query));
 for(const s of ['name@image','@@video','##image','https://example.invalid/#im','@image one '])
   assert.equal(partial(s,s.length),null)
});

test('the prompt mirror and keyboard menu resolve the same file after an empty slot',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 // Only the textarea, menu and highlight nodes are needed for this offline editor check.
 function element(tag){
   return {tag,style:{},dataset:{},children:[],listeners:{},
     before(el){this.wrapper=el},append(...items){this.children.push(...items)},
     replaceChildren(...items){this.children=items},addEventListener(k,fn){this.listeners[k]=fn},
     setAttribute(){},removeAttribute(){},remove(){},focus(){},
     getBoundingClientRect(){return {left:10,top:10,bottom:20}},
     setRangeText(text,from,to){this.value=this.value.slice(0,from)+text+this.value.slice(to)}
   }
 }
 const p=element('textarea');
 const document={body:element('body'),activeElement:p,createElement:element,
   createRange:()=>({...element('range'),setStart(_,i){this.start=i},setEnd(_,i){this.end=i},
     getClientRects(){return [{left:this.start,right:this.end,top:0,bottom:10}]}})};
 const highlights=new Map();
 const ctx={document,window:element('window'),ReferenceOrder,innerWidth:600,innerHeight:400,
   CSS:{highlights},Highlight:Set,URL,ResizeObserver:class{observe(){}},requestAnimationFrame:fn=>fn()};
 vm.runInNewContext(fs.readFileSync(__dirname+'/public/mentions.js','utf8'),ctx);
 const {refs}=remove(mixed,'# image one',0);
 const label=r=>ReferenceOrder.label(r.kind,refs.filter(x=>x.kind===r.kind).indexOf(r)+1,true);
 const ui=ctx.attachMentions(p,()=>refs,()=>true,label,()=>ui.paint());
 p.value='See # image one, @ Image Two and #video two. @audio1';
 ui.paint();
 const mirror=p.wrapper.children[0],[menu,hint]=document.body.children;
 const marks=kind=>Array.from(highlights.get('ref-'+kind),r=>mirror.textContent.slice(r.start,r.end));
 function hover(token){
   p.listeners.pointermove({clientX:p.value.indexOf(token)+1,clientY:5});
   return hint.children.at(-1).textContent
 }
 assert.equal(ui.missing(),'# image one');
 assert.equal(mirror.textContent,p.value);
 assert.deepEqual(marks('missing'),['# image one']);
 assert.deepEqual(marks('image'),['@ Image Two']);
 assert.deepEqual(marks('video'),['#video two']);
 assert.deepEqual(marks('audio'),['@audio1']);
 assert.equal(hover('@ Image Two'),b.name);
 assert.equal(hover('#video two'),w.name);
 assert.equal(hover('@audio1'),sound.name);
 p.value='Use # image tw.';
 p.selectionStart=p.selectionEnd=p.value.length-1;
 ui.paint();p.listeners.input({inputType:'insertText'});
 assert.equal(menu.hidden,false);
 assert.equal(menu.children.length,1);
 p.listeners.keydown({key:'Enter',preventDefault(){}});
 assert.equal(menu.hidden,true);
 assert.equal(p.value,'Use @Image2.');
 assert.equal(ui.missing(),'');
 assert.equal(hover('@Image2'),b.name);
 for(const [before,expected] of [
   ['Use|','Use @Image2 '],
   ['Use @Image3|','Use @Image3 @Image2 '],
   ['Use @Image3|,','Use @Image3 @Image2,'],
   ['{"ref":"|"}','{"ref":"@Image2"}'],
   ['Use @im| here','Use @Image2 here'],
   ['Word|\nNext','Word @Image2\nNext'],
   ['(|)','(@Image2)'],
   ['Use |word','Use @Image2 word']
 ]){
   p.value=before.replace('|','');p.selectionStart=p.selectionEnd=before.indexOf('|');
   ui.insert(b);
   assert.equal(p.value,expected);
   assert.equal(hover('@Image2'),b.name)
 }
});

test('APIPod Wan tags round trip between drafts and providers without changing unrelated prose',()=>{
 const {convert,label}=require('./public/reference-order.js');
 const original='Use @image_10, @video_1 and @audio_2. Keep @image_removed @image_1_extra person@video1.com.';
 const expected='Use @Image10, @Video1 and @Audio2. Keep @image_removed @image_1_extra person@video1.com.';
 const native=convert(original,true,original.indexOf('and'),original.length);
 assert.deepEqual(native,{prompt:expected,start:expected.indexOf('and'),end:expected.length});
 assert.deepEqual(convert(native.prompt,false,native.start,native.end),{prompt:original,start:original.indexOf('and'),end:original.length});
 assert.equal(convert('@IMAGE1 @video_2 @Audio3',true).prompt,'@Image1 @Video2 @Audio3');
 assert.equal(label('image',1,true),'@Image1');
 assert.equal(label('video',2,false),'@video_2')
});

test('APIPod reference slots, drag, replacement, compacting and swap preserve native notation',()=>{
 const {swapTags,convert}=require('./public/reference-order.js');
 const prompt='@Image1 @Image2 @Video1 @Audio1 @Image1 @Image10';
 const swapped='@Image2 @Image1 @Video1 @Audio1 @Image2 @Image10';
 assert.equal(move(mixed,prompt,0,2).prompt,swapped);
 assert.equal(move(mixed,prompt,0,2,false).prompt,prompt);
 assert.equal(swapTags(mixed,prompt,'image',1,2).prompt,swapped);
 const gap=remove(mixed,prompt,0);
 assert.ok(gap.refs[0].empty);
 assert.deepEqual(add(gap.refs,gap.prompt,a),{refs:mixed,prompt});
 assert.equal(compact(gap.refs,'@Image2 @Image3 @Audio1').prompt,'@Image1 @Image2 @Audio1');
 assert.equal(convert(repair(mixed,'@video_removed @Image2','video',2).prompt,true).prompt,'@Video2 @Image2')
});

test('dragging a file uses global indices and adjusts repeated mentions by media type', () => {
  const prompt = '@image_1 and @video_2, then @image_3.\n@audio_1 @image_1 @image_2';
  const result = move(mixed, prompt, 0, 4);
  assert.deepEqual(result.refs, [v, b, sound, c, a, w, page]);
  assert.equal(result.prompt, '@image_3 and @video_2, then @image_2.\n@audio_1 @image_3 @image_1');
  assert.deepEqual(move(result.refs, result.prompt, 4, 0), {refs:mixed, prompt});
});

test('moving video across images keeps unrelated labels and prose intact', () => {
  const prompt = 'Follow @video_1, then @video_2, with @image_1 @audio_1 and @image_3.';
  const result = move(mixed, prompt, 5, 1);
  assert.deepEqual(result.refs, [a, w, v, b, sound, c, page]);
  assert.equal(result.prompt, 'Follow @video_2, then @video_1, with @image_1 @audio_1 and @image_3.');
});

test('one and ten are complete labels and never partial replacements', () => {
  const ten = Array.from({length:10}, (_, i) => ref('image', 'photo-' + i));
  const prompt = '@image_10 @image_1 @image_9 @image_10 @image_100 @image_1_extra @image_1cat';
  const result = move(ten, prompt, 9, 0);
  assert.equal(result.prompt, '@image_1 @image_2 @image_10 @image_1 @image_100 @image_1_extra @image_1cat');
  const removed = remove(ten, '@image_10 only', 0);
  assert.equal(removed.prompt, '@image_9 only');
  assert.deepEqual(removed.refs, ten.slice(1));
});

test('removing a referenced file leaves the exact slot available for a replacement', () => {
  const prompt = '@image_1 + @image_2 + @video_1 + @image_1';
  const gap = remove(mixed, prompt, 0);
  assert.equal(gap.prompt, prompt);
  assert.equal(gap.refs[0].kind, 'image');
  assert.equal(gap.refs[0].empty, true);
  assert.equal(gap.refs[0].url, undefined);
  assert.deepEqual(gap.refs.slice(1), mixed.slice(1));
  const replacement = ref('image', 'replacement.jpg');
  const result = add(gap.refs, gap.prompt, replacement);
  assert.deepEqual(result.refs, [replacement, ...mixed.slice(1)]);
  assert.equal(result.prompt, prompt);
  assert.equal(gap.refs[0].empty, true);
});

test('unused references disappear and later mentions compact without touching other types', () => {
  const result = remove(mixed, '@image_3 / @video_1 / @image_2 / @image_3 / @audio_1', 0);
  assert.deepEqual(result.refs, mixed.slice(1));
  assert.equal(result.prompt, '@image_2 / @video_1 / @image_1 / @image_2 / @audio_1');
});

test('explicit slot selection and automatic replacement work across multiple gaps', () => {
  const prompt = '@image_1 @video_1 @image_2 @image_3 @video_2';
  let result = remove(mixed, prompt, 0);
  result = remove(result.refs, result.prompt, 1);
  result = remove(result.refs, result.prompt, 4);
  const last = ref('image', 'replace-last.jpg');
  result = add(result.refs, result.prompt, last, 4);
  assert.equal(result.refs[0].empty, true);
  assert.equal(result.refs[1].empty, true);
  assert.deepEqual(result.refs[4], last);
  const clip = ref('video', 'clip.mp4');
  result = add(result.refs, result.prompt, clip);
  assert.equal(result.refs[0].empty, true);
  assert.deepEqual(result.refs[1], clip);
  result = add(result.refs, result.prompt, a);
  assert.deepEqual(result.refs, [a, clip, b, sound, last, w, page]);
  assert.equal(result.prompt, prompt);
});

test('new media appends when only a different kind has an empty slot', () => {
  const gap = remove(mixed, '@video_1', 1);
  const result = add(gap.refs, gap.prompt, ref('image', 'new.jpg'));
  assert.equal(result.refs[1].empty, true);
  assert.equal(result.refs.length, mixed.length + 1);
  assert.equal(result.refs.at(-1).name, 'new.jpg');
});

test('backend compaction skips unused gaps without mutating the visible prompt or list', () => {
  let draft = remove(mixed, '@image_1 @video_1 @image_2', 0);
  draft = remove(draft.refs, draft.prompt, 1);
  draft = remove(draft.refs, draft.prompt, 2);
  const prompt = '@image_3, @video_2 and @audio_1.\nRepeat @image_3.';
  const result = compact(Object.freeze(draft.refs), prompt);
  assert.deepEqual(result.refs, [sound, c, w, page]);
  assert.equal(result.prompt, '@image_1, @video_1 and @audio_1.\nRepeat @image_1.');
  assert.equal(draft.refs.filter(r => r.empty).length, 3);
});

test('legacy placeholder repair is scoped to the selected media type and whole tokens', () => {
  const prompt = '@image_removed, @video_removed, @image_removed. @image_removed_extra @image_1';
  const fixed = repair(mixed, prompt, 'image', 2);
  assert.equal(fixed.prompt, '@image_2, @video_removed, @image_2. @image_removed_extra @image_1');
  assert.deepEqual(fixed.refs, mixed);
  const added = add(mixed, prompt, ref('image', 'fourth.jpg'));
  assert.equal(added.prompt, '@image_4, @video_removed, @image_4. @image_removed_extra @image_1');
});

test('plain text, punctuation, unknown tags and URLs survive reordering', () => {
  const prompt = 'Contact me@example.com or @editor. @image @video_ @photo_1 @audio_x https://example.invalid/a?b=1';
  assert.equal(move(mixed, prompt, 2, 0).prompt, prompt);
  assert.equal(remove(mixed, prompt, 4).prompt, prompt);
  assert.equal(add(mixed, prompt, ref('image', 'new.jpg')).prompt, prompt);
});

test('mixed-case mentions and empty slots stay attached through drag and refill', () => {
  const gap = remove(mixed, 'A @IMAGE_1 B @Image_2 C @image_3', 0);
  const moved = move(gap.refs, gap.prompt, 4, 0);
  assert.equal(moved.prompt.toLowerCase(), 'a @image_2 b @image_3 c @image_1');
  const result = add(moved.refs, moved.prompt, a);
  assert.deepEqual(result.refs, [c, a, v, b, sound, w, page]);
  assert.equal(result.prompt, moved.prompt);
});

test('a legacy tag can only bind to an existing nonempty target', () => {
  const gap = remove(mixed, '@image_2 @image_removed', 2);
  assert.equal(repair(gap.refs, gap.prompt, 'image', 2).prompt, gap.prompt);
  assert.equal(repair(gap.refs, gap.prompt, 'image', 4).prompt, gap.prompt);
  const restored = add(gap.refs, gap.prompt, b);
  assert.equal(restored.prompt, '@image_2 @image_2');
  assert.deepEqual(restored.refs, mixed);
});

test('swap image tags fixes every reversed prompt binding without moving either file',()=>{
 const refs=[v,a,b],prompt='Room @image_2. Person @image_1, @image_1. Motion @video_1. Light @image_2.';
 const result=require('./public/reference-order.js').swapTags(refs,prompt,'image',1,2);
 assert.equal(result.prompt,'Room @image_1. Person @image_2, @image_2. Motion @video_1. Light @image_1.');
 assert.deepEqual(result.refs,refs);
 const {body}=require('./wan.cjs').build({...result,model:'wan-3.0-prime-pro-spicy',mode:'reference_to_video',resolution:'2k',duration:5});
 assert.deepEqual(body.assets.referenceImages,[a.url,b.url]);
 assert.equal(body.prompt,'Room Image 1. Person Image 2, Image 2. Motion Video 1. Light Image 1.');
 assert.deepEqual(body.assets.referenceVideos,[v.url])
});
test('fixed numbers mode changes the actual input behind a tag and preserves other types',()=>{
 const prompt='Room @image_1, person @image_2, motion @video_1.';
 const reordered=move([b,v,a],prompt,2,0,false);
 assert.equal(reordered.prompt,prompt);
 const {body}=require('./wan.cjs').build({...reordered,model:'wan-3.0-prime-pro-spicy',mode:'reference_to_video'});
 assert.deepEqual(body.assets.referenceImages,[a.url,b.url]);assert.equal(body.prompt,'Room Image 1, person Image 2, motion Video 1.')
});
test('tag swap protects unrelated numbers and round-trips',()=>{
 const refs=Array.from({length:10},(_,i)=>ref('image',i+'.jpg'));
 const prompt='@image_1 @image_10 @image_2 @image_100 @image_1_extra @video_1';
 const swap=t=>require('./public/reference-order.js').swapTags(refs,t,'image',1,2).prompt;
 assert.equal(swap(prompt),'@image_2 @image_10 @image_1 @image_100 @image_1_extra @video_1');
 assert.equal(swap(swap(prompt)),prompt)
});
