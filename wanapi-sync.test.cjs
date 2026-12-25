'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const api=require('./wanapi.cjs'),sync=require('./wanapi-sync.cjs');
const image={kind:'image',role:'referenceImages',url:'https://example.org/sky.png'};
const video={kind:'video',role:'referenceVideos',url:'https://example.org/sky.mov',seconds:3};
const task='task_test',key='example-only';
const base={mode:'reference_to_video',prompt:'Sky',duration:5,resolution:'720p',ratio:'16:9'};
test('all visual models have a working text mode with validated settings',()=>{
 assert.equal(api.models.filter(m=>m.output==='image').length,2);
 assert.equal(api.models.filter(m=>m.output==='video').length,12);
 for(const m of api.models)for(const resolution of m.resolutions){
   const input={model:m.id,mode:'text_to_'+m.output,resolution,prompt:'Clouds'};
   const body=api.build(input);
   assert.equal(body.prompt,'Clouds');
   if(m.wanFamily)assert.equal(body.model,m.wire);
   assert.throws(()=>api.build({...input,resolution:'bad'}),/resolution/i)
 }
});
test('typed media, keyframes, safety fields, and family-specific limits',()=>{
 const data=api.build({...base,model:'seedance-2-5',refs:[image,video],prompt:'@image_1 and @video_1'});
 assert.equal(data.inputReferences[1].mediaType,'video/quicktime');
 assert.equal(data.providerOptions.bytedance.content_filter,true);
 assert.equal(data.prompt,'Image 1 and Video 1');
 const refs=[{kind:'audio',role:'referenceAudios',url:'https://example.org/sound.mp3'}];
 assert.deepEqual(api.build({...base,model:'seedance-2-5',refs}).providerOptions.bytedance.referenceAudio,[refs[0].url]);
 assert.throws(()=>api.build({...base,model:'seedance-2-0',refs}));
 assert.throws(()=>api.build({...base,model:'seedance-2-0',refs:[{...video,seconds:16}]}));
 const first={...image,role:'firstFrameImage'};
 assert.equal(api.build({...base,model:'seedance-2-5-flash',mode:'image_to_video',ratio:'adaptive',refs:[first]}).frameImages[0].image,image.url);
 assert.equal(api.build({...base,model:'happywan-prime',refs:[image,video],duration:45}).reference_videos[0],video.url);
 assert.equal(api.build({...base,model:'muse-video',duration:10,refs:[image]}).image_urls[0],image.url);
 assert.equal(api.build({model:'seedream-5-5',mode:'reference_to_image',refs:[image],prompt:'Sky',options:{wanTransparent:true}}).output_format,'png');
 assert.throws(()=>api.build({...base,model:'happywan',refs:[{...image,url:'http://localhost/a'}]}))
});
test('WanAPI models map explicit opt-in only to declared switches across every mode',()=>{
 for(const m of api.models)for(const mode of m.modes){
   const refs=mode.id==='image_to_video'?[{...image,role:'firstFrameImage'}]:[];
   for(const lowModeration of [undefined,false,'true',true]){
     const body=api.build({model:m.id,mode:mode.id,prompt:'Sky',refs,lowModeration,options:{content_filter:false,nsfw_checker:false}});
     assert.ok(!('lowModeration' in body));
     if(!m.safetyFlags.length){
       assert.ok(!('content_filter' in body||'nsfw_checker' in body));
       continue
     }
     const target=m.wanFamily==='seedance'?body.providerOptions.bytedance:body;
     assert.equal(target[m.safetyFlags[0]],lowModeration!==true,m.id+' '+mode.id)
   }
 }
});
test('WanAPI prices account for Flash reference floor, both Prime input rates, and image references',()=>{
 const tables=new Map([
   ['Seedance 2.5 Flash',[['Resolution','Without video input','With video input'],['720p','$0.192','$0.12']]],
   ['HappyWan Prime',[['Resolution','List price','content_filter=true','content_filter=false'],['720P','ignored','$0.126/s','$0.0756/s','$0.1332/s','$0.0801/s']]],
   ['Seedream 5.5',[['Output 2.61–4.62 MP (2K)','$0.02975'],['Every reference image, including the first','$0.0068']]]
 ]);
 const price=(id,input)=>sync.calculate(api.models.find(m=>m.id===id),input,tables).usd;
 assert.equal(price('seedance-2-5-flash',{...base,refs:[video]}),1.2);
 assert.equal(price('happywan-prime',{...base,refs:[video]}),.8568);
 assert.equal(price('happywan-prime',{...base,refs:[video],lowModeration:true}),.9063);
 assert.equal(price('seedream-5-5',{resolution:'2k',refs:[image],outputs:2}),.0731);
 assert.throws(()=>price('seedream-5-5',{resolution:'1k'}),/verify/)
});
test('Current pricing markup ignores duplicate labels and optional token units',()=>{
 const map=sync.tables('<h2>HappyWan</h2><table><tr><th>Resolution</th><th>List</th><th>content_filter=true</th><th>content_filter=false</th></tr>'+
   '<tr><th>720p</th><td>$1</td><td><span class="hidden" aria-hidden="true">content_filter=true</span>$0.08<!-- -->/s</td><td>$0.0848/s</td></tr></table>'+
   '<h2>Seedance 2.5</h2><table><tr><th>Resolution</th><th>Reference</th><th>Other</th><th>Wan API price</th></tr>'+
   '<tr><th>720p</th><td>No video</td><td>$1</td><td>$0.1965<small>$9.095<!-- --> / <!-- -->1M video tokens</small></td></tr>'+
   '<tr><th>720p</th><td>With video</td><td>$1</td><td>$0.1175</td></tr></table>');
 const price=(id,lowModeration)=>sync.calculate(api.models.find(m=>m.id===id),{...base,lowModeration},map).usd;
 assert.equal(price('happywan'),.4);
 assert.equal(price('happywan',true),.424);
 assert.equal(price('seedance-2-5'),.9825);
 assert.equal(price('seedance-2-5',true),.9825);
 map.get('HappyWan')[0][2]='changed';
 assert.throws(()=>price('happywan'),/verify/)
});
test('New native models require both documented boolean support and rate columns for a toggle',t=>{
 const before=api.models.slice();t.after(()=>sync.install(before));
 const doc='# Wan 4.0\nDocumented model ID: `wan4.0-video`\nOutput resolution: 720p, 1080p.\n2–30 seconds\n'+
   'reference_images reference_videos reference_audios first_frame last_frame prompt_extend\n| nsfw_checker | boolean |';
 const dual=new Map([['Wan 4.0',[['Resolution','List','nsfw_checker=true','nsfw_checker=false']]]]);
 const single=new Map([['Wan 4.0',[['Resolution','List','Wan API','Example']]]]);
 const spec=(map,text=doc)=>sync.nativeSpec('wan-4-0',text,map);
 assert.deepEqual(spec(dual,doc.replace('boolean','string')).safetyFlags,[]);
 for(const map of [single,dual]){
   const m=spec(map);
   sync.install([m]);
   const send=lowModeration=>api.build({...base,model:m.id,lowModeration});
   assert.equal(send().nsfw_checker,map===dual?true:undefined);
   assert.equal(send(true).nsfw_checker,map===dual?false:undefined)
 }
});
test('New native models support two verified checker columns or a single common price',()=>{
 const m={nativeSlug:'wan-4',name:'Wan 4',output:'video',resolutions:['720p'],durations:[5]};
 const table=new Map([[m.name,[['Resolution','List','nsfw_checker=true','nsfw_checker=false'],['720p','$1','$0.10','$0.50','$0.12','$0.60']]]]);
 const price=lowModeration=>sync.calculate(m,{...base,lowModeration},table).usd;
 assert.equal(price(),.5);
 assert.equal(price(true),.6);
 table.set(m.name,[['Resolution','List','Wan API','Example'],['720p','$1','$0.07','$0.35']]);
 assert.equal(price(),.35);
 assert.equal(price(true),.35)
});
test('poll receipts use the correct endpoint and never forward credentials to redirects',async t=>{
 const calls=[],url='https://cdn.example.org/result',path='/v1/tasks/'+task+'/artifacts/video/content';
 t.mock.method(global,'fetch',async (address,opts)=>{
   calls.push({address,opts});
   if(address.endsWith(path))return new Response(null,{status:302,headers:{location:url}});
   let result={output:{video_url:url}};
   if(address.includes('/seedream/'))result={data:[{url}]};
   if(address.includes('/seedream55/'))result={output:{data:[{url}]}};
   if(address.includes('/v1/videos/'))result={videos:[{url:path}]};
   return Response.json({id:task,status:'completed',...result})
 });
 for(const m of api.models.filter(m=>m.wanFamily)){
   const r=await api.poll(m.id,task,key);
   assert.equal(r.url,m.wanFamily==='seedance'?'/wanapi-artifact/'+task:url);
   assert.equal(r.state,'succeeded')
 }
 assert.equal(await api.fetchArtifact('seedance-2-5',task,key),url);
 assert.equal(calls.at(-1).opts.redirect,'manual');
 assert.ok(calls.every(c=>c.address.startsWith('https://api.wanapi.app/')));
 await assert.rejects(api.fetchArtifact('seedance-2-5','../escape',key));
 await assert.rejects(api.fetchArtifact('happywan',task,key));
});
test('compatible future model can be installed without arbitrary endpoint access',async t=>{
 const before=api.models.slice();t.after(()=>sync.install(before));
 const table='<h2>Seedance 3.0</h2><table><tr><th>Resolution</th><th>Reference</th><th>Other</th><th>Wan API price</th></tr><tr><td>720p</td><td>No video</td><td>$1</td><td>$0.12</td></tr><tr><td>720p</td><td>With video</td><td>$1</td><td>$0.09</td></tr></table>';
 const props={model:{const:'bytedance/seedance-3.0'},prompt:{},resolution:{enum:['720p']},duration:{minimum:4,maximum:10},aspectRatio:{},inputReferences:{},providerOptions:{properties:{bytedance:{properties:{content_filter:{type:'boolean'}}}}}};
 const doc={info:{title:'Seedance 3.0 API'},paths:{'/v1/videos':{post:{requestBody:{content:{'application/json':{schema:{properties:props}}}}}},'/v1/videos/{id}':{get:{}}}};
 t.mock.method(global,'fetch',async (url,opts)=>{
   assert.equal(opts.headers,undefined);
   if(url==='https://wanapi.app/pricing')return new Response('<a href="/models/seedance-3-0"></a>'+table+['A','B','C'].map(n=>table.replace('Seedance 3.0',n)).join(''));
   assert.equal(url,'https://wanapi.app/models/seedance-3-0/openapi.json');
   return Response.json(doc)
 });
 const all=await sync.discover();sync.install(JSON.parse(JSON.stringify(all)));
 assert.equal(api.build({...base,model:'seedance-3-0'}).model,'bytedance/seedance-3.0');
 assert.equal(api.build({...base,model:'seedance-3-0',lowModeration:true}).providerOptions.bytedance.content_filter,false);
 assert.equal(api.validateTask('seedance-3-0',task),'/v1/videos/'+task);
 assert.equal((await api.quote({...base,model:'seedance-3-0'})).usd,.6);
 assert.equal(sync.parseSpec('bad',{...doc,paths:{'/random/admin':{post:{}}}}),undefined)
 props.providerOptions.properties.bytedance.properties.content_filter={type:'boolean',const:true};
 const fixed=sync.parseSpec('seedance-3-0',doc);
 assert.deepEqual(fixed.safetyFlags,[]);
 sync.install([fixed]);
 assert.equal(api.build({...base,model:'seedance-3-0',lowModeration:true}).providerOptions.bytedance.content_filter,undefined);
});

