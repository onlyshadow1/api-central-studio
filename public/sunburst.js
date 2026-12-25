'use strict';
// One set of pixel rules for the editor, cost estimate and edit endpoint.
// https://developers.openai.com/api/docs/guides/image-generation#size-and-quality-options
const SunburstSize = (() => {
  const min = 655360, max = 8294400, edge = 3840, step = 16;
  function read(width, height) {
    const dimensions = [width, height];
    if (!dimensions.every(n => (typeof n === 'string' || typeof n === 'number') && /^[1-9]\d{0,5}$/.test(n)))
      throw Error('Enter a positive whole number for both width and height.');
    const [w,h] = dimensions.map(Number);
    if (Math.max(w,h) > edge) throw Error('Each side can be at most 3,840 px.');
    if (w % step || h % step) throw Error('Width and height must both be multiples of 16 px.');
    if (Math.max(w,h) > Math.min(w,h)*3) throw Error('Choose an aspect ratio between 1:3 and 3:1.');
    if (w*h < min || w*h > max) throw Error('Width × height must be between 655,360 and 8,294,400 pixels.');
    return w+'x'+h;
  }
  function ratio(w,h) {
    let a=+w,b=+h;
    while(b) [a,b]=[b,a%b];
    return (w/a)+':'+(h/a);
  }
  // Prefer the closest exact aspect match when resizing phone photos.
  // Offer a nearby valid pair otherwise. Only apply it on an explicit click.
  function suggest(width,height) {
    const w=+width,h=+height;
    if (![w,h].every(n=>Number.isSafeInteger(n)&&n>0&&n<=999999)) return null;
    const aspect=Math.max(1/3,Math.min(3,w/h));
    const scale=Math.max(Math.sqrt(min/(w*h)),Math.min(1,edge/Math.max(w,h),Math.sqrt(max/(w*h))));
    let best=null,score=Infinity;
    for(let x=step;x<=edge;x+=step){
      const low=Math.ceil(Math.max(min/x,x/3)/step)*step;
      const high=Math.floor(Math.min(max/x,x*3,edge)/step)*step;
      if(low>high)continue;
      const y=Math.max(low,Math.min(high,Math.round(x/aspect/step)*step));
      const error=Math.abs(Math.log((x/y)/aspect))*4+Math.abs(Math.log(x/(w*scale)))+Math.abs(Math.log(y/(h*scale)));
      if(error<score){score=error;best=[x,y]}
    }
    return best;
  }
  return {read,ratio,suggest};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SunburstSize;
