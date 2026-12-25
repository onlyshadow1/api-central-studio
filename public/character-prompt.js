'use strict';
const CharacterPrompt=(()=>{
  // Rotate the direction, never the attachment order. Each direction modifies
  // an existing action or pose so clips need no specific choreography.
  const variations={
    close:[
      'Relax the end of one gesture a fraction earlier.',
      'Soften one change in direction.',
      'Ease one shoulder into a gesture slightly later.',
      'Delay one release a fraction.',
      'Make one gesture a little smaller.',
      'Pause a fraction longer at a natural rest.'
    ],
    subtle:[
      'Soften one hand or shoulder gesture slightly.',
      'Begin one transition a touch later.',
      'Let one gesture settle a little earlier.',
      'Give one existing gesture a gentler arc.',
      'Linger briefly on one relaxed pose.',
      'Ease into one gesture a little more slowly.'
    ],
    freer:[
      'Improvise a softer path into one key pose and a crisper release.',
      'Improvise one longer transition followed by a shorter one.',
      'Improvise a rounder gesture with a quieter finish.',
      'Improvise the lead into one accent with a brief hesitation.',
      'Improvise a more compact gesture and a looser return.',
      'Improvise a slower start and a sharper finish to one gesture.'
    ],
    pose:[
      'Relax one shoulder slightly.',
      'Tilt the head a fraction while keeping the gaze.',
      'Soften the fingers of a free hand if visible.',
      'Turn the shoulders a few degrees.',
      'Ease the chin down a fraction.',
      'Shift the balance of the pose slightly.'
    ]
  };
  function direction(still,motion,variation,short){
    const index=Number.isSafeInteger(variation)&&variation>=0?variation:0;
    const pick=list=>list[index%list.length];
    if(still){
      if(motion==='match')return 'Match the exact pose, gaze, expression, hand positions and grip.';
      const pose=motion==='freer'?'Vary the angle of the torso within the same pose and crop.':
        'Keep the pose recognizable.';
      return pose+' '+pick(variations.pose)+' Preserve grip and points of contact.';
    }
    const action=motion==='match'?'Follow the sequence closely on the same beats. '+pick(variations.close):
      motion==='freer'?
      'Keep the opening, main actions, tempo and ending. '+pick(variations.freer):
      'Keep the actions and rhythm. '+pick(variations.subtle)+' Return to the next '+(short?'beat.':'accent.');
    return 'Perform a new second take. Never copy the motion exactly. '+action+(short?'':' Let hair and fabric follow through naturally.');
  }
  const clean=value=>typeof value==='string'?value.trim():'';
  const sentence=value=>value&&!/[.!?…]$/.test(value)?value+'.':value;
  const size=n=>Number.isInteger(n)&&n>0&&n<=50?n:0;
  function sceneDirection(mode){
    if(mode==='exact')return 'Recreate the same setting, object positions, materials, colors and light. Preserve its geometry.';
    if(mode==='free')return 'Use the mood and light only. Design a different location with a new layout, furniture and materials.';
    return 'Keep the setting type, perspective and main layout. Vary the decor and smaller objects.';
  }

  function compose({name,identity,faceCount,roles,outfit,scene,motion,camera,notes,limit=2000,sourceKind='video',variation=0}={}){
    // Match the editor's per-kind numbering. Inactive tabs can still hold files.
    const still=sourceKind==='image';
    let next=still?2:1;
    const images=n=>Array.from({length:size(n)},()=>'@Image'+next++).join(', ');
    function replacement(group,what){
      const text=clean(group?.text);
      if(what==='setting'&&group?.variation&&(group.mode==='image'||group.mode==='text'&&text)){
        const refs=group.mode==='image'?images(group.count):'';
        if(group.mode==='image'&&!refs)return '';
        const source=refs?'Use the setting from '+refs+'. ':'Change the setting. ';
        return source+(text?sentence(text)+' ':'')+sceneDirection(group.variation)+' Ignore people and their reflections in the setting.';
      }
      if(group?.mode==='text'&&text)return 'Replace the '+what+'. '+sentence(text);
      if(group?.mode!=='image')return '';
      const tags=images(group.count);
      if(!tags)return '';
      // A wardrobe name can be the only written clue to the garment. Keep
      // it separate from the reference syntax and never infer it from a file.
      const label=what==='outfit'&&!text?clean(group.name):'';
      const title=label&&/^[\p{L}\p{M}\p{N} '&’()+-]{1,65}$/u.test(label)?' (“'+label+'”)':'';
      return 'Use only the '+what+' from '+tags+title+'.'+(text?' '+sentence(text):'');
    }
    const cards=Array.from({length:size(faceCount)},(_,i)=>{
      const use=roles?.[i]==='face'?'face and hair only':roles?.[i]==='body'?'body proportions and skin details only':'face and body';
      return images(1)+' for '+use
    }).join(', ');
    const clothes=replacement(outfit,'outfit'),place=replacement(scene,'setting');
    const person=clean(name)||'the character';

    function build(short){
      const lines=still?[]:['One continuous shot.'];
      if(!still&&camera==='locked')lines.push('Fixed shot, camera static, position unchanged.');
      if(cards)lines.push('Only the selected character cards define '+person+'’s face, body and markings.');
      if(still){
        lines.push(short?'Make one photo with the angle, crop and scale of @Image1.':
          'Make one natural photograph using @Image1 for the base pose, viewpoint and composition. Match the lens perspective, subject scale, headroom, crop, exposure and texture.');
      }else if(camera==='locked'){
        lines.push(short?'Use the opening crop and performance of @Video1.':
          'Match the opening height, tilt, headroom and lower crop of @Video1. Follow the performance while keeping background landmarks fixed. No zooms or reframing.');
      }else lines.push(short?'Follow the performance, framing and camera movement of @Video1.':
        'Follow the performance and camera movement in @Video1. Match the lens perspective, camera height, tilt, headroom and lower crop.');
      if(cards){
        lines.push('Replace the whole person. Use '+cards+'.'+(short?'':' Each card grid shows one identity.'));
      }else{
        lines.push('Keep the original subject’s identity.');
        if(clothes||place)lines.push('Each change overrides only its assigned role, including reflections.')
      }
      if(clothes){
        const exclude=outfit.mode==='image'?'Ignore clothing in all other references.':'Ignore clothing in every reference.';
        const continuity=still?'in reflections':'in every frame and reflection';
        lines.push(clothes+' '+exclude+(short?' Match each garment and hem '+continuity+'.':
          ' Replace the entire outfit, including the lower half. Match each garment, length, hemline, color, lettering and logo '+continuity+'. Fit the fabric naturally.'));
      }else lines.push('Keep the original outfit.');
      if(cards){
        if(clean(identity))lines.push(sentence(clean(identity)));
        lines.push('Never borrow appearance, measurements or tattoos from the source person, outfit model or scene occupants. Include only marks and tattoos visible on character cards.');
        lines.push('Fit the pose, clothing and setting to this body.'+(short?'':
          (still?' Keep any covering objects in place.':' Maintain identity through turns and occlusion.')));
      }
      if(place){
        lines.push(place+(short?'':
          ' Replace the whole background'+(still?'':' from the first frame')+', including gaps around hair and arms. Align the horizon and floor with the camera angle and scale objects to the subject.'));
      }else lines.push('Keep the original surroundings and lighting.');
      lines.push(direction(still,motion,variation,short));
      lines.push(short?'Match the light, scale, shadows and ground contact.':
        'Match light direction, color, contact shadows and depth of field across the scene.'+
        (still?' Keep a single coherent perspective and realistic occlusion.':' Keep planted feet anchored without sliding.'));
      if(clean(notes))lines.push(clean(notes));
      if(cards)lines.push(short?'Check face, hair, neck, hands, skin, build and feet even in reflections.':
        'Check the face, hair, neck, hands, skin, proportions and feet against the character cards alone, including in reflections.');
      return lines.join('\n');
    }
    // Only shorten the generated directions. The editor checks the actual
    // provider limit after tag translation and can ask the user to shorten notes.
    const full=build(false);
    return full.length>limit?build(true):full;
  }
  return {compose,sceneDirection};
})();
if(typeof module!=='undefined')module.exports=CharacterPrompt;
