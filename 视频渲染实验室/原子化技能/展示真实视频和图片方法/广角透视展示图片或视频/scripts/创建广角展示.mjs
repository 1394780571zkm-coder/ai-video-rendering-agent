import {cp,mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
const skill=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
const values=key=>args.flatMap((v,i)=>v===key?[args[i+1]]:[]);
const value=(key,defaultValue)=>values(key).at(-1)??defaultValue;
const mother=path.join(skill,'复现代码','HyperFrames');
const json=value('--media-json');
const media=values('--media');
if(json)media.push(...JSON.parse(await readFile(path.resolve(json),'utf8')));
let experiment,project,output;
if(value('--resume')){
  experiment=path.resolve(value('--resume'));project=path.join(experiment,'复现代码','HyperFrames');
  await readFile(path.join(project,'config.json'));
}else{
  if(!media.length||media.length>16)throw Error('用 --media 传入 1—16 个本地图片/视频，或用 --media-json 传入路径数组 JSON');
  const shell=value('--shell','browser'),fit=value('--fit','contain');
  if(!['browser','tv'].includes(shell)||!['contain','cover'].includes(fit))throw Error('shell 支持 browser/tv；fit 支持 contain/cover');
  const entries=await readdir(path.join(skill,'实验文件夹'));
  const number=String(Math.max(0,...entries.map(x=>Number(/^实验(\d+)_/.exec(x)?.[1]||0)))+1).padStart(2,'0');
  const name=value('--name',`${shell}_${new Date().toISOString().replaceAll(/[:.]/g,'-')}`).replaceAll(/[<>:"/\\|?*]/g,'_');
  experiment=path.join(skill,'实验文件夹',`实验${number}_${name}`);
  project=path.join(experiment,'复现代码','HyperFrames');
  await mkdir(experiment,{recursive:false});
  await cp(mother,project,{recursive:true,filter:src=>!['outputs','media','config.json','素材来源.json'].includes(path.basename(src))});
  await mkdir(path.join(project,'assets','media'),{recursive:true});
  await mkdir(path.join(experiment,'素材'),{recursive:true});
  await mkdir(path.join(experiment,'渲染结果'),{recursive:true});
  const config=JSON.parse(await readFile(path.join(mother,'config.json'),'utf8'));
  Object.assign(config,{shell,duration:Number(value('--duration',21.2)),hold:Number(value('--hold',1.15)),noise:Number(value('--noise',.7)),media:[]});
  const sources=[];
  for(const [i,source] of media.entries()){
    const original=path.resolve(source),ext=path.extname(original).toLowerCase();
    const type=['.mp4','.webm','.mov','.m4v'].includes(ext)?'video':['.png','.jpg','.jpeg','.webp','.bmp'].includes(ext)?'image':null;
    if(!type)throw Error(`不支持的文件格式：${ext}`);
    const name=`media_${String(i+1).padStart(2,'0')}${ext}`;
    await cp(original,path.join(experiment,'素材',name));
    await cp(original,path.join(project,'assets','media',name));
    config.media.push({src:`assets/media/${name}`,type,fit});sources.push({original,local:`素材/${name}`});
  }
  await writeFile(path.join(project,'config.json'),JSON.stringify(config,null,2));
  await writeFile(path.join(experiment,'测试题目.md'),`# 测试题目\n\n使用本次 ${media.length} 个本地媒体，复用广角多屏墙、拉平、缩入${shell==='tv'?'电视机':'网页窗口'}并继续播放的运动。\n\n输入文件：\n${sources.map(s=>`- ${s.original}`).join('\n')}\n\n配置：${JSON.stringify({shell,duration:config.duration,fit,noise:config.noise})}\n`);
  await writeFile(path.join(experiment,'测试分析过程.md'),`# 本次制作记录\n\n从唯一母工程复制；仅替换本次素材和参数。运动、图层和镜头结构沿用母工程。\n\n工程：复现代码/HyperFrames/\n\n中断后续跑：\n\n\`node scripts/创建广角展示.mjs --resume "${experiment}" --render\`\n`);
  await writeFile(path.join(experiment,'素材需求清单.md'),`# 素材需求清单\n\n|编号|来源|实际路径|用途|\n|---|---|---|---|\n${sources.map((s,i)=>`|IMG-${String(i+1).padStart(2,'0')}|${s.original}|${s.local}|多屏墙与单屏播放|`).join('\n')}\n`);
}
output=path.join(experiment,'渲染结果','广角透视展示.mp4');
console.log(`本次实验：${experiment}`);
const renderArgs=[path.join(project,'渲染.mjs'),'--output',output];
if(!args.includes('--render'))renderArgs.push('--stills');
await new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,renderArgs,{stdio:'inherit',windowsHide:true});
  child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error(`渲染退出码 ${code}，可用 --resume 继续`)));
});
await writeFile(path.join(experiment,'验收记录.md'),`# 验收记录\n\n机器检查已完成：本地媒体可读、时间线可随机 seek、相同时间重复画面一致、关键帧已保存。${args.includes('--render')?'最终 MP4 的分辨率、帧数、时长和无音轨已由 ffprobe 检查。':'本次只取检查帧，未导出 MP4。'}\n\n证据：渲染结果/检查帧/时间线验收.json${args.includes('--render')?'；渲染结果/媒体流验收.json':''}。\n\n真实画面与素材内容需查看后补充结论，程序不把机器检查等同于视觉通过。\n`);
console.log(`完成：${experiment}`);
