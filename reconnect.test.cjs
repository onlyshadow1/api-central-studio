'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/public/studio.js','utf8');
function editor(){
 const elements={},calls=[],timers=new Set();
 const ctx=vm.createContext({
   $:id=>elements[id]??={hidden:true},busy:false,provider:{id:'sogni'},accountRevision:1,
   connected:true,saved:true,wallet:{},document:{hidden:false},navigator:{onLine:true},
   setTimeout(fn){timers.add(fn);return fn},clearTimeout(fn){timers.delete(fn)},
   async fetch(path){calls.push(path);throw TypeError('Failed to fetch')},
   async refresh(){calls.push('refresh')},walletUI(){calls.push('wallet')},
   estimate(){calls.push('estimate')}
 });
 vm.runInContext(source.slice(source.indexOf('let reconnectTimer'),source.indexOf('function modal(')),ctx);
 return {ctx,elements,calls,timers}
}
test('local outage retries only server info, never uploads or paid submissions',async()=>{
 const {ctx,elements,calls,timers}=editor();
 await assert.rejects(ctx.post('generate'),/history/);
 await assert.rejects(ctx.post('quote'),/Keep this tab open/);
 assert.equal(timers.size,1);assert.equal(elements.serverIssue.hidden,false);
 await ctx.checkServer();assert.equal(timers.size,1);
 ctx.fetch=async path=>{calls.push(path);return {ok:true,json:async()=>({connected:true,saved:true})}};
 await elements.retryServer.onclick();
 assert.deepEqual(calls,['/generate','/quote','/info','/info','refresh']);
 assert.equal(elements.serverIssue.hidden,true);assert.equal(timers.size,0)
});
test('a provider error stays distinct from a local network failure',async()=>{
 const {ctx,timers}=editor();
 ctx.fetch=async()=>({ok:false,json:async()=>({error:'Invalid resolution'})});
 await assert.rejects(ctx.post('quote'),/Invalid resolution/);
 assert.equal(timers.size,0)
});
test('network return coalesces changes and waits for a paid operation to finish',async()=>{
 const {ctx,calls,timers,elements}=editor();
 const tick=async()=>{const [fn]=timers;timers.delete(fn);fn();await new Promise(resolve=>setImmediate(resolve))};
 ctx.fetch=async path=>{calls.push(path);return {ok:true,json:async()=>({connected:true,saved:true})}};
 ctx.busy=true;ctx.networkReturned();ctx.networkReturned();
 assert.equal(timers.size,1);await tick();assert.deepEqual(calls,[]);assert.equal(timers.size,1);
 ctx.busy=false;await tick();assert.deepEqual(calls,['/info','refresh']);
 assert.equal(timers.size,0);assert.equal(elements.serverIssue.hidden,true)
});
test('offline or hidden tabs skip remote reads and recover the price when visible',async()=>{
 const {ctx,calls,timers}=editor();
 const tick=()=>{ctx.networkReturned();const [fn]=timers;timers.delete(fn);fn()};
 ctx.navigator.onLine=false;tick();ctx.navigator.onLine=true;ctx.document.hidden=true;tick();
 assert.deepEqual(calls,[]);
 ctx.document.hidden=false;ctx.connected=false;ctx.saved=false;ctx.price={offline:true};
 ctx.estimate=()=>calls.push('estimate');tick();assert.deepEqual(calls,['estimate'])
});
