'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'public',file+'.js'),'utf8');
const image={id:'portrait',uid:'one',state:'succeeded',settings:{provider:'apipod',model:'photo'},localUrl:'/results/photo.png'};
const video={id:'clip',uid:'two',state:'succeeded',settings:{provider:'gengen',model:'movie'},localUrl:'/results/clip.mp4'};

function harness(locale='en',hostname='127.0.0.1'){
  const calls=[],questions=[],timers=new Set();
  function node(){
    return {children:[],replaceChildren(...items){this.children=items},append(...items){this.children.push(...items)},
      insertAdjacentHTML(){},getClientRects(){return [1]},
      set textContent(value){this.children=[];this.text=value},
      get textContent(){return (this.text||'')+this.children.map(child=>child.textContent).join('')}
    }
  }
  const host=node(),pending=node();
  const states={idle:{status:'idle'},done:{status:'done',filenames:['IMG_0001.MOV']}};
  const config={approved:true,status:()=>states.idle,run:()=>({status:'queued'})};
  const ctx=vm.createContext({
    window:{location:{hostname},confirm:text=>{questions.push(text);return config.approved}},
    document:{createElement:node,addEventListener(){}},MutationObserver:class {},icon:()=>'',
    setTimeout:f=>{timers.add(f);return f},clearTimeout:f=>timers.delete(f),
    localStorage:{getItem:()=>locale}
  });
  for(const file of ['language','i18n-character','i18n-playground','i18n-results','camera-flow'])
    vm.runInContext(read(file),ctx,{filename:file});
  const showJob=(item,review)=>flow.show(item,0,'',review);
  const flow=vm.runInContext('createCameraFlow',ctx)({
    host,pending,owner:s=>s.provider,output:s=>({photo:'image',movie:'video'})[s.model],showJob,
    async post(route,data){
      calls.push([route,{...data}]);
      if(route==='camera-status')return config.status(data);
      if(route==='camera-run')return config.run(data);
      if(route==='camera-reveal')return {filename:'IMG_0001.MOV'};
      throw Error('Unexpected route '+route);
    }
  });
  return {flow,pending,host,calls,questions,config,states,timers,t:vm.runInContext('CharacterI18n.t',ctx)}
}

test('history and batch results require an archived, successful image or video',async()=>{
  const {flow,pending,calls,questions}=harness();
  for(const item of [null,{...video,state:'running'},{...video,state:'failed'},{...video,localUrl:''},
    {...image,id:''},{...video,settings:{model:'text'}}])assert.equal(flow.historyButton(item),undefined);
  flow.offer(video);flow.offer(image);
  assert.match(pending.textContent,/2 results/);
  assert.equal(calls.length,0);
  await flow.show(video);
  assert.equal(questions.length,0);
  assert.deepEqual(calls.map(([route])=>route),['camera-status']);
  assert.equal(calls[0][1].approved,undefined);
  assert.match(pending.textContent,/another result/);
  assert.match(flow.historyButton({...image,urls:['a','b']}).textContent,/Image 1/);
});

test('direct History action checks status and asks once for the selected result, including workflow and destinations',async()=>{
  const {flow,calls,questions,config,host}=harness();
  config.approved=false;
  await flow.historyButton(video).onclick();
  assert.match(questions[0],/video.*READY.*Google Drive.*done[\s\S]*Metadata only.*video and audio.*iPhone 11.*GPS.*MOV/);
  assert.deepEqual(calls.map(([route])=>route),['camera-status']);
  config.approved=true;
  await flow.historyButton(image).onclick();
  assert.equal(questions.length,2);
  assert.match(questions[1],/image.*READY.*Google Drive.*done[\s\S]*Qwen Q4.*PNG.*JPEG.*iPhone 11.*GPS/);
  assert.deepEqual(calls[2],['camera-run',{id:image.id,provider:'apipod',model:'photo',localUrl:image.localUrl,
    index:0,approved:true,confirmLabExport:true}]);
  assert.match(host.textContent,/Queued for Camera Room/);
});

test('opening another result cannot approve the stale one, polling and already exported files cannot restart a job',async()=>{
  const {flow,calls,questions,config,host,timers,states}=harness();
  let finish;
  config.status=()=>new Promise(resolve=>{finish=resolve});
  const wait=flow.historyButton(image).onclick();
  config.status=()=>({status:'running'});
  await flow.historyButton(video).onclick();
  finish(states.idle);await wait;
  assert.equal(questions.length,0);
  assert.match(host.textContent,/Processing video metadata/);
  config.status=()=>states.done;
  await [...timers][0]();
  assert.match(host.textContent,/IMG_0001.MOV/);
  await flow.historyButton(video).onclick();
  assert.match(host.textContent,/Open in Files/);
  assert.equal(questions.length,0);
  assert.ok(calls.every(([route])=>route==='camera-status'));
});

test('Studio selects an individual archived layer and requires explicit approval after an error',async()=>{
  const {flow,config,host,questions,calls}=harness();
  const layered={...image,localUrls:[image.localUrl,'/results/layer.png']};
  config.status=()=>({status:'failed',error:'Camera Room export interrupted. Retry to resume.'});
  await flow.show(layered,1,'layer 1',true);
  assert.equal(questions.length,0);
  assert.match(host.textContent,/Approve retry/);
  const retry=host.children[2].children[1];
  await retry.onclick();await retry.onclick();
  assert.equal(questions.length,1);
  assert.match(questions[0],/layer 1/);
  assert.equal(calls[1][1].index,1);
  assert.equal(calls[1][1].localUrl,layered.localUrls[1]);
  assert.equal(calls.length,2);
});

test('Portuguese and Spanish confirmations preserve numbered references, prices, and real destination names',async()=>{
  for(const [lang,photo,metadata,layer] of [['pt-BR','imagem','Apenas metadados','camada 4'],['es','imagen','Solo metadatos','capa 4']]){
    const {flow,config,questions,host,states,t}=harness(lang,'lab.example.test');
    config.approved=false;
    await flow.historyButton(video).onclick();
    await flow.historyButton(image).onclick();
    assert.ok(questions[0].includes(metadata));
    assert.ok(questions[1].includes(photo));
    for(const q of questions){
      assert.match(q,/READY.*Google Drive › done/);
      assert.match(q,/iPhone 11.*GPS/);
    }
    assert.ok(t('Export this layer 4 from Character Lab to your real READY folder and Google Drive › done?').includes(layer));
    assert.match(t('APIPod reported $0.42 · Estimated $0.40'),/APIPod.*\$0\.42.*\$0\.40/);
    assert.doesNotMatch(t('2 paid requests will be sent to APIPod. The final charge may vary.'),/paid requests/);
    config.status=()=>states.done;
    await flow.historyButton(video).onclick();
    assert.doesNotMatch(host.textContent,/Open in Files/);
    assert.match(host.textContent,/READY on your PC/);
  }
});
