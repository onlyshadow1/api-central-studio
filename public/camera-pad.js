'use strict';
// An adjustment belongs to one clip. Keep the source analysis intact so that
// centering the controls also restores the original prompt and crop.
const CameraPad=(()=>{
  const openEntries=new WeakSet();
  let sequence=0;
  const crops={face:'Face close-up',chest:'Chest up',waist:'Waist up',hips:'Hips up',thigh:'Mid-thigh up',knee:'Knees up',calf:'Calves up',ankle:'Ankles up',full:'Full body'};
  const angles={'eye-level':'Eye level',high:'High angle',low:'Low angle',overhead:'Overhead'};
  // Height of the visible figure in the guide's local SVG coordinates.
  const bottom={face:28,chest:44,waist:62,hips:79,thigh:95,knee:111,calf:126,ankle:139,full:153};
  function axis(n){
    const value=Number.isFinite(n)?Math.min(1,Math.round(Math.abs(n)*100)/100):0;
    return value>.05?Math.sign(n)*value:0
  }
  function normalized(value){
    return {height:axis(value?.height),roll:axis(value?.roll),distance:axis(value?.distance)}
  }
  function position(rect,x,y){
    return {height:axis(1-2*(y-rect.top)/rect.height),roll:axis(2*(x-rect.left)/rect.width-1)}
  }
  function nudge(current,key){
    switch(key){
      case 'ArrowUp':return {height:axis(current.height+.1)};
      case 'ArrowDown':return {height:axis(current.height-.1)};
      case 'ArrowRight':return {roll:axis(current.roll+.1)};
      case 'ArrowLeft':return {roll:axis(current.roll-.1)};
      case 'Home':return {height:0,roll:0};
    }
  }
  function mount(host,entry,changed){
    const id='cameraPad'+(++sequence);
    const root=document.createElement('div');
    root.className='cameraPad';
    // Static markup only. Clip and analysis data never enter HTML.
    root.innerHTML=`
      <button type="button" class="cpToggle" aria-controls="${id}" aria-label="Camera angle">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4"/><circle cx="12" cy="12" r="4.5"/><path d="M2 12h4m12 0h4"/></svg>
        <b>Camera angle</b><span class="cpSummary"></span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <div class="cpEditor" id="${id}" hidden>
        <div class="cpRow cpCrop">
          <span>Framing guide</span>
          <div><span class="cpFrom" title="Original crop"></span><span class="cpArrow" aria-hidden="true"> → </span><b class="cpTo"></b></div>
        </div>
        <div class="cpGrid">
          <div class="cpPad" tabindex="0" role="group" aria-label="Camera height and side tilt" aria-describedby="${id}Help ${id}Values">
            <div class="cpAxis" aria-hidden="true">
              <span class="cpHigh">High angle</span><span class="cpLow">Low angle</span>
              <svg class="cpLeft" viewBox="0 0 24 24"><path d="M3 11a9 9 0 1 1 3 8M3 4v7h7"/></svg>
              <svg class="cpRight" viewBox="0 0 24 24"><path d="M3 11a9 9 0 1 1 3 8M3 4v7h7"/></svg>
              <div class="cpKnob"></div>
            </div>
          </div>
          <svg class="cpGuide" viewBox="0 0 94 160" preserveAspectRatio="none" aria-hidden="true">
            <g class="cpFrame">
              <path class="cpHorizon" d="M-50 0H145V250H-50Z"/>
              <g class="cpFigure" fill="currentColor">
                <ellipse rx="9.3" ry="11" cy="11"/>
                <path d="M-4 20V25L-16 29Q-21 30 -22 38L-25 80Q-23 86 -20 80L-15 44L-12 58Q-18 74 -14 90L-10 138L-14 143Q-15 146 -11 146H-4L-2 111L0 85L2 111L4 146H11Q15 146 14 143L10 138L14 90Q18 74 12 58L15 44L20 80Q23 86 25 80L22 38Q21 30 16 29L4 25V20Z"/>
              </g>
            </g>
            <path d="M7 18V8h10M77 8h10v10M7 142v10h10m60 0h10v-10" fill="none" stroke="currentColor" stroke-width="1.5"/>
          </svg>
        </div>
        <div class="cpRow cpValues" id="${id}Values" aria-live="polite" aria-atomic="true">
          <div><span class="cpAngle"></span> <b class="cpHeight"></b></div>
          <div><span class="cpTilt"></span> <b class="cpRoll"></b></div>
        </div>
        <p id="${id}Help">Drag vertically to raise or lower the camera and sideways to tilt the frame. Use arrow keys for fine control.</p>
        <div class="cpRow cpDistance"><b>Camera distance</b><div><span class="cpDepth"></span> <b class="cpAmount"></b></div></div>
        <div class="cpTrack"><input type="range" min="-100" max="100" step="10" aria-label="Camera distance"></div>
        <div class="cpRow cpEnds"><span>Farther</span><span>Closer</span></div>
        <button type="button" class="cpReset">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 3 8M3 4v7h7"/></svg>
          <span>Reset to original</span>
        </button>
      </div>`;
    host.replaceChildren(root);
    const get=selector=>root.querySelector(selector);
    const toggle=get('.cpToggle'),editor=get('.cpEditor'),reset=get('.cpReset');
    const pad=get('.cpPad'),plane=get('.cpAxis'),knob=get('.cpKnob'),range=get('input');
    const text=(selector,value)=>{
      const node=get(selector);
      if(node.dataset.source!==value){node.textContent=value;node.dataset.source=value}
    };
    const expand=open=>{
      if(open)openEntries.add(entry);else openEntries.delete(entry);
      editor.hidden=!open;
      toggle.setAttribute('aria-expanded',String(open))
    };
    function refresh(){
      const controls=normalized(entry.cameraOverride);
      const {height,roll,distance}=controls,custom=!!(height||roll||distance);
      const shot=CharacterPrompt.targetShot(entry.shot,controls);
      const crop=crops[shot.crop]||'Follow source';
      const angle=angles[shot.angle]||'Camera height';
      const tilt=roll>0?'Tilt right':roll<0?'Tilt left':'Side tilt';
      const depth=distance>0?'Closer':distance<0?'Farther':'Original view';
      const degrees=Math.round(Math.abs(roll)*20);
      root.classList.toggle('cpCustom',custom);
      reset.disabled=!custom;
      text('.cpSummary',height?angle:roll?tilt:depth);
      text('.cpFrom',crops[entry.shot?.crop]||'Follow source');
      get('.cpFrom').hidden=get('.cpArrow').hidden=shot.crop===entry.shot?.crop||!crops[entry.shot?.crop];
      text('.cpTo',crop);
      text('.cpAngle',angle);
      text('.cpHeight',height?Math.round(Math.abs(height)*30)+'°':'');
      text('.cpTilt',tilt);
      text('.cpRoll',degrees+'°');
      text('.cpDepth',depth);
      text('.cpAmount',distance?Math.round(Math.abs(distance)*100)+'%':'');
      range.value=String(Math.round(distance*100));
      range.parentElement.style.setProperty('--cp-depth',(50+50*distance)+'%');
      knob.style.left=(50+50*roll)+'%';
      knob.style.top=(50-50*height)+'%';
      // A schematic guide, separate from the actual video preview. Use the
      // prompt's crop calculation, and move the horizon for camera height.
      const y=height||({high:.5,low:-.5,overhead:1}[shot.angle]||0);
      const scale=bottom[shot.crop]?150/bottom[shot.crop]:1.45+.45*distance;
      get('.cpHorizon').setAttribute('transform','translate(0 '+(80-65*y)+')');
      get('.cpFigure').setAttribute('transform','translate(47 10) scale('+scale+')');
      get('.cpFrame').setAttribute('transform','rotate('+(Math.sign(roll)*degrees)+' 47 80)');
    }
    function update(patch){
      const current=normalized(entry.cameraOverride);
      const next=normalized({...current,...patch});
      if(next.height===current.height&&next.roll===current.roll&&next.distance===current.distance)return;
      entry.cameraOverride=next;
      refresh();
      changed()
    }
    toggle.onclick=()=>expand(editor.hidden);
    reset.onclick=()=>update({height:0,roll:0,distance:0});
    range.oninput=()=>update({distance:range.valueAsNumber/100});
    pad.onkeydown=e=>{
      const next=nudge(normalized(entry.cameraOverride),e.key);
      if(next){e.preventDefault();update(next)}
    };
    editor.onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();expand(false);toggle.focus()}
    };
    let drag=null;
    function move(e){
      if(drag?.id!==e.pointerId)return;
      update(position(plane.getBoundingClientRect(),e.clientX-drag.dx,e.clientY-drag.dy))
    }
    pad.onpointerdown=e=>{
      if(drag||e.button!==0)return;
      pad.focus({preventScroll:true});
      pad.setPointerCapture(e.pointerId);
      const box=knob.getBoundingClientRect();
      const dx=e.clientX-box.left-box.width/2,dy=e.clientY-box.top-box.height/2;
      const hit=position(plane.getBoundingClientRect(),e.clientX,e.clientY);
      const grab=(hit.height||hit.roll)&&Math.hypot(dx,dy)<box.width/2;
      drag=grab?{id:e.pointerId,dx,dy}:{id:e.pointerId,dx:0,dy:0};
      move(e)
    };
    pad.onpointermove=move;
    pad.onpointerup=e=>{move(e);if(drag?.id===e.pointerId)drag=null};
    pad.onpointercancel=pad.onlostpointercapture=e=>{if(drag?.id===e.pointerId)drag=null};
    expand(openEntries.has(entry));
    refresh();
    return refresh
  }
  return {mount,position,nudge,normalized}
})();
if(typeof window!=='undefined')window.CameraPad=CameraPad;
if(typeof module!=='undefined')module.exports=CameraPad;
