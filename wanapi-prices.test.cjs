'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {models}=require('./wanapi-models.cjs');
const {snapshot,calculate,parseRates}=require('./wanapi-prices.cjs');
const quote=opts=>calculate({model:'wan3.0-video',resolution:'720p',duration:5,...opts},{table:snapshot,offline:false});
test('All native WanAPI prices use standard rates unless low moderation is explicitly enabled',()=>{
 for(const m of models)for(const resolution of m.resolutions){
   for(const lowModeration of [undefined,false,'true',true]){
     const q=quote({model:m.id,resolution,lowModeration});
     const expected=lowModeration===true?snapshot.relaxed:snapshot.standard;
     assert.equal(q.usd,Number((expected[m.id][resolution]*5).toFixed(6)));
     assert.equal(q.holdUsd,q.usd)
   }
 }
 assert.equal(quote({}).usd,.225);
 assert.equal(quote({lowModeration:true}).usd,.275);
 assert.equal(quote({model:'wan3.0-video-prime'}).usd,.385);
 assert.equal(quote({model:'wan3.0-video-prime',lowModeration:true}).usd,.455);
 assert.equal(quote({model:'w3.0-video-pro',resolution:'2k'}).usd,.55);
 assert.equal(quote({model:'w3.0-video-prime-pro',resolution:'4k'}).usd,1.0075);
});
test('Video holds, fractional seconds, smart duration and batch pricing',()=>{
 const q=quote({refs:[{kind:'video',seconds:2.5},{kind:'audio',seconds:9}],outputs:3});
 assert.equal(q.usd,1.0125);assert.equal(q.holdUsd,4.05);
 assert.equal(quote({duration:-1,refs:[{kind:'video',seconds:6}]}).usd,1.35);
 assert.equal(quote({duration:-1,refs:[{kind:'video',seconds:6}],lowModeration:true}).usd,1.65);
 assert.throws(()=>quote({duration:29,refs:[{kind:'video',seconds:2}]}));
 assert.throws(()=>quote({resolution:'4k'}))
});
test('Rate parser verifies both columns, tolerates shuffled models and rejects changed layout',()=>{
 const html=Object.entries(snapshot.standard).reverse().map(([id,values])=>{
   const pro=id.endsWith('-pro');
   const cells=price=>'<td>$'+price+'</td><td>$'+(price*5).toFixed(4)+'</td>';
   const rows=Object.entries(values).map(([res,price])=>'<tr><th>'+res+'</th><td>$1</td>'+cells(price)+(pro?'':cells(snapshot.relaxed[id][res]))+'</tr>').join('');
   return '<a class="wan-text-link" href="/models/wan-3-0'+id.split('video')[1]+'"></a><table><thead>'+(pro?'Wan API':'nsfw_checker=truensfw_checker=false')+'</thead>'+rows+'</table>'
 }).join('');
 assert.deepEqual(parseRates(html),snapshot);
 assert.throws(()=>parseRates(html.replace('false','true')));
 assert.throws(()=>parseRates(html.replace('$0.0225','$0.99')));
 assert.throws(()=>parseRates(html.replace('$0.0275','$0.99')));
 assert.throws(()=>parseRates(html.replace('$0.2015','$0.99')))
});
