'use strict';
// Keep the underlying provider protocol, source files, drafts and prompts in
// their original form. Language changes apply only to presentation strings.
const CharacterI18n=(()=>{
 const dictionary=new Map(),rules=[],originals=new WeakMap(),attrKeys=['placeholder','title','aria-label','alt','label'];
 const locales=['en','pt-BR','es'],names=['English','Português (Brasil)','Español'];
 const storage='character-lab-locale';
 let lang=0;
 try{lang=Math.max(0,locales.indexOf(localStorage.getItem(storage)))}catch{}
 function add(rows){
   for(const [en,pt,es] of rows){
     if(en instanceof RegExp)rules.push([en,pt,es]);
     else dictionary.set(en,[en,pt,es])
   }
 }
 function t(value){
   if(!lang||typeof value!=='string'||!value.trim())return value;
   const key=value.trim(),entry=dictionary.get(key);
   let result=entry?.[lang];
   if(!result&&key.length<4000){
     for(const row of rules){
       row[0].lastIndex=0;
       if(row[0].test(key)){result=key.replace(row[0],row[lang]);break}
     }
   }
   return !result||result===key?value:value.slice(0,value.indexOf(key))+result+value.slice(value.indexOf(key)+key.length)
 }
 const skip='script,style,svg,[contenteditable=true],[translate=no],#languageControl,#labText,#providerName,#draftName,#model option,.textResult,.sourceName span,.draft-copy strong';
 function render(node,key=''){
   const el=key?node:node.parentElement;
   if(!el||el.closest(skip)||(!key&&el.matches('textarea')))return;
   const raw=key?el.getAttribute(key):node.data;
   if(!raw||!raw.trim())return;
   let states=originals.get(node);
   const old=states?.get(key);
   const source=old?.shown===raw?old.source:raw;
   let text=t(source);
   if(!key&&lang&&el.matches('#labMotion [data-key=match]'))text='Fiel';
   if(!key&&lang&&el.closest('#labSummary,.labCaption,#labWhich'))text=text.replace(/Choose a character|Blue gingham|Rose satin|White lace|Blush maxi|Tee & denim|Pink bedroom|Sunlit room|Poster wall|Classroom|Hallway|Back row/g,name=>t(name));
   if(text===raw)return;
   if(!states){states=new Map();originals.set(node,states)}
   states.set(key,{shown:text,source});
   if(key){el.setAttribute(key,text);return}
   if(el.tagName==='OPTION'&&!el.hasAttribute('value'))el.value=el.value;
   node.data=text
 }
 function walk(node){
   if(node.nodeType===3){render(node);return}
   if(node.nodeType!==1||node.matches(skip))return;
   for(const key of attrKeys)if(node.hasAttribute(key))render(node,key);
   for(const child of node.childNodes)walk(child)
 }
 const opts={childList:true,subtree:true,attributes:true,characterData:true,attributeFilter:attrKeys};
 const observer=new MutationObserver(changes=>{
   observer.disconnect();
   try{
     for(const m of changes){
       if(m.type==='attributes')render(m.target,m.attributeName);
       else if(m.type==='characterData')render(m.target);
       else for(const child of m.addedNodes)if(child.isConnected)walk(child)
     }
   }finally{observe()}
 });
 function observe(){if(lang)observer.observe(document.body,opts)}
 // Compact cloth flag icons also work on Windows systems without flag emoji.
 function flag(i,ref){
   const id='localFlag'+ref+i;
   const star=(x,y,r)=>'<path transform="translate('+x+' '+y+') scale('+r+')" fill="white" d="M0-1 .22-.3 .95-.3 .36.12 .58.81 0 .38-.58.81-.36.12-.95-.3-.22-.3Z"/>';
   let flag='';
   if(i===0){
     flag='<path fill="#fff" d="M0 0h40v28H0z"/>'+Array.from({length:7},(_,j)=>'<path stroke="#cc344d" stroke-width="2.08" d="M0 '+(j*4+2)+'h40"/>').join('')+
       '<path fill="#254991" d="M0 0h18v15H0z"/>'+Array.from({length:25},(_,j)=>star(2+j%5*3.35,2+Math.floor(j/5)*2.6,.94)).join('')
   }else if(i===1){
     flag='<path fill="#13a05a" d="M0 0h40v28H0z"/><path fill="#ffde42" d="M2.5 14 20 3 37.5 14 20 25Z"/><circle fill="#194494" cx="20" cy="14" r="7.2"/><path fill="none" d="M13.1 12Q20 10.7 26.7 17" stroke="#fff" stroke-width="1.6"/>'+[[17,15],[19,18],[21,16],[23.5,17.5],[22,11],[16,13.7],[24,18.6]].map(p=>star(...p,.73)).join('')
   }else{
     flag='<path fill="#d7253d" d="M0 0h40v28H0z"/><path fill="#ffcb29" d="M0 7h40v14H0z"/><path fill="#af2439" d="M9 12h7v4c0 4-7 4-7 0zM9 9l2 1 1.5-2L14 10l2-1-.6 2.1H9.6z"/><path fill="#fff4c1" d="M9 12h3.4v3H9zm3.5 3H16v1.3l-1.5 1.8h-2zM7 11h1v7H7zm10 0h1v7h-1z"/><circle cx="12.5" cy="15" r="1.3" fill="#375697"/>'
   }
   return '<svg class="langFlag" viewBox="0 0 40 30" aria-hidden="true"><defs><linearGradient id="'+id+'"><stop stop-color="#000" stop-opacity=".18"/><stop offset=".23" stop-color="#fff" stop-opacity=".13"/><stop offset=".6" stop-color="#000" stop-opacity=".15"/><stop offset=".92" stop-color="#fff" stop-opacity=".16"/></linearGradient><clipPath id="'+id+'c"><path d="M.8 4C15-3 24 9 39.2 2v23c-15 7-25-5-38.4 2Z"/></clipPath></defs><g clip-path="url(#'+id+'c)">'+flag+'<path d="M0 0h40v30H0z" fill="url(#'+id+')"/></g></svg>'
 }
 function install(){
   const originalConfirm=window.confirm.bind(window);
   window.confirm=msg=>originalConfirm(t(msg));
   const root=document.createElement('div');root.id='languageControl';root.translate=false;
   root.innerHTML='<button id="languageButton" aria-haspopup="true" aria-expanded="false" aria-controls="languageMenu"></button><div id="languageMenu" hidden></div>';
   document.querySelector('header').append(root);
   const button=root.firstChild,menu=root.lastChild;
   function closeMenu(){menu.hidden=true;button.setAttribute('aria-expanded','false')}
   function paint(){
     button.title=['Language','Idioma','Idioma'][lang]+' · '+names[lang];button.setAttribute('aria-label',button.title);
     button.innerHTML=flag(lang,'selected')+'<span>'+['EN','PT','ES'][lang]+'</span>'+icon('chevron-down');
     menu.innerHTML=names.map((n,i)=>'<button lang="'+locales[i]+'" aria-pressed="'+(lang===i)+'">'+flag(i,'menu')+n+(lang===i?icon('check'):'')+'</button>').join('');
     [...menu.children].forEach((b,i)=>b.onclick=()=>{
       lang=i;
       try{localStorage.setItem(storage,locales[i])}catch{}
       closeMenu();paint();button.focus();
       document.dispatchEvent(new CustomEvent('lab-language-change',{detail:locales[i]}))
     });
     document.documentElement.lang=locales[lang];
     observer.disconnect();
     try{walk(document.body)}finally{observe()}
   }
   button.onclick=()=>{menu.hidden=!menu.hidden;button.setAttribute('aria-expanded',!menu.hidden)};
   document.addEventListener('pointerdown',e=>{if(!root.contains(e.target))closeMenu()});
   root.addEventListener('keydown',e=>{
     if(e.key==='Escape'){closeMenu();button.focus()}
     if(['ArrowUp','ArrowDown'].includes(e.key)){
       e.preventDefault();menu.hidden=false;button.setAttribute('aria-expanded','true');
       const pos=[...menu.children].indexOf(document.activeElement);
       menu.children[pos<0?lang:(pos+(e.key==='ArrowUp'?2:1))%3].focus()
     }
   });
   root.onfocusout=e=>{if(e.relatedTarget&&!root.contains(e.relatedTarget))closeMenu()};
   paint()
 }
 document.addEventListener('DOMContentLoaded',install,{once:true});
 return {add,t,get locale(){return locales[lang]}}
})();
