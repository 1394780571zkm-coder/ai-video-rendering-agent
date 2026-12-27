const path = require("node:path");
const fs = require("node:fs/promises");
const {discoverAtomicSkills} = require("./atomic-skill-catalog.cjs");
const isId = id => typeof id==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
const family = draft => isId(draft.familyId) ? draft.familyId : draft.id;

async function verifySkill(workspace,target,draft) {
  const catalog=await discoverAtomicSkills(workspace);
  const skill=catalog.skills.find(s=>path.resolve(s.root)===path.resolve(target));
  if (!skill || skill.executionMode!=="direct-script" ||
      !["A.mp4","B.mp4"].every(n=>skill.referenceVideos.some(v=>v.name===n && v.playable)))
    throw Error("技能阅览未识别出两条样片或制作脚本");
  const read=async file=>JSON.parse(await fs.readFile(path.join(target,file),"utf8"));
  const meta=await read("技能元数据.json");
  const qa=await read("实验文件夹/画质复核.json");
  if(meta.creationId!==draft.id || qa.pass!==true) throw Error("正式技能与已复核草稿不一致");
  for(const [i,id] of ["A","B"].entries()) {
    const scene=await read("复现代码/UnitScene/"+id+".json");
    if(JSON.stringify(scene)!==JSON.stringify(draft.examples[i].scene)) throw Error("样片场景与草稿不一致");
  }
  for(const file of ["SKILL.md","scripts/produce.cjs","复现代码/UnitScene/kit.cjs",
    "技能说明/01_技术实现层.md","技能说明/02_语义层模仿.md","技能说明/03_万物组件与实现指南.md"]) {
    if(!(await fs.readFile(path.join(target,file),"utf8")).trim())throw Error("正式技能缺少内容 "+file);
  }
}

// Only application-owned direct children of the draft root can be removed.
// Never use a file name, source path or a family identifier as a delete target.
async function cleanFamily(base, published) {
  const root=path.resolve(base);
  if (await fs.realpath(root)!==root) throw Error("草稿目录是链接，已保留草稿");
  const entries=await fs.readdir(root,{withFileTypes:true});
  const cleaned=[], retained=[];
  const records=[];
  for(const entry of entries) {
    if(!entry.isDirectory() || !isId(entry.name))continue;
    const dir=path.resolve(root,entry.name);
    if(path.dirname(dir)!==root || await fs.realpath(dir).catch(()=>null)!==dir)continue;
    const file=path.join(dir,"draft.json");
    if(!(await fs.lstat(file).catch(()=>null))?.isFile())continue;
    const draft=await fs.readFile(file,"utf8").then(JSON.parse).catch(()=>null);
    if(draft?.id===entry.name)records.push({dir,draft});
  }
  for (const {dir,draft} of records) {
    if(family(draft)!==family(published))continue;
    const inside=f=>f && (path.resolve(f)===dir || path.resolve(f).startsWith(dir+path.sep));
    if(records.some(r=>inside(r.draft.source)) || inside(published.published)) {
      retained.push(draft.id);
      continue;
    }
    try {
      const current=JSON.parse(await fs.readFile(path.join(dir,"draft.json"),"utf8"));
      if(current.id!==draft.id || family(current)!==family(published) || current.version!==draft.version ||
        current.date!==draft.date || await fs.realpath(dir)!==dir)throw Error("草稿已变化");
      await fs.rm(dir,{recursive:true,force:false,maxRetries:3,retryDelay:150});
      cleaned.push(draft.id);
    }catch{retained.push(draft.id);}
  }
  if(!cleaned.includes(published.id) && !retained.includes(published.id))retained.push(published.id);
  return {cleaned,retained};
}
module.exports={isId,verifySkill,cleanFamily};
