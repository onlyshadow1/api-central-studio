'use strict';
function attachMentions(p, getMedia, isEnabled, label, refreshCount) {
 const wrap=document.createElement('div'), mirror=document.createElement('div');
 const menu=document.createElement('div'), hint=document.createElement('div');
 wrap.className='mention-wrap'; mirror.className='mention-mirror';mirror.translate=false;mirror.setAttribute('aria-hidden','true');
 menu.id='mention-menu';menu.setAttribute('role','listbox');menu.setAttribute('aria-label','References');
 hint.className='mention-hint';hint.setAttribute('aria-hidden','true');
 p.before(wrap);wrap.append(mirror,p);document.body.append(menu,hint);
 p.setAttribute('aria-autocomplete','list');p.setAttribute('aria-controls',menu.id);
 menu.hidden=hint.hidden=true;
 let active=0,matches=[],range=null,composing=false,missing='',lastHover=null;
 const marks=[],highlights={};
 const native=!!globalThis.CSS?.highlights&&typeof Highlight==='function';
 if(native)for(const kind of ['image','video','audio','missing']){
   highlights[kind]=new Highlight();
   CSS.highlights.set('ref-'+kind,highlights[kind])
 }
 const media=()=>isEnabled()?getMedia().filter(r=>['image','video','audio'].includes(r.kind)):[];
 function find(list,kind,n){return list.filter(r=>r.kind===kind)[n-1]}
 function closeMenu(){menu.hidden=true;range=null;p.removeAttribute('aria-activedescendant')}
 function hideHint(){hint.hidden=true;lastHover=null;hint.replaceChildren()}
 // Older WebKit versions still need visible marks. Position the backgrounds
 // from the same text ranges, without introducing inline line-break changes.
 let fallback;
 if(!native){
   fallback=document.createElement('div');fallback.className='mention-backgrounds';
   fallback.setAttribute('aria-hidden','true');wrap.append(fallback)
 }
 function sync(){
   mirror.scrollTop=p.scrollTop;mirror.scrollLeft=p.scrollLeft;
   if(!fallback)return;
   const box=mirror.getBoundingClientRect(),parts=[];
   for(const {span,ref} of marks)for(const rect of span.getClientRects()){
     if(rect.bottom<box.top||rect.top>box.bottom)continue;
     const bg=document.createElement('i');bg.className=ref?.kind||'missing';
     Object.assign(bg.style,{left:(rect.left-box.left)+'px',top:(rect.top-box.top)+'px',
       width:rect.width+'px',height:rect.height+'px'});
     parts.push(bg)
   }
   fallback.replaceChildren(...parts)
 }
 function textRange(start,end){
   const r=document.createRange();
   r.setStart(mirror.firstChild,start);r.setEnd(mirror.firstChild,end);
   return r
 }
 function paint(){
   hideHint();closeMenu();missing='';
   const list=media(),s=p.value;
   // Inline elements can change line breaks by a fraction of a pixel per
   // tag. Match the textarea's single text run and paint ranges over it.
   marks.length=0;
   for(const group of Object.values(highlights))group.clear();
   mirror.textContent=s+(s.endsWith('\n')?'\u200b':'');
   if(isEnabled())for(const {token,kind,n,offset} of ReferenceOrder.parse(s,true)){
     const r=find(list,kind,n),ref=r?.empty?null:r;
     const span=textRange(offset,offset+token.length);
     marks.push({span,ref,token,held:r?.held});
     highlights[ref?kind:'missing']?.add(span);
     if(!ref&&!missing)missing=token;
   }
   sync();
   p.placeholder=p.dataset.hint?p.dataset.hint:isEnabled()?'Describe the scene, camera movement and action. Type @ or # to tag a reference…':'Describe the scene, camera movement, lighting and action…';
 }
 function preview(r){
   const el=document.createElement('span');el.className='mention-media '+r.kind;
   if(r.preview&&r.kind!=='audio'){
     const child=document.createElement(r.kind==='image'?'img':'video');
     if(r.kind==='video'){child.muted=true;child.preload='metadata';child.playsInline=true}else{child.alt='';child.referrerPolicy='no-referrer'}
     child.src=ReferenceDisplay.previewURL(r);
     el.append(child)
   }else el.textContent=r.kind==='video'?'▶':r.kind==='image'?'▧':'♫';
   return el
 }
 function describe(r){
   const name=document.createElement('b'),meta=document.createElement('small');name.textContent=label(r);
   meta.textContent=(r.seconds?Number(r.seconds.toFixed(2))+'s · ':'')+(r.file?r.name:r.url?decodeName(r.url):r.name);
   return [preview(r),name,meta]
 }
 function decodeName(url){try{const u=new URL(url);return decodeURIComponent(u.pathname.split('/').pop())||u.hostname}catch{return 'URL'}}
 function position(el,box){
   const view=window.visualViewport,top=view?.offsetTop||0,left=view?.offsetLeft||0;
   const bottom=top+(view?.height||innerHeight),right=left+(view?.width||innerWidth);
   const up=box.bottom+el.offsetHeight+10>bottom&&box.top-top>bottom-box.bottom;
   el.style.left=Math.max(left+8,Math.min(box.left,right-el.offsetWidth-10))+'px';
   el.style.top=Math.max(top+6,Math.min(bottom-el.offsetHeight-6,up?box.top-el.offsetHeight-6:box.bottom+6))+'px'
 }
 function highlight(){
   Array.from(menu.children).forEach((el,i)=>el.setAttribute('aria-selected',String(i===active)));
   const el=menu.children[active];if(!el)return;
   p.setAttribute('aria-activedescendant',el.id);
   if(el.offsetTop<menu.scrollTop)menu.scrollTop=el.offsetTop;
   if(el.offsetTop+el.offsetHeight>menu.scrollTop+menu.clientHeight)menu.scrollTop=el.offsetTop+el.offsetHeight-menu.clientHeight;
 }
 function partial(){
   if(!isEnabled()||p.selectionStart!==p.selectionEnd)return null;
   return ReferenceOrder.partial(p.value,p.selectionStart)
 }
 function suggest(){
   closeMenu();if(composing||document.activeElement!==p)return;
   const part=partial();if(!part||part.complete)return;
   const list=media().filter(r=>!r.empty);
   matches=list.filter(r=>ReferenceOrder.matches(label(r),part.query));
   if(!matches.length)matches=list.filter(r=>(r.url?decodeName(r.url):r.name||'').toLowerCase().includes(part.query));
   if(!matches.length&&part.query)return;
   range=part;active=0;menu.replaceChildren();
   if(!matches.length){const note=document.createElement('p');note.textContent='Add a reference above to tag it here.';menu.append(note)}
   matches.forEach((r,i)=>{
     const b=document.createElement('button');b.type='button';b.tabIndex=-1;b.id='mention-option-'+i;b.setAttribute('role','option');b.className=r.kind;
     b.append(...describe(r));b.onpointerdown=b.onmousedown=e=>e.preventDefault();b.onclick=()=>insert(r,part);
     menu.append(b)
   });
   const box=textRange(part.start,part.start+1).getBoundingClientRect();
   menu.hidden=false;menu.scrollTop=0;position(menu,box);if(matches.length)highlight()
 }
 function insert(r,replace=partial()){
   if(!media().includes(r))return;
   // A card click after a completed tag inserts another reference.
   if(replace?.complete)replace=null;
   const a=replace?.start??p.selectionStart,b=replace?.end??p.selectionEnd;
   const lead=/[\p{L}\p{M}\p{N}_@#.,;:!?]$/u.test(p.value.slice(0,a))?' ':'';
   const tail=/^[\s.,;:!?)}\]"'’”»]/.test(p.value.slice(b))?'':' ';
   const text=lead+label(r)+tail;
   if(p.maxLength>=0&&p.value.length+text.length-b+a>p.maxLength)return;
   p.focus({preventScroll:true});p.setRangeText(text,a,b,'end');refreshCount();closeMenu();
   requestAnimationFrame(sync)
 }
 // Clicking into an existing tag and deleting text are native edits. Never
 // leave a suggestion targeting a range from before the cursor moved.
 p.addEventListener('input',e=>{
   if(e.inputType==='insertText'&&!e.isComposing)suggest();
   else closeMenu()
 });
 p.addEventListener('pointerdown',()=>{closeMenu();hideHint()});
 p.addEventListener('compositionstart',()=>{composing=true;closeMenu()});
 p.addEventListener('compositionend',()=>{composing=false;suggest()});
 p.addEventListener('keydown',e=>{
   if(menu.hidden||composing)return;
   const here=partial();
   if(!here||here.start!==range?.start||here.end!==range.end||here.query!==range.query){closeMenu();return}
   if(e.key==='Escape'){e.preventDefault();closeMenu();return}
   if(!matches.length)return;
   if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();active=(active+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length;highlight()}
   else if(e.key==='Enter'||(e.key==='Tab'&&!e.shiftKey)){e.preventDefault();insert(matches[active],range)}
   else if(['ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key))closeMenu()
 });
 p.addEventListener('blur',()=>{closeMenu();hideHint()});
 p.addEventListener('scroll',()=>{sync();hideHint()});
 p.addEventListener('pointerleave',hideHint);
 function inspect(e){
   if(!menu.hidden||e.buttons)return;
   const mark=marks.find(m=>Array.from(m.span.getClientRects()).some(b=>e.clientX>=b.left&&e.clientX<=b.right&&e.clientY>=b.top&&e.clientY<=b.bottom));
   if(!mark)return hideHint();if(mark===lastHover)return;lastHover=mark;
   if(mark.ref){hint.className='mention-hint '+mark.ref.kind;hint.replaceChildren(...describe(mark.ref))}
   else{hint.className='mention-hint missing';hint.textContent=(mark.held?'Saved but unavailable in this mode · ':'Missing reference · ')+mark.token}
   hint.hidden=false;position(hint,mark.span.getBoundingClientRect())
 }
 p.addEventListener('pointermove',inspect);
 p.addEventListener('click',inspect);
 window.addEventListener('resize',()=>{closeMenu();hideHint();sync()});
 window.addEventListener('scroll',()=>{closeMenu();hideHint()});
 new ResizeObserver(sync).observe(p);
 document.fonts?.ready.then(sync);
 return {paint,insert,missing:()=>missing}
}
