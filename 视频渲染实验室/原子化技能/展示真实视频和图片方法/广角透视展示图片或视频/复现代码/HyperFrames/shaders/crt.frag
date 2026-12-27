precision highp float;
varying vec2 uv;
uniform sampler2D atlas;
uniform vec2 atlasGrid, resolution, pan, pixelGrid;
uniform float count, curve, roll, tilt, scaleWall, flattenMix, clock, frame, grain, burst, slideA, slideB, dissolve, rgbShift, crtStage;

float hash(vec2 p){
  return fract(sin(dot(p,vec2(127.1,311.7))+frame*17.73)*43758.5453);
}

// 每 3.1 秒短暂失准约 .4 秒，其余时间通道对齐。
float rgbEvent(){
  float t=mod(clock,3.1);
  return smoothstep(.95,1.02,t)*(1.-smoothstep(1.24,1.35,t));
}

vec3 source(float id,vec2 p){
  id=mod(mod(id,count)+count,count);
  vec2 cell=vec2(mod(id,atlasGrid.x),floor(id/atlasGrid.x));
  return texture2D(atlas,(cell+clamp(p,vec2(.002),vec2(.998)))/atlasGrid).rgb;
}

vec3 media(float id,vec2 p){
  float strength=grain*crtStage;
  if(strength<.001)return source(id,p);
  // 连续读取原图，荧光点阵只调亮度；不降低信号分辨率，不量化人脸。
  vec2 pixel=p*pixelGrid;
  float direction=mod(floor(clock/3.1),2.)<1.?1.:-1.;
  // 色差单独控制位移，避免被细颗粒强度再次削弱。
  float shift=rgbEvent()*rgbShift*crtStage*direction;
  vec3 col;
  col.r=source(id,p+vec2(shift,0.)/pixelGrid).r;
  col.g=source(id,p+vec2(-shift*.18,shift*.08)/pixelGrid).g;
  col.b=source(id,p-vec2(shift,0.)/pixelGrid).b;
  // 细密圆点/扫描束，无粗黑方格，不在源颜色之间做最近邻放大。
  vec2 dotPosition=fract(pixel)-.5;
  float dotMask=1.-smoothstep(.16,.56,length(dotPosition));
  col*=1.-strength*.12*(1.-dotMask);
  vec3 phosphor=.92+.08*cos(6.2831853*(pixel.x*3.+vec3(0.,.333333,.666667)));
  col*=mix(vec3(1.),phosphor/.92,strength*.38);
  float scan=.5+.5*cos(pixel.y*6.2831853);
  col*=1.-strength*.045*scan;
  col+=(hash(floor(pixel))-.5)*strength*.005;
  return col;
}

vec3 content(vec2 coord){
  vec2 p=coord*2.-1.;
  float c=cos(roll),s=sin(roll);
  p=mat2(c,-s,s,c)*p;
  // 广角镜头的逆采样与单应透视，只改变读取位置，不改源图。
  p*=1.+curve*dot(p,p);
  p/=max(.35,1.+tilt*p.x);
  vec2 wall=p*scaleWall+pan;
  vec2 cell=floor(wall+.5),local=fract(wall+.5);
  float edge=min(min(local.x,1.-local.x),min(local.y,1.-local.y));
  float border=smoothstep(.006,.012,edge);
  vec3 curved=media(cell.x+cell.y*3.,local)*border;
  // 平面与网页/电视窗口阶段直接读取原图，绝不经过 CRT 处理。
  vec3 planar=mix(source(slideA,coord),source(slideB,coord),dissolve);
  return mix(curved,planar,flattenMix);
}

void main(){
  // 行错位仅在色差事件中出现，平时保留清楚的原图和细密点阵。
  float row=floor(uv.y*pixelGrid.y);
  float strength=grain*crtStage;
  float jitter=(hash(vec2(row,9.))-.5)*strength*.0003*rgbEvent();
  vec3 col=content(uv+vec2(jitter,0.));
  float band=.5+.5*sin(uv.y*18.-clock*.85);
  col*=1.-strength*.012*pow(band,12.);
  // 仅为屏幕玻璃边缘的衰减，不改变外部纯色背景。
  col*=1.-strength*.09*dot(uv-.5,uv-.5)*2.;
  gl_FragColor=vec4(clamp(col,0.,1.),1.);
}
