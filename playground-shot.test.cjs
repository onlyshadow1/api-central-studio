'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {create}=require('./public/playground-shot.js');
const {shotSummary}=require('./public/character-prompt.js');
const {label}=require('./public/reference-order.js');
const video=name=>({kind:'video',file:new File(['fixture'],name+'.mp4')});
const result=(crop='thigh')=>({shot:{crop,angle:'low',view:'front',camera:'static',footwear:false},model:'test'});
function editor(value=''){
  const work=[],field={value},refs=[video('one'),video('two')],seen={rows:[],native:true};
  const shots=create({
    active:()=>refs,label:r=>label('video',refs.indexOf(r)+1,seen.native),
    field,summary:shotSummary,paint:rows=>{seen.rows=rows},changed:()=>shots.render(),
    run(file,options){
      const task=Promise.withResolvers();
      work.push({...task,file,options});
      return task.promise
    }
  });
  return {work,field,refs,seen,shots}
}
test('only new local videos start analysis, tag-only input keeps other media without duplicating the video',async()=>{
  const {work,field,refs,seen,shots}=editor('@Image1 @Video1 ');
  shots.render();
  await shots.analyze({kind:'image',file:refs[0].file});
  await shots.analyze({kind:'video',url:'https://example.org/file.mp4'});
  assert.equal(work.length,0);
  const pending=shots.analyze(refs[0]);
  assert.ok(shots.pending()&&seen.rows[0].busy);
  assert.equal(work[0].file,refs[0].file);
  assert.ok(work[0].options.automatic&&work[0].options.valid());
  work[0].resolve(result());
  await pending;
  assert.equal(shots.pending(),false);
  assert.match(field.value,/^@Image1\n.*@Video1.*low camera angle.*mid-thigh/);
  assert.equal(field.value.match(/@Video1/g).length,1);
  assert.equal(seen.rows[0].included,true);
  shots.release(refs[0]);
  assert.equal(field.value,'@Image1\n@Video1')
});
test('preserve existing prose and in-flight edits, including an intentional clear',async()=>{
  for(const [start,edit] of [['My own prompt',null],['','New instructions'],['','']]){
    const {work,field,refs,seen,shots}=editor(start);
    const pending=shots.analyze(refs[0]);
    if(edit!==null){field.value=edit;shots.edited()}
    work[0].resolve(result());
    await pending;
    assert.equal(field.value,edit??start);
    const button=seen.rows[0].apply;
    button();button();
    assert.ok(field.value.startsWith(edit??start));
    assert.equal(field.value.match(/@Video1/g).length,1);
    field.value+=' User correction.';
    const before=field.value;
    shots.release(refs[0]);
    assert.equal(field.value,before)
  }
});
test('multiple uploads finish in current attachment order, even when reordered or resolved in reverse',async()=>{
  const {work,field,refs,seen,shots}=editor('@Video1 @Video2');
  const pending=refs.map(r=>shots.analyze(r));
  refs.reverse();seen.native=false;
  work[0].resolve(result('chest'));
  await pending[0];
  assert.equal(field.value,'@Video1 @Video2');
  assert.ok(shots.pending());
  work[1].resolve(result('waist'));
  await pending[1];
  assert.match(field.value,/^.*@video_1.*waist.*\n.*@video_2.*chest/);
  assert.equal(field.value.match(/@video_/g).length,2);
  assert.deepEqual(seen.rows.map(r=>r.name),['@video_1','@video_2']);
  assert.ok(seen.rows.every(r=>r.included))
});
test('removed clips cannot contribute suggestions to their replacements',async()=>{
  const {work,field,refs,seen,shots}=editor();
  const first=shots.analyze(refs[0]);
  shots.release(refs[0]);refs[0]=video('replacement');
  assert.equal(work[0].options.valid(),false);
  assert.equal(work[0].options.signal.aborted,true);
  const second=shots.analyze(refs[0]);
  work[0].resolve(result('full'));await first;
  assert.equal(field.value,'');
  assert.ok(shots.pending());
  work[1].resolve(result('chest'));await second;
  assert.equal(seen.rows.length,1);
  assert.ok(field.value.includes('chest'));
  shots.release(refs[0]);
  assert.equal(field.value,'')
});
test('failed analysis is visible and can retry, disabled analysis leaves no controls',async()=>{
  const {work,field,refs,seen,shots}=editor();
  const task=shots.analyze(refs[0]);
  work[0].reject(Error('Offline'));await task;
  assert.equal(seen.rows[0].error,'Offline');
  assert.equal(shots.pending(),false);
  const retry=seen.rows[0].retry();
  assert.equal(work[1].options.automatic,false);
  work[1].resolve(null);await retry;
  assert.deepEqual(seen.rows,[]);
  assert.equal(field.value,'')
});
