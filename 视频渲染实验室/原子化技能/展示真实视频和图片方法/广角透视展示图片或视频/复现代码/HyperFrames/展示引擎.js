/* 本地 WebGL 镜头重映射 + Canvas 机壳；所有时间均可绝对 seek。 */
(async () => {
  'use strict';
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d', {alpha:false});
  const surface = document.createElement('canvas');
  const gl = surface.getContext('webgl', {alpha:false, antialias:false, preserveDrawingBuffer:true});
  if (!gl) throw new Error('当前浏览器不能创建 WebGL 上下文');
  const vertex = `attribute vec2 a; varying vec2 uv;
    void main(){uv=vec2((a.x+1.)*.5,(1.-a.y)*.5);gl_Position=vec4(a,0.,1.);}`;
  const shaderResponse=await fetch('shaders/crt.frag');
  if(!shaderResponse.ok)throw Error('无法加载本地 CRT 着色器');
  const fragment=await shaderResponse.text();
  function shader(type, source){
    const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;
  }
  const program=gl.createProgram();
  gl.attachShader(program,shader(gl.VERTEX_SHADER,vertex));
  gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
  const attr=gl.getAttribLocation(program,'a');gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);
  const texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  const uniforms={};
  function f(name,value){const loc=uniforms[name]??(uniforms[name]=gl.getUniformLocation(program,name));gl.uniform1f(loc,value);}
  function v(name,x,y){const loc=uniforms[name]??(uniforms[name]=gl.getUniformLocation(program,name));gl.uniform2f(loc,x,y);}
  const atlas=document.createElement('canvas');const ac=atlas.getContext('2d',{alpha:false});
  const cellWidth=Math.min(1440,Math.floor(gl.getParameter(gl.MAX_TEXTURE_SIZE)/4));
  const cellHeight=Math.floor(cellWidth*9/16);
  let config,records=[],lastTime=0,playing=false,previousStamp;
  const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,n));
  const ease=x=>{x=clamp(x);return x*x*x*(x*(x*6-15)+10);};
  const mix=(a,b,t)=>a+(b-a)*t;
  function waitEvent(el,event){return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(Error(`等待素材 ${event} 超时：${el.src}`)),20000);
    const good=()=>finish();const bad=()=>finish(Error(`素材读取失败：${el.src}`));
    function finish(error){clearTimeout(timer);el.removeEventListener(event,good);el.removeEventListener('error',bad);error?reject(error):resolve();}
    el.addEventListener(event,good,{once:true});el.addEventListener('error',bad,{once:true});
  });}
  function fit(el,x,y,w,h,mode){
    const sw=el.videoWidth||el.naturalWidth,sh=el.videoHeight||el.naturalHeight;
    const factor=(mode==='cover'?Math.max:Math.min)(w/sw,h/sh);
    ac.save();ac.beginPath();ac.rect(x,y,w,h);ac.clip();
    ac.fillStyle='#141414';ac.fillRect(x,y,w,h);
    ac.drawImage(el,x+(w-sw*factor)/2,y+(h-sh*factor)/2,sw*factor,sh*factor);ac.restore();
  }
  function updateAtlas(){
    records.forEach((r,i)=>fit(r.el,(i%4)*cellWidth,Math.floor(i/4)*cellHeight,cellWidth,cellHeight,r.fit));
    gl.bindTexture(gl.TEXTURE_2D,texture);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,atlas);
  }
  window.configure=async input=>{
    playing=false;
    config=input;lastTime=0;
    records.forEach(r=>{if(r.type==='video'){r.el.removeAttribute('src');r.el.load();}});records=[];
    canvas.width=surface.width=config.width;canvas.height=surface.height=config.height;
    canvas.dataset.width=config.width;canvas.dataset.height=config.height;canvas.dataset.duration=config.duration;
    gl.viewport(0,0,surface.width,surface.height);
    for(const item of config.media){
      const el=document.createElement(item.type==='video'?'video':'img');
      if(item.type==='video'){el.muted=true;el.playsInline=true;el.preload='auto';el.src=item.src;const loaded=waitEvent(el,'loadeddata');el.load();await loaded;el.pause();}
      else {el.src=item.src;await el.decode();}
      records.push({...item,el});
    }
    atlas.width=cellWidth*4;atlas.height=Math.ceil(records.length/4)*cellHeight;
    updateAtlas();
    v('atlasGrid',4,Math.ceil(records.length/4));v('resolution',config.width,config.height);f('count',records.length);
    v('pixelGrid',...(config.crtResolution||[720,405]));f('rgbShift',config.rgbShift??4.2);
    // HyperFrames 适配：同步时间线驱动同一 renderAt，不另维护动画实现。
    const driver={time:0};
    window.__timelines=window.__timelines||{};
    window.__timelines.main?.kill();
    window.__timelines.main=gsap.timeline({paused:true}).to(driver,{time:config.duration,duration:config.duration,ease:'none',onUpdate:()=>window.renderAt(driver.time)});
    await window.renderAt(0);return window.readState();
  };
  async function seekVideos(t){
    await Promise.all(records.filter(r=>r.type==='video').map(async r=>{
      const end=Math.max(.001,r.el.duration-1/config.fps);
      const target=(t+(r.offset||0))%end;
      if(Math.abs(r.el.currentTime-target)<.0001)return;
      const promise=waitEvent(r.el,'seeked');r.el.currentTime=target;await promise;
      if(r.el.readyState<2)await waitEvent(r.el,'loadeddata');
    }));
    if(records.some(r=>r.type==='video'))updateAtlas();
  }
  function roundRect(x,y,w,h,r,fill,stroke){
    ctx.beginPath();ctx.roundRect(x,y,w,h,r);if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.stroke();}
  }
  function shell(rect,progress){
    const {x,y,w,h}=rect;ctx.save();ctx.globalAlpha=ease(progress);
    ctx.lineWidth=w*.001;
    if(config.shell==='browser'){
      const bar=h*.065;
      roundRect(x-w*.009,y-bar,w*1.018,h+bar+w*.009,w*.008,'#d4d3cc','#a8a8a1');
      roundRect(x-w*.009,y-bar,w*1.018,bar,w*.008,'#e3e2dc');
      const colors=['#c77369','#d5b75c','#88a283'];
      colors.forEach((c,i)=>{ctx.beginPath();ctx.fillStyle=c;ctx.arc(x+w*(.015+i*.015),y-bar*.48,bar*.095,0,Math.PI*2);ctx.fill();});
      roundRect(x+w*.13,y-bar*.76,w*.68,bar*.5,bar*.1,'#f2f1ec');
      ctx.strokeStyle='#b1b1a9';ctx.beginPath();ctx.moveTo(x+w*.086,y-bar*.55);ctx.lineTo(x+w*.081,y-bar*.48);ctx.lineTo(x+w*.086,y-bar*.41);ctx.stroke();
    }else{
      const unit=w/100;
      roundRect(x-unit*5,y-unit*4,w+unit*23,h+unit*10,unit*3.2,'#302f2a','#514f43');
      roundRect(x-unit*2,y-unit*2,w+unit*4,h+unit*4,unit*2.1,'#131514','#646358');
      roundRect(x-unit*.7,y-unit*.7,w+unit*1.4,h+unit*1.4,unit*1.7,'#080a09');
      const controlX=x+w+unit*9;
      for(let i=0;i<2;i++){
        ctx.beginPath();ctx.fillStyle='#151714';ctx.arc(controlX,y+unit*(10+i*11),unit*3.5,0,Math.PI*2);ctx.fill();
        ctx.strokeStyle='#a6a28b';ctx.lineWidth=unit*.45;ctx.beginPath();ctx.moveTo(controlX-unit*.5,y+unit*(10+i*11)-unit*1.8);ctx.lineTo(controlX+unit*.5,y+unit*(10+i*11)+unit*1.8);ctx.stroke();
      }
      ctx.fillStyle='#171915';
      for(let row=0;row<14;row++)for(let col=0;col<6;col++){
        ctx.beginPath();ctx.arc(controlX+(col-2.5)*unit*1.5,y+h*.55+row*unit*1.2,unit*.27,0,Math.PI*2);ctx.fill();
      }
      ctx.fillStyle='#90ad7b';ctx.beginPath();ctx.arc(controlX,y+h*.89,unit*.48,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#252722';ctx.fillRect(x+unit*8,y+h+unit*6,unit*9,unit*3);ctx.fillRect(x+w-unit*3,y+h+unit*6,unit*9,unit*3);
    }
    ctx.restore();
  }
  function timeline(t){
    const D=config.duration,wallEnd=D*.28,flatEnd=D*.38,shrinkEnd=D*.50;
    const flatten=ease((t-wallEnd)/(flatEnd-wallEnd));
    const shrink=ease((t-flatEnd)/(shrinkEnd-flatEnd));
    const visits=[[0,0],[1,0],[1,1],[0,1]];
    const time=clamp(t/wallEnd)*3;
    const n=Math.min(2,Math.floor(time)),fraction=ease(time-n);
    const pan=[mix(visits[n][0],visits[n+1][0],fraction),mix(visits[n][1],visits[n+1][1],fraction)];
    const now=Math.max(0,t-flatEnd)/config.hold;
    const index=Math.floor(now),blend=ease((now-index)/.15);
    // 先显示最后聚焦的那一格，再逐项继续，避免拉平瞬间换图。
    const a=(3+Math.max(0,index-1))%records.length,b=(3+index)%records.length;
    const target=config.shell==='browser'
      ?{x:config.width*.12,y:config.height*.16,w:config.width*.76,h:config.height*.76}
      :{x:config.width*.09,y:config.height*.165,w:config.width*.67,h:config.height*.67};
    const rect={x:target.x*shrink,y:target.y*shrink,w:mix(config.width,target.w,shrink),h:mix(config.height,target.h,shrink)};
    return {wallEnd,flatEnd,shrinkEnd,flatten,shrink,pan,rect,a,b,blend: index?blend:0,
      roll:(1-flatten)*(.075*Math.sin(t*.72)-.035),tilt:(1-flatten)*(.075*Math.cos(t*.61)),
      curve:config.curvature*(1-flatten),scaleWall:mix(.59,.5,flatten),
      burst:t<flatEnd?Math.pow(Math.sin(time*Math.PI),12):Math.pow(1-clamp((now-index)/.13),3)};
  }
  window.renderAt=async (t,disableCRT=false,disableRGB=false)=>{
    if(!config)throw Error('先调用 configure');
    t=clamp(Number(t),0,config.duration);await seekVideos(t);lastTime=t;
    const s=timeline(t);
    f('curve',s.curve);f('roll',s.roll);f('tilt',s.tilt);f('scaleWall',s.scaleWall);v('pan',...s.pan);
    // flatten 仅在最后 25% 交接到单屏，前段先把相邻格推出画面。
    f('flattenMix',ease((s.flatten-.75)/.25));f('clock',t);f('frame',Math.floor(t*config.fps));
    f('rgbShift',disableRGB?0:(config.rgbShift??4.2));f('grain',disableCRT?0:config.noise);f('crtStage',1-s.flatten);f('burst',s.burst);f('slideA',s.a);f('slideB',s.b);f('dissolve',s.blend);
    gl.drawArrays(gl.TRIANGLES,0,6);gl.finish();
    ctx.fillStyle=config.background;ctx.fillRect(0,0,canvas.width,canvas.height);
    shell(s.rect,s.shrink);
    ctx.save();
    if(config.shell==='tv'&&s.shrink>0){ctx.beginPath();ctx.roundRect(s.rect.x,s.rect.y,s.rect.w,s.rect.h,s.rect.w*.017*s.shrink);ctx.clip();}
    ctx.drawImage(surface,s.rect.x,s.rect.y,s.rect.w,s.rect.h);ctx.restore();
    return window.readState();
  };
  window.readState=()=>{
    if(!config)return {ready:false};const s=timeline(lastTime);
    return {ready:records.length===config.media.length,time:lastTime,mediaCount:records.length,
      shell:config.shell,curvature:s.curve,flatten:s.flatten,shrink:s.shrink,screen:s.rect,
      crtResolution:config.crtResolution||[720,405],rgbShift:config.rgbShift??4.2,crtStage:1-s.flatten,
      rgbEvent:(()=>{const phase=lastTime%3.1,a=clamp((phase-.95)/.07),b=clamp((phase-1.24)/.11);return a*a*(3-2*a)*(1-b*b*(3-2*b));})(),
      slideA:s.a,slideB:s.b,blend:s.blend,videoTimes:records.filter(r=>r.type==='video').map(r=>r.el.currentTime),
      timelineRegistered:!!window.__timelines?.main};
  };
  window.playPreview=()=>{
    if(playing)return;playing=true;previousStamp=performance.now();
    async function tick(stamp){if(!playing)return;const delta=Math.min(.1,(stamp-previousStamp)/1000);previousStamp=stamp;
      await window.renderAt((lastTime+delta)%config.duration);requestAnimationFrame(tick);}
    requestAnimationFrame(tick);
  };
  window.pausePreview=()=>{playing=false;};
  canvas.addEventListener('click',()=>playing?window.pausePreview():window.playPreview());
  window.ready=fetch('config.json').then(r=>{if(!r.ok)throw Error('缺少 config.json');return r.json();}).then(window.configure).catch(e=>{window.setupError=String(e);throw e;});
})();
