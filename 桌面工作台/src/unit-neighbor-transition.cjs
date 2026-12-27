"use strict";
// Host-only collection. Never grants a worker access to another Unit.
const fs=require('node:fs');const fsp=require('node:fs/promises');const path=require('node:path');
const crypto=require('node:crypto');const {execFile}=require('node:child_process');const {promisify}=require('node:util');const exec=promisify(execFile);
const {parseUnitSkillBindingProgram}=require('./unit-skill-binding.cjs');
const inside=(root,p)=>{const r=path.relative(path.resolve(root),path.resolve(p));return r===''||(!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r));};
async function ordinary(root,p){if(!inside(root,p))throw Error('相邻单元路径越界');let at=path.resolve(root);for(const part of ['',...path.relative(at,p).split(path.sep).filter(Boolean)]){at=path.join(at,part);if((await fsp.lstat(at)).isSymbolicLink())throw Error('相邻单元路径包含链接');}return fsp.stat(p);}
async function json(p){return JSON.parse(await fsp.readFile(p,'utf8'));}
async function digest(p){return new Promise((res,rej)=>{const h=crypto.createHash('sha256'),s=fs.createReadStream(p);s.on('error',rej);s.on('data',b=>h.update(b));s.on('end',()=>res(h.digest('hex')));});}
function tools(workspaceRoot){const bin=path.join(workspaceRoot,'自媒体口播神器','tools','ffmpeg','bin');return {ffmpeg:fs.existsSync(path.join(bin,'ffmpeg.exe'))?path.join(bin,'ffmpeg.exe'):'ffmpeg',ffprobe:fs.existsSync(path.join(bin,'ffprobe.exe'))?path.join(bin,'ffprobe.exe'):'ffprobe'};}
async function loadDefaultSystemSkills(workspaceRoot,job){
 if(job.kind!=='unit-render-job')return [];
 const c=await json(path.join(workspaceRoot,'桌面工作台','默认系统技能.json')).catch(()=>null),spec=c?.neighborTransition;
 if(!spec?.enabled)return [];
 const library=path.join(workspaceRoot,'视频渲染实验室','原子化技能'),root=path.resolve(library,spec.skillRelativePath||'');
 if(!inside(library,root)||root===library)throw Error('默认系统技能路径越界');
 const skillFile=path.join(root,'SKILL.md');await ordinary(library,skillFile);
 return [{id:'system-neighbor-card-bridge',root,skillFile,title:'相邻单元白框桥接',config:spec}];
}
async function boundaryRecord(unitRoot,side,expectedProjectId){
 await ordinary(unitRoot,path.join(unitRoot,'单元成品归档.json'));await ordinary(unitRoot,path.join(unitRoot,'原子化技能绑定.cjs'));
 const record=await json(path.join(unitRoot,'单元成品归档.json'));
 const program=await fsp.readFile(path.join(unitRoot,'原子化技能绑定.cjs'),'utf8');
 const binding=parseUnitSkillBindingProgram(program,{expectedProjectId,expectedUnitId:path.basename(unitRoot)});
 const owned=[...(binding.ownership||[])].sort((a,b)=>a.start-b.start);
 const id=side==='previous'?owned.at(-1)?.renderJobId:owned[0]?.renderJobId;
 if(!id)throw Error('相邻单元缺少首尾任务归属');
 const r=record.jobs?.[id];
 if(!r||r.completion?.userAcceptance?.status!=='accepted')throw Error('相邻边界任务尚未验收');
 if(path.resolve(r.manifest?.taskMetadata?.unitRoot||'')!==path.resolve(unitRoot))throw Error('相邻归档身份错误');
 if(r.manifest.taskMetadata.unitId!==path.basename(unitRoot))throw Error('相邻归档 Unit ID 错误');
 const identity=r.manifest.taskMetadata;
 if(!binding.bindingHash||identity.bindingHash!==binding.bindingHash)throw Error('相邻成片不属于当前绑定');
 if(!binding.projectId||identity.projectId!==binding.projectId||(expectedProjectId&&identity.projectId!==expectedProjectId)||identity.renderJobId!==id)throw Error('相邻成片归属已变化');
 return r;
}
async function collectNeighborTransitionContext({workspaceRoot,job,contextRoot,config={}}){
 const out=path.join(contextRoot,'相邻单元衔接');await fsp.mkdir(out,{recursive:true});
 const result={schemaVersion:1,policy:'accepted-neighbor-boundaries-host-snapshot-only',generatedAt:new Date().toISOString(),neighbors:[],warnings:[]};
 const policy=path.join(workspaceRoot,'桌面工作台','规则','相邻单元默认转场.md');
 if(await fsp.stat(policy).catch(()=>null)){result.policyPath=path.join(out,'默认转场规则.md');await fsp.copyFile(policy,result.policyPath);}
 const m=job.taskMetadata||{},unitRoot=path.resolve(m.unitRoot||''),projects=path.join(workspaceRoot,'项目');
 if(!m.unitRoot||!inside(projects,unitRoot)){result.warnings.push('当前任务没有有效 Unit 身份，未读取邻居');}
 else try{
  await ordinary(projects,unitRoot);const projectRoot=path.dirname(path.dirname(unitRoot)),indexPath=path.join(projectRoot,'项目.json');await ordinary(projectRoot,indexPath);const project=await json(indexPath);
  const units=project.units||[],i=units.findIndex(u=>(u.id||u.unitId)===m.unitId);if(i<0)throw Error('当前 Unit 不在项目顺序中');
  const currentBindingPath=path.join(unitRoot,'原子化技能绑定.cjs');await ordinary(unitRoot,currentBindingPath);
  const currentBinding=parseUnitSkillBindingProgram(await fsp.readFile(currentBindingPath,'utf8'),{expectedProjectId:m.projectId,expectedUnitId:m.unitId});
  if(m.bindingHash&&m.bindingHash!==currentBinding.bindingHash)throw Error('当前任务绑定已变化，未读取邻居');
  for(const side of ['previous','next']){
   const boundary=side==='previous'?currentBinding.ownership[0]:currentBinding.ownership.at(-1);
   if(boundary?.renderJobId!==m.renderJobId){result.neighbors.push({side,available:false,reason:'当前任务不是该侧单元边界'});continue;}
   const neighbor=units[i+(side==='previous'?-1:1)];if(!neighbor){result.neighbors.push({side,available:false,reason:'没有该侧单元'});continue;}
   const id=String(neighbor.id||neighbor.unitId||'');
   try{
    if(!/^u\d{3,}$/.test(id))throw Error('相邻 Unit ID 无效');
    const nroot=path.join(projectRoot,'units',id);await ordinary(projectRoot,nroot);const r=await boundaryRecord(nroot,side,m.projectId),video=path.resolve(r.output?.path||'');
    if(!inside(path.join(nroot,'输出结果',r.manifest.taskMetadata.renderJobId),video))throw Error('相邻成片不在正式输出目录');
    const stat=await ordinary(nroot,video);if(!stat.isFile()||!stat.size)throw Error('相邻成片不存在');
    const sha=await digest(video);if(!r.output.sha256||sha!==r.output.sha256)throw Error('相邻成片哈希已变化');
    const bin=tools(workspaceRoot),probe=JSON.parse((await exec(bin.ffprobe,['-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=avg_frame_rate,nb_read_frames,nb_frames,width,height:format=duration','-of','json',video],{windowsHide:true,maxBuffer:1024*1024})).stdout);
    const stream=probe.streams?.[0],parts=String(stream?.avg_frame_rate||'0/1').split('/').map(Number),fps=parts[0]/parts[1],count=Number(stream?.nb_read_frames||stream?.nb_frames),duration=Number(probe.format?.duration);
    if(!(fps>0&&count>0&&duration>0))throw Error('相邻成片规格不可用');
    const offsets=[...new Set((config.frameOffsets||[0,2,5,9]).map(Number).filter(n=>Number.isInteger(n)&&n>=0))];
    const indices=[...new Set(offsets.map(n=>side==='previous'?Math.max(0,count-1-n):Math.min(count-1,n)))].sort((a,b)=>a-b);
    const dest=path.join(out,side);await fsp.mkdir(dest,{recursive:true});
    const select=indices.map(n=>`eq(n\\,${n})`).join('+');
    await exec(bin.ffmpeg,['-hide_banner','-loglevel','error','-i',video,'-vf',`select=${select},scale=960:-1`,'-fps_mode','vfr','-frames:v',String(indices.length),'-y',path.join(dest,'frame-%02d.jpg')],{windowsHide:true,maxBuffer:1024*1024});
    const frames=indices.map((n,j)=>({frame:n,sourceSeconds:n/fps,path:path.join(dest,`frame-${String(j+1).padStart(2,'0')}.jpg`)}));
    for(const f of frames)if(!(await fsp.stat(f.path)).size)throw Error('相邻截图为空');
    const handleStart=side==='previous'?Math.max(0,duration-.7):0,handle=path.join(dest,'visual-handle.mp4');
    await exec(bin.ffmpeg,['-hide_banner','-loglevel','error','-ss',String(handleStart),'-i',video,'-t',String(Math.min(.7,duration)),'-an','-c:v','libx264','-preset','fast','-crf','18','-y',handle],{windowsHide:true,maxBuffer:1024*1024});
    result.neighbors.push({side,unitId:id,available:true,renderJobId:r.manifest.taskMetadata.renderJobId,sourceSha256:sha,taskInstanceId:r.taskInstanceId,frames,visualHandle:handle,handleSourceStart:handleStart,width:stream.width,height:stream.height,fps,duration});
   }catch(error){result.neighbors.push({side,unitId:id,available:false,reason:error.message});}
  }
 }catch(error){result.warnings.push(error.message);}
 result.availableCount=result.neighbors.filter(n=>n.available).length;
 result.indexPath=path.join(out,'邻居成片快照.json');await fsp.writeFile(result.indexPath,JSON.stringify(result,null,2));return result;
}
module.exports={loadDefaultSystemSkills,collectNeighborTransitionContext,boundaryRecord};
