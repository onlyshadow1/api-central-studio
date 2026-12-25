// Single capability list for the local UI and request validator.
(() => {
  'use strict';
  const role = (id, name, kind, min = 1, max = 1) => ({id, name, kind, min, max});
  const first = role('firstFrameImage', 'First frame', 'image');
  const seed = {id:'seed', name:'Seed', type:'number', default:'', min:0, max:2147483647};
  const audio = {id:'generateAudio', name:'Output sound', type:'boolean', default:true};
  const rewrite = {id:'promptExtend', name:'Prompt rewriting', type:'boolean', default:true};
  const seconds = max => Array.from({length:max-1}, (_, i) => i+2);
  const edition = (id, name) => {
    const spicy = id.endsWith('-spicy');
    return {
      id, name, output:'video', promptMax:spicy ? 20000 : 12000, promptRequired:!spicy,
      modes:[
        {id:'reference_to_video', name:'Multimodal reference', urls:true, roles:[
          role('referenceImages','Images','image',0,10),
          role('referenceVideos','Videos','video',0,5),
          role('referenceAudios','Audio','audio',0,5)
        ]},
        {id:'image_to_video', name:'Keyframes', roles:[
          {...first, min:spicy ? 0 : 1}, role('lastFrameImage','Last frame','image',0)
        ]},
        {id:'text_to_video', name:'Text to video', roles:[]}
      ],
      ratios:['adaptive','16:9','4:3','1:1','3:4','9:16'],
      resolutions:id.includes('-pro-') ? ['1080p','2k','4k'] : ['480p','720p','1080p'],
      durations:spicy ? [...seconds(30),-1] : seconds(30),
      options:[audio, seed, {...rewrite, default:spicy}]
    };
  };
  const models = [
    edition('wan-3.0-prime-pro-spicy', 'Wan 3.0 Prime Pro Spicy'),
    edition('wan-3.0-pro-spicy', 'Wan 3.0 Pro Spicy'),
    edition('wan-3.0-prime-spicy', 'Wan 3.0 Prime Spicy'),
    edition('wan-3.0-spicy', 'Wan 3.0 Spicy'),
    edition('wan-3.0-prime', 'Wan 3.0 Prime'),
    edition('wan-3.0', 'Wan 3.0'),
    {
      id:'wan2.7-i2v-spicy', name:'Wan 2.7 I2V Spicy', output:'video', promptRequired:true, promptMax:20000,
      modes:[{id:'image_to_video', name:'Image to video', roles:[first, role('referenceAudio','Reference audio','audio',0)]}],
      ratios:[], resolutions:['720p','1080p'], durations:seconds(15),
      options:[audio, seed, rewrite, {id:'negativePrompt',name:'Negative prompt',type:'text',default:''}]
    },
    {
      id:'wan-animate', name:'Wan Animate', output:'video', promptRequired:false, promptMax:20000,
      modes:[{id:'image_video_to_video', name:'Motion transfer', roles:[
        role('sourceImage','Subject image','image'), role('referenceVideo','Motion video','video')
      ]}],
      ratios:[], resolutions:['480p','720p'], durations:[], options:[seed]
    },
    {
      id:'wan-face-swap', name:'Wan Face Swap', output:'image', promptRequired:false, promptMax:0,
      modes:[{id:'face_swap', name:'Face swap', roles:[
        role('targetImage','Target image','image'), role('faceImage','Source face','image')
      ]}],
      ratios:[], resolutions:[], durations:[], options:[seed]
    }
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = models;
  else window.MODELS = models;
})();
