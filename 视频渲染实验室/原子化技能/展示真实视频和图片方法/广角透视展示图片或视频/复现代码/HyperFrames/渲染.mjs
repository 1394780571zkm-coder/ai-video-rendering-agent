import {spawn, spawnSync} from 'node:child_process';
import {readFile,writeFile,mkdir,rm,stat} from 'node:fs/promises';
import {createReadStream,existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';

const root=path.dirname(fileURLToPath(import.meta.url));
const opts=process.argv.slice(2);
const option=(name,fallback)=>{const i=opts.indexOf(name);return i<0?fallback:opts[i+1];};
const stills=opts.includes('--stills');
const output=path.resolve(option('--output',path.join(root,'outputs','广角透视图片展示_广角色差增强_平面原图.mp4')));
const evidence=path.join(path.dirname(output),'检查帧');
const config=JSON.parse(await readFile(path.join(root,'config.json'),'utf8'));
export function validate(c){
  if(!Array.isArray(c.media)||c.media.length<1||c.media.length>16)throw Error('支持 1—16 个本地图片或视频');
  if(!['browser','tv'].includes(c.shell))throw Error('shell 只能是 browser 或 tv');
  for(const key of ['width','height'])if(!Number.isInteger(c[key])||c[key]<320||c[key]>3840||c[key]%2)throw Error(`${key} 须为 320—3840 的偶数`);
  if(c.width/c.height!==16/9)throw Error('当前已复刻构图仅支持 16:9；竖屏需要重新设计');
  if(![24,25,30,60].includes(c.fps))throw Error('fps 支持 24、25、30、60');
  if(!Number.isFinite(c.duration)||c.duration<4||c.duration>120)throw Error('duration 须为 4—120 秒');
  if(!Number.isFinite(c.hold)||c.hold<.3)throw Error('hold 不得小于 .3 秒');
  if(!Number.isFinite(c.noise)||c.noise<0||c.noise>1)throw Error('noise 须在 0—1');
  if(c.crtResolution&&(!Array.isArray(c.crtResolution)||c.crtResolution.length!==2||c.crtResolution.some(n=>!Number.isInteger(n)||n<48||n>1920)))throw Error('crtResolution 须是 48—1920 的点阵密度整数宽高数组，不是源图降采样分辨率');
  if(c.rgbShift!==undefined&&(!Number.isFinite(c.rgbShift)||c.rgbShift<0||c.rgbShift>10))throw Error('rgbShift 须在 0—10 个逻辑像素');
  if(!Number.isFinite(c.curvature)||c.curvature<.05||c.curvature>.45)throw Error('curvature 须在 .05—.45');
  if(!/^#[0-9a-f]{6}$/i.test(c.background))throw Error('背景仅接受纯色十六进制值');
  for(const item of c.media){
    const p=path.resolve(root,item.src);
    if(!p.startsWith(root+path.sep)||!existsSync(p)||/^[a-z]+:/i.test(item.src))throw Error(`素材必须位于工程内部：${item.src}`);
    if(!['image','video'].includes(item.type)||!['contain','cover'].includes(item.fit))throw Error('无效媒体类型或适配模式');
  }
}
validate(config);
await mkdir(evidence,{recursive:true});
const chromePath=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&existsSync(p));
if(!chromePath)throw Error('未找到 Chrome / Edge，可用 CHROME_PATH 指定');
const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';
const ffprobe=process.env.FFPROBE_PATH||'ffprobe';
const check=spawnSync(ffmpeg,['-version'],{encoding:'utf8',windowsHide:true});
if(check.status!==0)throw Error('找不到 ffmpeg，请加入 PATH 或设置 FFMPEG_PATH');
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    const file=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
    if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    const s=await stat(file);if(!s.isFile()){res.writeHead(404).end();return;}
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4','.webm':'video/webm','.css':'text/css'};
    const headers={'Content-Type':types[path.extname(file)]||'application/octet-stream','Accept-Ranges':'bytes','Cache-Control':'no-store'};
    if(req.headers.range){
      const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if(!match){res.writeHead(416).end();return;}
      const start=Number(match[1]),end=match[2]?Math.min(Number(match[2]),s.size-1):s.size-1;
      if(start>end||start>=s.size){res.writeHead(416).end();return;}
      res.writeHead(206,{...headers,'Content-Range':`bytes ${start}-${end}/${s.size}`,'Content-Length':end-start+1});createReadStream(file,{start,end}).pipe(res);
    }else{res.writeHead(200,{...headers,'Content-Length':s.size});createReadStream(file).pipe(res);}
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=`http://127.0.0.1:${server.address().port}/`;
if(opts.includes('--serve')){console.log(`预览地址：${url}（点击画面播放/暂停）`);await new Promise(()=>{});}
const debugPort=await new Promise(resolve=>{const probe=net.createServer();probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});});
const profile=await mkdir(path.join(os.tmpdir(),`wide-media-${process.pid}-${Date.now()}`),{recursive:true});
const chrome=spawn(chromePath,['--headless=new','--use-angle=swiftshader','--enable-unsafe-swiftshader','--hide-scrollbars','--force-device-scale-factor=1','--autoplay-policy=no-user-gesture-required',`--remote-debugging-port=${debugPort}`,`--user-data-dir=${profile}`,url],{stdio:'ignore',windowsHide:true});
let socket,encoder,encoderDone;
let sequence=0;const pending=new Map();
const errors=[];
async function send(method,params={}){
  const id=++sequence;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error(`浏览器调用超时：${method}`));},30000);
    pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression){
  const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
  return r.result.value;
}
try{
  let targets;
  for(let i=0;i<100;i++){
    if(chrome.exitCode!==null)throw Error('浏览器启动失败');
    try{targets=await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();if(targets.some(x=>x.type==='page'))break;}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  const target=targets?.find(x=>x.type==='page');if(!target)throw Error('无法连接浏览器');
  socket=new WebSocket(target.webSocketDebuggerUrl);await once(socket,'open');
  socket.addEventListener('message',e=>{
    const m=JSON.parse(e.data);
    if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);
  });
  await send('Runtime.enable');await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:config.width,height:config.height,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url});
  // 等待入口脚本注册，再等待它自己的素材 Promise；不靠固定等待判断完成。
  for(let i=0;i<100;i++){if(await evaluate('Boolean(window.ready)'))break;if(errors.length)throw Error(errors.join('\n'));await new Promise(r=>setTimeout(r,100));}
  if(!await evaluate('Boolean(window.ready)'))throw Error(`页面入口未加载：${errors.join('\n')}`);
  await evaluate('window.ready');
  const states=[];
  const checkpoints=[0,.8,1.1,1.5,config.duration*.10,4.2,config.duration*.22,config.duration*.28,config.duration*.33,7.3,config.duration*.38,config.duration*.44,10.4,config.duration*.50,13.5,config.duration*.70,19.7,config.duration-1/config.fps].filter(t=>t<config.duration);
  for(const t of checkpoints){
    states.push(await evaluate(`window.renderAt(${t})`));
    const data=await evaluate(`document.getElementById('scene').toDataURL('image/png').split(',')[1]`);
    await writeFile(path.join(evidence,`${t.toFixed(3)}s.png`),Buffer.from(data,'base64'));
  }
  // 乱序 seek 后同一时间必须得到同一画面，包括雪花随机种子和视频帧。
  const capture=async t=>evaluate(`(async()=>{await window.renderAt(${t});return document.getElementById('scene').toDataURL('image/jpeg',.94)})()`);
  const first=await capture(config.duration*.19);await capture(config.duration*.8);const repeated=await capture(config.duration*.19);
  if(first!==repeated)throw Error('绝对时间 seek 不可重复');
  const captureMode=async(t,disabled)=>evaluate(`(async()=>{await window.renderAt(${t},${disabled});return document.getElementById('scene').toDataURL('image/png')})()`);
  const stageEffectCheck={};
  stageEffectCheck.wideAngleHasCRT=(await captureMode(.8,false))!==(await captureMode(.8,true));
  stageEffectCheck.flatMatchesUntreated=(await captureMode(config.duration*.38,false))===(await captureMode(config.duration*.38,true));
  stageEffectCheck.windowMatchesUntreated=(await captureMode(config.duration*.70,false))===(await captureMode(config.duration*.70,true));
  // 同一镜头只关闭 RGB 通道位移，确认色差脉冲存在且不会泄漏至其他阶段。
  const captureRGB=async(t,disabled)=>evaluate(`(async()=>{await window.renderAt(${t},false,${disabled});return document.getElementById('scene').toDataURL('image/png')})()`);
  stageEffectCheck.rgbPulseVisible=(await captureRGB(1.1,false))!==(await captureRGB(1.1,true));
  stageEffectCheck.rgbQuietAligned=(await captureRGB(.8,false))===(await captureRGB(.8,true));
  stageEffectCheck.rgbFlatAligned=(await captureRGB(config.duration*.38,false))===(await captureRGB(config.duration*.38,true));
  if(!Object.values(stageEffectCheck).every(Boolean))throw Error('RGB 分段检查失败');
  if(!stageEffectCheck.wideAngleHasCRT||!stageEffectCheck.flatMatchesUntreated||!stageEffectCheck.windowMatchesUntreated)throw Error('显像管分段检查失败');
  if(!stills){
    let log='';
    encoder=spawn(ffmpeg,['-hide_banner','-loglevel','warning','-y','-f','image2pipe','-vcodec','mjpeg','-framerate',String(config.fps),'-i','pipe:0','-an','-vf','scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p','-c:v','libx264','-preset','medium','-crf','20','-maxrate','18M','-bufsize','36M','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-pix_fmt','yuv420p','-movflags','+faststart',output],{stdio:['pipe','ignore','pipe'],windowsHide:true});
    encoder.stderr.on('data',d=>{log=(log+d).slice(-6000);});encoder.stdin.on('error',()=>{});
    encoderDone=new Promise((resolve,reject)=>{encoder.on('error',reject);encoder.on('close',code=>code===0?resolve():reject(Error(`编码失败 ${code}：${log}`)));});
    encoderDone.catch(()=>{});
    const total=Math.round(config.duration*config.fps);
    for(let i=0;i<total;i++){
      const data=await capture(i/config.fps);
      if(encoder.exitCode!==null)throw Error(`编码提前退出：${log}`);
      if(!encoder.stdin.write(Buffer.from(data.split(',')[1],'base64')))await once(encoder.stdin,'drain');
      if(i%30===0)console.log(`渲染 ${i}/${total}`);
    }
    encoder.stdin.end();await encoderDone;
    const probe=spawnSync(ffprobe,['-v','error','-show_format','-show_streams','-of','json',output],{encoding:'utf8',windowsHide:true});
    if(probe.status!==0)throw Error(probe.stderr||'ffprobe 失败');
    const info=JSON.parse(probe.stdout),vs=info.streams.find(s=>s.codec_type==='video');
    if(vs.width!==config.width||vs.height!==config.height||info.streams.some(s=>s.codec_type==='audio')||Math.abs(Number(vs.duration)-total/config.fps)>.05||Number(vs.nb_frames)!==total)throw Error('成片媒体流验收失败');
    await writeFile(path.join(path.dirname(output),'媒体流验收.json'),JSON.stringify(info,null,2));
  }
  if(errors.length)throw Error(errors.join('\n'));
  await writeFile(path.join(evidence,'时间线验收.json'),JSON.stringify({deterministicSeek:true,stageEffectCheck,config,states,browserErrors:errors,exported:!stills},null,2));
  console.log(stills?`关键帧完成：${evidence}`:`成片完成：${output}`);
}finally{
  socket?.close();encoder?.stdin?.destroy();if(encoder&&encoder.exitCode===null)encoder.kill();
  if(chrome.exitCode===null){chrome.kill();await Promise.race([once(chrome,'exit'),new Promise(r=>setTimeout(r,2000))]);}
  server.close();await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:300}).catch(()=>{});
}
