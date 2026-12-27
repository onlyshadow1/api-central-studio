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
  function direction(still,motion,variation,short,framed=false){
    const index=Number.isSafeInteger(variation)&&variation>=0?variation:0;
    const pick=list=>{
      const i=index%list.length;
      if(framed&&list===variations.close&&i===2)return 'Ease into one gesture slightly later.';
      if(framed&&list===variations.subtle&&i===0)return 'Soften one visible gesture slightly.';
      return list[i]
    };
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
  // The crop is the lowest point seen across the sampled frames. Use positive
  // evidence for a cutoff. An unclassified video keeps the saved descriptions.
  const levels=['face','chest','waist','hips','thigh','knee','calf','ankle','full'];
  // The pad's three axes are relative controls. Treat tiny offsets as the
  // center detent so resetting the pad restores the exact original draft.
  function adjustment(value){
    const axis=v=>Number.isFinite(v)&&Math.abs(v)>.05?Math.max(-1,Math.min(1,v)):0;
    const height=axis(value?.height),roll=axis(value?.roll),distance=axis(value?.distance);
    return height||roll||distance?{height,roll,distance}:null
  }
  function targetShot(source,override){
    const pad=adjustment(override);
    if(!pad)return source||{crop:'unknown'};
    // Do not reuse prose describing the old distance, tilt or camera height.
    // Keep the action, motion and the original visibility evidence separate.
    const shot={crop:'unknown',...source,framing:''};
    if(pad.height)shot.angle=pad.height>0?'high':'low';
    const index=levels.indexOf(shot.crop);
    if(pad.distance&&index>=0){
      const steps=Math.sign(pad.distance)*Math.round(Math.abs(pad.distance)*3);
      const target=Math.max(0,Math.min(levels.length-1,index-steps));
      shot.crop=levels[target];
      // Zooming out is a request for new space, not evidence of footwear.
      if(target<index||(index<levels.length-1&&shot.footwear!==true))shot.footwear=false
    }
    if(index<0&&pad.distance<0&&shot.footwear!==true)shot.footwear=false;
    return shot
  }
  const fold=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('_',' ');
  const shoes=/\b(?:sneakers?|trainers?|footwear|shoes?|loafers?|boots?|booties|sandals?|heels?|flip[- ]flops?|slippers?|socks?|shoelaces?|anklets?|feet|foot|barefoot|toes?|tenis|cal[cz]ados?|sapatos?|botas?|sandalias?|chinelos?|sapatilhas?|meias?|tornozeleiras?|pes|zapatos?|zapatillas?|tacones?|calcetines?|pies)\b/;
  const lower=/\b(?:skirts?|miniskirts?|shorts?|skorts?|jeans|leggings?|trousers|pants|tights|stockings|thongs?|panties|briefs|underpants|lower (?:body|half|garment)|bottoms?|thighs?|legs?|saias?|minissaias?|calcas?|bermudas?|calcinhas?|pernas?|coxas?|faldas?|minifaldas?|pantalon(?:es)?|bragas?|muslos?|piernas?)\b/;
  const middle=/\b(?:belts?|waist(?:bands?)?|hips?|midriff|navel|cintos?|cintura|quadris|umbigo|cinturones?|caderas?|ombligo)\b/;
  const upper=/\b(?:shirts?|tees?|(?<!low[ -]|high[ -])tops?|blouses?|dresses|dress|jackets?|sweaters?|coats?|hoodies?|bras?|sleeves?|camisetas?|camisas?|blusas?|vestidos?|casacos?|sutias?|chaquetas?|abrigos?|mangas?)\b/;
  const other=/\b(?:hats?|glasses|sunglasses|hair|headbands?|earrings?|necklaces?|rings?|bracelets?|watches|watch|(?:hand|shoulder|crossbody)?bags?|backpacks?|oculos|brincos?|colar(?:es)?|pulseiras?|relogios?|bolsas?|gafas|pendientes|collares?|pulseras?|bolsos?)\b/;
  const outOfFrame=[
    [1,upper],[2,middle],[3,lower],
    [5,/\b(?:knees?|joelhos?|rodillas?)\b/],
    [6,/\b(?:calf|calves|shins?|panturrilhas?|pantorrillas?)\b/],
    [7,/\b(?:ankles?|tornozelos?|tobillos?)\b/]
  ];
  function hidden(shot){
    const level=levels.indexOf(shot?.crop);
    const patterns=outOfFrame.filter(([min])=>level>=0&&level<min).map(([,pattern])=>pattern);
    if(shot?.footwear===false||(level>=0&&level<levels.indexOf('full')&&shot.footwear!==true))patterns.push(shoes);
    return patterns
  }
  function visibleInShot(item,shot){
    if(!item||item.mode==='missing'||item.mode==='keep')return true;
    const patterns=hidden(shot),text=fold(clean(item?.name)+' '+clean(item?.text));
    if(!patterns.some(p=>p.test(text)))return true;
    // A bag with a matching pair of shoes is still a bag. Keep mixed cards and
    // remove only the out-of-frame instructions from their descriptions.
    return [upper,middle,lower,other].some(p=>!patterns.includes(p)&&p.test(text))
  }
  function visibleText(raw,patterns){
    const value=clean(raw),omit=s=>patterns.some(p=>p.test(fold(s)));
    if(!value||!patterns.length||!omit(value))return value;
    // Work on individual list entries inside the affected sentence only.
    // E.g. remove the third item from "tee, skirt and sneakers if visible".
    return value.split(/(?<=[.!?;])\s+|\n+/u).map(segment=>{
      if(!omit(segment))return segment;
      const pieces=segment.split(/(\s*(?:,|[+&])\s*|\s+(?:and|or|along with|paired with|with|plus|e|ou|com|y|o|con)\s+)/iu);
      let result='';
      let skipped=false;
      for(let i=0;i<pieces.length;i+=2){
        let part=pieces[i].trim();
        if(skipped||!result)part=part.replace(/^(?:and|or|e|ou|y|o)\s+/iu,'');
        if(!part)continue;
        if(omit(part)){skipped=true;continue}
        if(/^(?:(?:only )?if (?:visible|in frame|shown)|se vis[ií]ve(?:l|is)|si (?:se ven?|son visibles?)|include|wear|keep)[.!]?$/iu.test(part))continue;
        // Details after a removed item can be modifiers of that same item.
        if(skipped&&![upper,middle,lower,other].some(p=>p.test(fold(part))))continue;
        if(result)result+=skipped?', ':pieces[i-1];
        result+=part;
        skipped=false
      }
      return sentence(result.replace(/[;,]+$/,''))
    }).filter(Boolean).join(' ')
  }
  function cropName(shot){
    if(!levels.includes(shot.crop))return '';
    if(shot.crop==='full')return 'full-body shot';
    if(shot.crop==='face')return 'face close-up';
    return 'crop at '+(shot.crop==='thigh'?'mid-thigh':'the '+shot.crop)
  }
  function cameraTarget(shot,pad,locked){
    const parts=[],edge=cropName(shot);
    if(pad.height){
      const degrees=Math.round(Math.abs(pad.height)*30);
      parts.push((pad.height>0?'a high angle looking down ':'a low angle looking up ')+degrees+'°')
    }else if(['eye-level','high','low','overhead'].includes(shot.angle))parts.push((/^[oe]/.test(shot.angle)?'an ':'a ')+shot.angle+' viewpoint');
    if(pad.roll)parts.push('a '+Math.round(Math.abs(pad.roll)*20)+'° '+(pad.roll>0?'clockwise':'counterclockwise')+' roll');
    if(pad.distance){
      const intensity=Math.abs(pad.distance)<.34?'slightly ':Math.abs(pad.distance)>.66?'much ':'';
      parts.push('the camera '+intensity+(pad.distance>0?'closer':'farther back'))
    }
    if(edge&&!(locked&&shot.changes&&!pad.distance)){
      parts.push(shot.changes&&!locked?'a changing crop no wider than the '+edge:'a '+edge)
    }else if(!pad.distance)parts.push(locked?'the opening crop':'the source crop');
    const last=parts.pop();
    return parts.length?parts.join(', ')+' and '+last:last
  }
  function shotDirection(shot,locked,short,patterns,target){
    const crop=levels.includes(shot.crop)?shot.crop:'';
    const angle=['eye-level','high','low','overhead'].includes(shot.angle)?shot.angle:'';
    const view=['front','side','back','three-quarter'].includes(shot.view)?shot.view:'';
    const movement={handheld:'handheld movement',static:'fixed camera',pan:'pan',tilt:'tilt',tracking:'tracking movement',zoom:'zoom'};
    const cues=[];
    if(angle)cues.push(angle==='overhead'?'overhead angle':angle+' camera angle');
    if(view)cues.push(view+' view');
    if(!locked)cues.push(Object.hasOwn(movement,shot.camera)?movement[shot.camera]:'camera movement');
    const line=[];
    if(target){
      line.push('Frame the performance in @Video1 with '+target+'.');
      if(!locked&&Object.hasOwn(movement,shot.camera))line.push('Retain the '+movement[shot.camera]+'.');
    }else{
      line.push('Match the '+(locked?'opening ':'')+'framing of @Video1'+(cues.length?', '+cues.join(', '):'')+'.');
      if(crop&&!(locked&&shot.changes)){
        const edge='a '+cropName(shot);
        line.push(shot.changes?'Follow the changing crop, widening only to '+edge+'.':'Keep '+edge+'.');
      }
    }
    const detail=text=>{
      if(typeof text!=='string'||/[<>@#]/.test(text))return '';
      return visibleText(text,patterns)
    };
    const framing=detail(shot.framing),action=detail(shot.action);
    if(!short)line.push(target?'Keep the performer at the same horizontal position in frame.':'Preserve the subject’s position in frame, scale and headroom.');
    if(framing&&(!locked||(!shot.changes&&shot.camera==='static')))line.push(sentence(framing));
    if(action)line.push(sentence(action));
    return line.join(' ')
  }
  function shotSummary(shot){
    return shot?shotDirection(shot,false,true,hidden(shot)):''
  }
  function sceneDirection(mode,adjusted=false){
    if(adjusted&&mode==='exact')return 'Keep the layout, objects, colors and light. Reproject the scene from the chosen viewpoint.';
    if(adjusted&&mode!=='free')return 'Keep the setting type and layout. Vary smaller details and use the chosen viewpoint.';
    if(mode==='exact')return 'Recreate the same setting, object positions, materials, colors and light. Preserve its geometry.';
    if(mode==='free')return 'Use the mood and light only. Design a different location with a new layout, furniture and materials.';
    return 'Keep the setting type, perspective and main layout. Vary the decor and smaller objects.';
  }

  // A gallery title can be the only written clue to a garment. Never create
  // prompt bindings or copy a filename from a title.
  function titleOf(value){
    const label=clean(value);
    return label&&/^[\p{L}\p{M}\p{N} '&’()+-]{1,65}$/u.test(label)?' (“'+label+'”)':'';
  }
  function compose({name,identity,faceCount,roles,outfit,accessories=[],scene,motion,camera,notes,limit=2000,sourceKind='video',variation=0,shot,cameraOverride}={}){
    // Match the editor's per-kind numbering. Inactive tabs can still hold files.
    const still=sourceKind==='image';
    if(still)shot=null;
    const pad=!still&&adjustment(cameraOverride);
    if(pad)shot=targetShot(shot,pad);
    const locked=camera==='locked',target=pad?cameraTarget(shot,pad,locked):'';
    const patterns=hidden(shot);
    const describe=text=>visibleText(text,patterns);
    const title=name=>patterns.some(p=>p.test(fold(clean(name))))?'':titleOf(name);
    const items=accessories.filter(item=>item?.mode==='image'&&size(item.count)&&visibleInShot(item,shot));
    const layered=items.length>0;
    let next=still?2:1;
    const images=n=>Array.from({length:size(n)},()=>'@Image'+next++).join(', ');
    function replacement(group,what){
      const text=describe(group?.text);
      if(what==='setting'&&group?.variation&&(group.mode==='image'||group.mode==='text'&&text)){
        const refs=group.mode==='image'?images(group.count):'';
        if(group.mode==='image'&&!refs)return '';
        const source=refs?'Use the setting from '+refs+'. ':'Change the setting. ';
        return source+(text?sentence(text)+' ':'')+sceneDirection(group.variation,!!pad)+' Ignore people and their reflections in the setting.';
      }
      if(group?.mode==='text'&&text)return 'Replace the '+what+'. '+sentence(text);
      if(group?.mode!=='image')return '';
      const tags=images(group.count);
      if(!tags)return '';
      const label=what==='outfit'&&!text?title(group.name):'';
      return (what==='outfit'&&layered?'Use the base outfit':'Use only the '+what)+' from '+tags+label+'.'+(text?' '+sentence(text):'');
    }
    const cardTags=Array.from({length:size(faceCount)},()=>images(1));
    const cards=cardTags.length;
    function characterCards(concise){
      return cardTags.map((tag,i)=>{
        const face=roles?.[i]==='face',body=roles?.[i]==='body';
        if(concise)return tag+(face?' face/hair':body?' build/skin':' face/body');
        return tag+' for '+(face?'face and hair only':body?'body proportions and skin details only':'face and body')
      }).join(', ')
    }
    const clothes=visibleInShot(outfit,shot)?replacement(outfit,'outfit'):'';
    // Bind once, in upload order, even if the compact prompt is needed.
    const additions=items.map(item=>{
      const from=images(item.count)+title(item.name);
      const text=describe(item.text);
      const action=item.placement==='under'?
        'Wear the item from '+from+' underneath the base outfit. Keep it naturally covered.':
        'Add only the accessory from '+from+'.';
      return action+(text?' '+sentence(text):'');
    });
    const place=replacement(scene,'setting');
    const person=clean(name)||'the character';

    function build(short){
      const concise=short&&shot;
      const lines=still?[]:['One continuous shot.'];
      if(!still&&camera==='locked')lines.push('Fixed shot, camera static, position unchanged.');
      if(cards&&!concise)lines.push('Only the selected character cards define '+person+'’s face, body and markings.');
      if(still){
        lines.push(short?'Make one photo with the angle, crop and scale of @Image1.':
          'Make one natural photograph using @Image1 for the base pose, viewpoint and composition. Match the lens perspective, subject scale, headroom, crop, exposure and texture.');
      }else if(shot){
        lines.push(shotDirection(shot,locked,short,patterns,target));
      }else if(camera==='locked'){
        lines.push(short?'Use the opening crop and performance of @Video1.':
          'Match the opening height, tilt, headroom and lower crop of @Video1. Follow the performance while keeping background landmarks fixed. No zooms or reframing.');
      }else lines.push(short?'Follow the performance, framing and camera movement of @Video1.':
        'Follow the performance and camera movement in @Video1. Match the lens perspective, camera height, tilt, headroom and lower crop.');
      if(cards){
        const intro=concise?'Replace the person with '+person+' from these cards alone. ':'Replace the whole person. Use ';
        lines.push(intro+characterCards(concise)+'.'+(short?'':' Each card grid shows one identity.'));
      }else{
        lines.push('Keep the original subject’s identity.');
        if(clothes||place||layered)lines.push('Each change overrides only its assigned role, including reflections.')
      }
      const continuity=still?'in reflections':'in every frame and reflection';
      if(shot&&(layered||clothes)){
        lines.push(clothes||'Keep the original outfit as the base outfit.',...additions);
        const exclude=layered?'Ignore accessory models and unrelated clothing.':'Ignore clothing in all other references.';
        lines.push(concise?'Match only the selected visible garments.':'Match only what fits the crop. Preserve visible garments, cut, color and logos '+continuity+'. '+exclude);
      }else if(layered){
        lines.push(clothes||'Keep the original outfit as the base outfit.');
        lines.push(...additions);
        lines.push('Keep all layers '+continuity+'. Ignore accessory models and unrelated clothing.'+
          (short?' Match every base garment and hem.':' Preserve every base garment, including cut, hem, fabric, color and logos. Fit additions naturally without replacing any garment.'));
      }else if(clothes){
        const exclude=outfit.mode==='image'?'Ignore clothing in all other references.':'Ignore clothing in every reference.';
        lines.push(clothes+' '+exclude+(short?' Match each garment and hem '+continuity+'.':
          ' Replace the entire outfit, including the lower half. Match each garment, length, hemline, color, lettering and logo '+continuity+'. Fit the fabric naturally.'));
      }else lines.push('Keep the original outfit.');
      if(cards){
        const traits=describe(identity);
        if(traits)lines.push(sentence(traits));
        lines.push(concise?'Never transfer features, build or tattoos from other people, even in reflections.':'Never borrow appearance, measurements or tattoos from the source person, outfit model or scene occupants. Include only marks and tattoos visible on character cards.');
        if(!concise)lines.push('Fit the pose, clothing and setting to this body.'+(short?'':
          (still?' Keep any covering objects in place.':' Maintain identity through turns and occlusion.')));
      }
      if(place){
        lines.push(place+(short?'':shot?' Match the new setting to the lens perspective, tilt and scale of the subject.':
          ' Replace the whole background'+(still?'':' from the first frame')+', including gaps around hair and arms. Align the horizon and floor with the camera angle and scale objects to the subject.'));
      }else lines.push('Keep the original surroundings and lighting.');
      lines.push(direction(still,motion,variation,short,!!shot));
      if(shot){
        lines.push(concise?'Fit light and perspective to the crop.':'Match light, depth and shadows within the crop.');
        if(!short&&shot.crop==='full'&&shot.footwear===true)lines.push('Keep planted feet grounded with natural contact shadows.')
      }else lines.push(short?'Match the light, scale, shadows and ground contact.':
        'Match light direction, color, contact shadows and depth of field across the scene.'+
        (still?' Keep a single coherent perspective and realistic occlusion.':' Keep planted feet anchored without sliding.'));
      if(clean(notes))lines.push(clean(notes));
      if(cards&&!concise)lines.push(shot?'Check visible features against the character cards alone, including in reflections.':short?'Check face, hair, neck, hands, skin, build and feet even in reflections.':
        'Check the face, hair, neck, hands, skin, proportions and feet against the character cards alone, including in reflections.');
      if(shot){
        const edge=cropName(shot);
        if(target)lines.push('Maintain '+target+' throughout.');
        else if(locked&&shot.changes)lines.push('Keep the opening framing fixed.');
        else if(edge){
          const angle=!short&&['low','high','eye-level','overhead'].includes(shot.angle)?' and '+shot.angle+' viewpoint':'';
          lines.push(shot.changes?'Follow the original framing changes up to a '+edge+'.':'Keep the original '+edge+angle+' throughout.')
        }
        else lines.push('Keep the original framing throughout.')
      }
      return lines.join('\n');
    }
    // Only shorten the generated directions. The editor checks the actual
    // provider limit after tag translation and can ask the user to shorten notes.
    const full=build(false);
    return full.length>limit?build(true):full;
  }
  return {compose,sceneDirection,visibleInShot,shotSummary,targetShot};
})();
if(typeof module!=='undefined')module.exports=CharacterPrompt;
