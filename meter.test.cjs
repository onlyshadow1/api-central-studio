const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/public/studio.js','utf8');
const elements={},get=k=>elements[k]??={style:{},setAttribute(k,v){this[k]=v}};
const harness=vm.createContext({$:get,estimate(){}});
vm.runInContext('let wallet,connected;'+src.slice(src.indexOf('const usd='),src.indexOf('async function refresh'))+src.slice(src.indexOf('function meter('),src.indexOf('const draft=createDraftStore(')),harness);
for(const [available,total,pct] of [[75,100,75],[0,0,0],[40,40,100],[0,200,0],[10,80,12.5]])test('Available '+available+' of '+total,()=>{
 harness.walletUI({credits:available,wallets:[{availableCredits:available,totalCredits:total,reservedCredits:total-available,billingScope:'personal'}]});
 assert.equal(get('fill').style.width,pct+'%');assert.ok(get('amount').textContent.includes(available+' cr'));assert.ok(get('amount').textContent.includes('$'+(available/40).toFixed(2)));assert.ok(get('total').textContent.includes('of '+total+' cr'));
 harness.walletUI(null);assert.equal(get('fill').style.width,'0%')
});

test('WanAPI displays actual account USD and key allowance without converting GenGen credits',()=>{
 const ctx=vm.createContext({$:get,estimate(){}});
 vm.runInContext("let wallet,connected,provider={id:'wanapi'};"+src.slice(src.indexOf('const usd='),src.indexOf('async function refresh'))+src.slice(src.indexOf('function meter('),src.indexOf('const draft=createDraftStore(')),ctx);
 ctx.walletUI({usd:25.42,availableUsd:4.5,keyRemainingUsd:4.5});
 assert.equal(get('amount').textContent,'$4.50 available');
 assert.equal(get('total').textContent,'$25.42 account');
 assert.match(get('balance').title,/\$4.50 remaining/);
 ctx.walletUI({usd:25.42,availableUsd:25.42,keyRemainingUsd:null});
 assert.match(get('balance').title,/No key limit/);
 ctx.walletUI(null);assert.equal(get('total').textContent,'Connect key')
});
