'use strict';
const ReferenceOrder=(()=>{
 const kinds=['image','video','audio'];
 const words='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
 // HappyWan supports up to fifty image slots. Match a compound number before
 // its tens component so “#image twenty one” can never bind to image 20.
 for(const tens of ['twenty','thirty','forty','fifty']){
   words.push(tens,...words.slice(1,10).map(unit=>tens+'-'+unit));
 }
 // Accept horizontal spacing (including pasted nonbreaking spaces) without joining lines.
 // Exclude email addresses, stacked markers and tags inside URLs.
 const space=String.raw`[\p{Zs}\t]*`;
 const marker=String.raw`(?<![\p{L}\p{M}\p{N}_@#])(?<!\b(?:https?://|www\.)[^\s<>"()@#]*)[@#]`+space;
 const kind='('+kinds.join('|')+')',gap=space+'(?:[_-]'+space+')?';
 const spellings=words.slice().reverse().join('|').replaceAll('-',String.raw`[-_\p{Zs}\t]*`);
 const number=String.raw`(\d+|`+spellings+'|(?<=_)removed)';
 const pattern=new RegExp(marker+kind+gap+number+String.raw`(?![\p{L}\p{M}\p{N}_])`,'giu');
 const suffix=new RegExp(number+'$','iu');
 const prefix=new RegExp(marker+'(?:'+kind+gap+')?(?:(?:twenty|thirty|forty|fifty)'+gap+')?[a-z0-9_-]*$','iu');
 const atStart=new RegExp('^'+pattern.source,'iu');
 const wordIndex=new Map(words.map((w,i)=>[w.replace('-',''),i]));
 function index(raw){
   return wordIndex.get(raw.toLowerCase().replace(/[\s_-]/g,''))??Number(raw)
 }
 function parse(prompt,positions=false){
   return Array.from(prompt.matchAll(pattern),m=>{
     const ref={token:m[0],kind:m[1].toLowerCase(),n:index(m[2])};
     if(positions)ref.offset=m.index;
     return ref
   })
 }
 function replace(prompt,fn){
   return prompt.replace(pattern,(token,k,raw,offset)=>fn(token,k.toLowerCase(),index(raw),offset))
 }
 // Keep the original range for insertion even when the query contains spaces.
 function partial(prompt,caret){
   const m=prefix.exec(prompt.slice(0,caret));
   if(!m)return null;
   const token=atStart.exec(prompt.slice(m.index))?.[0];
   const query=m[0].slice(1).trim().toLowerCase();
   const end=token?m.index+token.length:caret;
   return {start:m.index,end,query,complete:token===m[0]}
 }
 function matches(tag,query){
   const [r]=parse(tag);
   if(!r)return false;
   const key=query.replace(/[\s_-]/g,'');
   return (r.kind+r.n).startsWith(key)||!!words[r.n]&&(r.kind+words[r.n].replace('-','')).startsWith(key)
 }
 function tagStyle(format){
   if(format==='@image1')return 'sogni';
   if(format==='@image_1'||format==='@Image1')return format==='@Image1'
 }
 function label(kind,n,native=false){
   kind=kind.toLowerCase();
   if(native==='sogni')return '@'+kind+n;
   return native?'@'+kind[0].toUpperCase()+kind.slice(1)+n:'@'+kind+'_'+n
 }
 // Preserve the caret and selection when switching formats or pasting between providers.
 function convert(prompt,native,start=0,end=start){
   let left=start,right=end;
   const text=replace(prompt,(token,k,n,offset)=>{
     if(!Number.isSafeInteger(n))return token;
     const result=label(k,n,native);
     function shift(pos){
       const i=pos-offset;
       if(i<=0)return 0;
       if(i>=token.length)return result.length-token.length;
       const nameStart=token.search(/[a-z]/i),nameEnd=nameStart+k.length;
       if(i<=nameEnd)return Math.max(1,i-nameStart+1)-i;
       const oldNumber=nameEnd+token.slice(nameEnd).search(/[a-z0-9]/i);
       const newNumber=result.length-String(n).length;
       return Math.min(result.length,newNumber+Math.max(0,i-oldNumber))-i
     }
     left+=shift(start);right+=shift(end);
     return result
   });
   return {prompt:text,start:left,end:right}
 }
 // Keep the user's notation in the editor. Only conversion to a provider changes it.
 function renumber(token,n){
   return token.replace(suffix,raw=>{
     if(/^\d/.test(raw))return String(n).padStart(raw[0]==='0'?raw.length:0,'0');
     const word=words[n]||String(n);
     if(raw===raw.toUpperCase())return word.toUpperCase();
     return /^[A-Z]/.test(raw)?word[0].toUpperCase()+word.slice(1):word
   })
 }
 const group=(refs,kind)=>refs.filter(r=>r.kind===kind);
 // Resolve against the original list, never a partially rewritten prompt.
 function remap(before,after,prompt){
   const maps={};
   for(const kind of kinds){
     const next=group(after,kind);
     maps[kind]=group(before,kind).map(r=>next.indexOf(r)+1)
   }
   return replace(prompt,(token,k,n)=>{
     const index=maps[k][n-1];
     // A gap must never silently rebind to the file compacted into its old position.
     if(index===0)return label(k,'removed');
     return !index||index===n?token:renumber(token,index)
   })
 }
 function move(refs,prompt,from,to,followFiles=true){
   if(!refs[from]||!refs[to]||from===to)return {refs,prompt};
   const next=refs.slice();next.splice(to,0,next.splice(from,1)[0]);
   return {refs:next,prompt:followFiles?remap(refs,next,prompt):prompt}
 }
 function swapTags(refs,prompt,kind,a,b){
   const files=group(refs,kind);
   if(!kinds.includes(kind)||!files[a-1]||!files[b-1]||files[a-1].empty||files[b-1].empty||a===b)return {refs,prompt};
   return {refs,prompt:replace(prompt,(token,k,n)=>{
     if(k!==kind||(n!==a&&n!==b))return token;
     return renumber(token,n===a?b:a)
   })}
 }
 function remove(refs,prompt,index){
   const r=refs[index],next=refs.slice();
   if(!r)return {refs,prompt};
   const number=group(refs,r.kind).indexOf(r)+1;
   const used=kinds.includes(r.kind)&&parse(prompt).some(m=>m.kind===r.kind&&m.n===number);
   if(used){
     next[index]={role:r.role,kind:r.kind,empty:true,name:'Replace '+r.kind};
     return {refs:next,prompt}
   }
   next.splice(index,1);return {refs:next,prompt:remap(refs,next,prompt)}
 }
 function repair(refs,prompt,kind,number){
   const r=group(refs,kind)[number-1];
   if(!r||r.empty)return {refs,prompt};
   return {refs,prompt:replace(prompt,(token,k,n)=>k===kind&&Number.isNaN(n)?label(kind,number):token)}
 }
 function add(refs,prompt,ref,slotIndex){
   const next=refs.slice();
   const eligible=r=>r?.empty&&r.kind===ref.kind&&r.role===ref.role;
   const index=eligible(next[slotIndex])?slotIndex:next.findIndex(eligible);
   if(index===-1)next.push(ref);else next[index]=ref;
   return repair(next,prompt,ref.kind,group(next,ref.kind).indexOf(ref)+1)
 }
 function compact(refs,prompt){
   const next=refs.filter(r=>!r.empty);
   return {refs:next,prompt:remap(refs,next,prompt)}
 }
 return {move,remove,add,compact,remap,repair,swapTags,pattern,parse,replace,partial,matches,label,tagStyle,convert}
})();
if(typeof module!=='undefined')module.exports=ReferenceOrder;
