// Pixel sprites drawn once. Separate tail, ear, blink and breathing poses.
(() => {
  const canvas = document.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const ink='#090910', coat='#1c1c29', rim='#484861', shadow='#12121c', gold='#ffbe43';
  function frame(lift, blink, tail, ear) {
    ctx.clearRect(0,0,52,44);
    function box(c,x,y,w,h) {ctx.fillStyle=c;ctx.fillRect(x,y,w,h);}
    // Fill each row with integer pixels to keep the silhouette sharp at any scale.
    function poly(c,...pts) {
      const ys=pts.map(p=>p[1]);
      for(let y=Math.min(...ys);y<Math.max(...ys);y++) {
        const xs=[];
        pts.forEach(([x1,y1],i)=>{
          const [x2,y2]=pts[(i+1)%pts.length];
          if ((y1<=y)===(y2<=y)) return;
          xs.push(Math.round(x1+(x2-x1)*(y+.5-y1)/(y2-y1)));
        });
        xs.sort((a,b)=>a-b);
        for(let i=0;i<xs.length;i+=2)box(c,xs[i],y,xs[i+1]-xs[i],1);
      }
    }

    // Curled tail with a moving tip and a fixed base.
    const t=tail;
    function tailStroke(c,r){
      const path=[[29,38],[37,38],[41,36],[44,32],[45,28],[44+t,24],[41+t,22],[40+t,22]];
      for(let i=1;i<path.length;i++){
        const [x,y]=path[i-1],[xx,yy]=path[i];
        for(let k=0;k<=6;k++)box(c,Math.round(x+(xx-x)*k/6)-r,Math.round(y+(yy-y)*k/6)-r,2*r+1,2*r+1);
      }
    }
    tailStroke(ink,2);tailStroke(coat,1);
    box(rim,40+t,21,3,1);box(rim,45,27,1,3);
    poly(ink,[13,24],[31,24],[35,32],[36,38],[34,41],[10,41],[8,38],[9,32]);
    poly(coat,[14,26],[30,26],[34,33],[34,38],[32,40],[12,40],[10,38],[10,33]);
    box(rim,11,32,1,4);box(rim,32,32,1,4);
    box(shadow,13,30,18,9);box(ink,20,34,4,6);
    for(const x of [14,24]){
      box(ink,x,34,1,5);box(ink,x+5,34,1,5);
      box(coat,x+1,33,4,7);box(rim,x+1,38,3,1);
    }
    ctx.save();ctx.translate(0,-lift);
    // Mandarin collar and brass bell.
    box('#b93617',13,28,18,4);box('#ff692b',14,29,16,2);
    box(ink,19,30,6,5);box(gold,20,30,4,4);box('#fff2a9',20,30,2,1);box('#995023',21,33,2,1);
    for(const side of [0,1]){
      ctx.save();
      if(side){ctx.translate(44,0);ctx.scale(-1,1);}
      const e=side?ear:0;
      poly(ink,[5,18],[7-e*2,3+e*2],[10-e,3+e*2],[20,11]);
      poly(coat,[6,17],[8-e*2,4+e*2],[10-e,4+e*2],[18,11]);
      poly('#cb7683',[8,15],[9-e,7+e*2],[15,12]);
      poly('#ffafa4',[9,13],[10-e,9+e*2],[13,12]);
      ctx.restore();
    }
    poly(ink,[5,15],[13,10],[18,8],[27,8],[33,10],[39,15],[40,23],[37,27],[31,30],[13,30],[7,27],[4,23]);
    poly(coat,[6,15],[14,10],[18,9],[26,9],[32,10],[38,15],[39,23],[35,27],[30,29],[14,29],[9,27],[5,23]);
    poly(shadow,[6,22],[12,25],[22,27],[32,25],[38,22],[36,26],[30,29],[14,29],[8,26]);
    box(rim,17,10,7,1);box(rim,14,11,3,1);box(rim,11,13,2,1);
    box('#343446',23,11,4,1);
    for (const x of [11,27]) {
      if(blink) {
        box('#e7c65b',x,21,6,1);box('#e7c65b',x+1,20,4,1);
      } else {
        box(ink,x-1,17,8,6);box(ink,x,16,6,8);
        box(gold,x,17,6,6);box('#ffeb83',x,19,6,3);
        box(ink,x+2,17,3,5);box('#fff',x+1,17,2,2);box('#fff',x+4,21,1,1);
      }
      box('#b76474',x===11?8:33,23,3,1);
    }
    box('#ffaca8',21,22,2,1);
    box('#e5c5bc',21,23,2,1);box('#e5c5bc',19,24,2,1);box('#e5c5bc',23,24,2,1);
    box(rim,2,21,6,1);box(rim,3,25,5,1);box(rim,36,21,6,1);box(rim,36,25,5,1);
    ctx.restore();
    // An ivory pixel edge keeps the black silhouette legible over dark footage.
    const pixels=ctx.getImageData(0,0,52,44).data;
    for(let y=1;y<43;y++)for(let x=1;x<51;x++){
      const i=(y*52+x)*4+3;
      if(!pixels[i] && (pixels[i-4] || pixels[i+4] || pixels[i-208] || pixels[i+208]))box('#fff2df',x,y,1,1);
    }
    return ctx.getImageData(0,0,52,44);
  }
  const frames = Array.from({length:40},(_,i)=>frame(
    Number(i%20>=9),[13,14,34].includes(i),
    [0,1,2,3,2,1,0,-1][Math.floor(i/2)%8],Number([4,5,7,28].includes(i))));
  let index=0;
  ctx.putImageData(frames[0],0,0);
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
    setInterval(()=>ctx.putImageData(frames[++index%frames.length],0,0),120);
})();
