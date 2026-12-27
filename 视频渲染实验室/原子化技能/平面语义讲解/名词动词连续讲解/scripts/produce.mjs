import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
const args=process.argv.slice(2),get=(k)=>args[args.indexOf(k)+1];
const skill=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const input=get('--input'),out=get('--output-dir');
if(!input||!out)throw Error('用法：node scripts/produce.mjs --input 内容.json --output-dir 新实验目录 [--render]');
const inputPath=path.resolve(input),target=path.resolve(out);
const p=JSON.parse(await fs.readFile(inputPath,'utf8'));
if(!Number.isFinite(p.duration)||p.duration<=0||p.duration>600)throw Error('时长必须在 0—600 秒内');
if(!Array.isArray(p.objects)||!Array.isArray(p.videos))throw Error('缺少 objects / videos');
const ids=new Set(['stage','world','original-audio']);
for(const o of [...p.videos,...p.objects,...(p.lines||[])]){
 if(!/^[a-z][a-z0-9_-]*$/i.test(o.id)||ids.has(o.id))throw Error('元素 ID 无效或重复：'+o.id);ids.add(o.id);
 if(o.end!==undefined&&(o.end>p.duration+.001||o.end<(o.start||0)))throw Error('元素时间越界：'+o.id);
}
for(const a of p.actions||[])if(!ids.has(a.target))throw Error('动作对象不存在：'+a.target);
if(await fs.stat(target).catch(()=>null))throw Error('拒绝覆盖已有实验目录：'+target);
await fs.mkdir(path.dirname(target),{recursive:true});
await fs.cp(path.join(skill,'复现代码','HyperFrames'),target,{recursive:true,filter:s=>!['outputs','node_modules','.hyperframes','renders'].includes(path.basename(s))});
await fs.mkdir(path.join(target,'assets','media'),{recursive:true});
const imported=new Map();
async function media(raw){if(imported.has(raw))return imported.get(raw);if(/^(https?:|data:)/i.test(raw))throw Error('素材必须本地化');
 const src=path.resolve(path.dirname(inputPath),raw);if(!(await fs.stat(src)).isFile())throw Error('素材不是文件');
 const dest='assets/media/'+String(imported.size).padStart(2,'0')+path.extname(src);await fs.copyFile(src,path.join(target,dest));imported.set(raw,dest);return dest;}
for(const o of [...p.videos,...p.objects])if(o.src)o.src=await media(o.src);
if(p.audio)p.audio.src=await media(p.audio.src);
await fs.writeFile(path.join(target,'scene.json'),JSON.stringify(p,null,2));
await fs.writeFile(path.join(target,'scene-data.js'),'window.SCENE='+JSON.stringify(p)+';');
let html=await fs.readFile(path.join(target,'index.html'),'utf8');html=html.replaceAll('DURATION_VALUE',String(p.duration));
html=html.replace(/(data-composition-id="scene"[\s\S]*?data-duration=")[^"]+/, '$1'+String(p.duration));
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;');
const mediaHtml=p.videos.map(v=>`<div id="${v.id}" class="video-shell"><video id="${v.id}-media" src="${esc(v.src)}" muted playsinline data-start="${v.start||0}" data-duration="${v.end-(v.start||0)}" data-media-start="${v.sourceStart||0}" data-track-index="${v.track||0}"></video></div>`).join('')+(p.audio?`<audio id="original-audio" src="${esc(p.audio.src)}" data-start="0" data-duration="${p.duration}" data-track-index="20" data-media-start="${p.audio.sourceStart||0}"></audio>`:'');
if(html.includes('<!--SEMANTIC_MEDIA_BEGIN-->'))html=html.replace(/<!--SEMANTIC_MEDIA_BEGIN-->[\s\S]*?<!--SEMANTIC_MEDIA_END-->/,'<!--SEMANTIC_MEDIA_BEGIN-->'+mediaHtml+'<!--SEMANTIC_MEDIA_END-->');
else html=html.replace(/<div id="stage"[^>]*><\/div>/,'<div id="stage"><!--SEMANTIC_MEDIA_BEGIN-->'+mediaHtml+'<!--SEMANTIC_MEDIA_END--></div>');
const engine=await fs.readFile(path.join(target,'engine.js'),'utf8');
html=html.replace(/<script data-semantic-engine>[\s\S]*?<\/script>/,'<script data-semantic-engine>'+engine+'</script>');
await fs.writeFile(path.join(target,'index.html'),html);
await fs.writeFile(path.join(target,'输入与来源.json'),JSON.stringify({input:inputPath,source:p.source||'user',audio:p.audio?'用户原声':'无音轨',license:'受限动效已移除，仅使用原创实现；发行前按第三方动效标记.json审查'},null,2));
console.log(JSON.stringify({project:target,duration:p.duration,objects:p.objects.length}));
if(args.includes('--render')){
 let workspace=skill;while(!await fs.stat(path.join(workspace,'桌面工作台','src','unit-render-harness.cjs')).catch(()=>null)){const up=path.dirname(workspace);if(up===workspace)throw Error('找不到本机 HyperFrames 运行时解析器');workspace=up;}
 const require=createRequire(import.meta.url),runtime=await require(path.join(workspace,'桌面工作台','src','unit-render-harness.cjs')).resolveLocalHyperframesRuntime(workspace);
 if(!runtime)throw Error('缺少已安装的 HyperFrames');
 async function command(bin,a){await new Promise((res,rej)=>{const child=spawn(bin,a,{cwd:target,stdio:'inherit',windowsHide:true});child.on('error',rej);child.on('exit',c=>c===0?res():rej(Error(bin+' exit '+c)));});}
 const run=a=>command(process.execPath,[runtime.entryPath,...a]);
 const finalVideo=path.join(target,'outputs','成片.mp4');
 await run(['lint',target]);await run(['render',target,'--output',finalVideo,'--fps','30','--quality','high','--workers','2']);
 if(p.audio?.copySourceStream===true){
  if(Number(p.audio.sourceStart||0)!==0)throw Error('原声音轨直拷仅支持从原片0秒开始；偏移剪辑须单独处理');
  const sourceAudio=path.join(target,p.audio.src),muxed=path.join(target,'outputs','成片_原声封装中.mp4');
  await command('ffmpeg',['-hide_banner','-loglevel','error','-i',finalVideo,'-i',sourceAudio,'-map','0:v:0','-map','1:a:0','-c','copy','-t',String(p.duration),'-movflags','+faststart',muxed]);
  await fs.mkdir(path.join(target,'.hyperframes'),{recursive:true});
  await fs.rename(finalVideo,path.join(target,'.hyperframes','render-before-original-audio.mp4'));
  await fs.rename(muxed,finalVideo);
 }
}
