'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=f=>fs.readFileSync(__dirname+'/'+f,'utf8');
test('premium preflight checks full quote, including exact, short and missing balances',()=>{
 const server=src('server.cjs');
 const check=vm.runInNewContext('('+server.slice(server.indexOf('function checkPremium('),server.indexOf('const server=createServer('))+')');
 assert.throws(()=>check(33.3,{spark:4.6,totalSpark:529.6}),/28.7 more/);
 assert.throws(()=>check(33.3,{}),/Refresh/);
 assert.doesNotThrow(()=>check(33.3,{spark:33.3}));
});
test('premium warning reflects the shortfall and is absent on ordinary Spark models',()=>{
 const issue={hidden:true},ctx=vm.createContext({$:()=>issue,model:{premiumOnly:true},wallet:{spark:4.6,totalSpark:529.6}});
 vm.runInContext(src('public/sogni.js'),ctx);
 ctx.showSparkCost({credits:33.3});assert.equal(issue.hidden,false);assert.match(issue.textContent,/28.7 more/);
 issue.hidden=true;ctx.model.premiumOnly=false;ctx.showSparkCost({credits:33.3});assert.equal(issue.hidden,true);
});
