'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/public/provider-setup.js','utf8');
const {normalizeManual}=require('./compatible-models.cjs');

function editor(manual){
  const provider={id:'custom',name:'Test',models:[{id:'v',promptMax:1000}],
    custom:{protocol:'compatible',baseUrl:'https://example.test/v1',manual}};
  const nodes={},rows=[],requests=[],limits=[];
  const $=id=>id==='modelSearch'?null:nodes[id]??={value:'',isConnected:true,append:row=>rows.push(row),
    before(){},replaceChildren(){},querySelectorAll(){return []}};
  function createElement(tag){
    if(tag!=='fieldset')return {};
    const fields={};
    return {querySelector:selector=>fields[selector]??={value:'',parentElement:{}},
      set innerHTML(html){
        this.html=html;
        for(const [,key,value] of html.matchAll(/<input data-field="(\w+)"[^>]*value="([^"]*)"/g))
          this.querySelector('[data-field='+key+']').value=value;
        for(const [,key,value] of html.matchAll(/<select data-field="(\w+)">([^<]*)<\/select>/g))
          this.querySelector('[data-field='+key+']').value=value;
      }}
  }
  const setup=vm.runInNewContext(source+'\nProviderSetup',{
    $,all:()=>rows,provider,model:provider.models[0],document:{createElement},Option:class{},URL,
    connected:true,busy:false,checking:false,checks:[],draft:{canSwitch:()=>true},
    esc:v=>String(v??''),opt:(value,label,selected)=>selected?value:'',icon:()=>'',modal(){},notify(){},
    warn:assert.fail,setModel(){},renderCatalog(){},refreshPromptLimit:()=>limits.push(provider.models[0].promptMax),
    async post(route,input){
      assert.equal(route,'provider-update');
      requests.push(JSON.parse(JSON.stringify(input)));
      return {provider:{...provider,models:[{id:'v',promptMax:900}]}}
    }
  });
  return {setup,provider,rows,requests,limits,submit:()=>$('providerSetup').onsubmit({preventDefault(){}})}
}

test('editing, changing and clearing a prompt limit keeps the other manual settings',async()=>{
  const entry={id:'v',kind:'video-ref',rate:0.02,durations:[3,6],sizes:['720x1280'],tagFormat:'@image1'};
  const {setup,provider,rows,requests,submit}=editor([{...entry,promptMax:250}]);
  setup.setup(provider);
  const row=rows[0],field=row.querySelector('[data-field=promptMax]');
  assert.match(row.html,/data-field="promptMax" type="number" min="1" step="1"/);
  assert.equal(field.value,'250');
  for(const value of ['250','800','']){
    field.value=value;
    await submit();
    assert.deepEqual(normalizeManual(requests.at(-1).manual),[value?{...entry,promptMax:Number(value)}:entry])
  }
});
test('catalog refresh updates the active draft and an automatic limit remains blank in settings',async()=>{
  const {setup,provider,rows,limits}=editor([{id:'v',kind:'image'}]);
  await setup.check(true);
  assert.deepEqual(limits,[900]);
  setup.setup(provider);
  assert.equal(rows[0].querySelector('[data-field=promptMax]').value,'')
});
