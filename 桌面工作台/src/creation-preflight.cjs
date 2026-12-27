// One resumable render per sample. A changed scene or player invalidates it.
// A review also depends on the exact contact sheets, instructions and model.
const fs=require("node:fs/promises");
const path=require("node:path");
const {createHash,randomUUID}=require("node:crypto");
const {createReadStream}=require("node:fs");
const media=require("./creation-render.cjs");
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function digest(file) {
  const h=createHash("sha256");
  for await(const part of createReadStream(file)) h.update(part);
  return h.digest("hex");
}
async function load(file) {
  try{return JSON.parse(await fs.readFile(file,"utf8"));}catch{return null;}
}
async function renderKey(scene) {
  const scripts=["unit-scene-player.js","unit-scene-transform.js","unit-scene-world.js","creation-render.cjs"];
  return hash([scene,await Promise.all(scripts.map(n=>digest(path.join(__dirname,n))))]);
}
async function sample(ctx,folder,id,scene,write) {
  const video=path.join(folder,id+".mp4"),shot=path.join(folder,id+".jpg");
  const file=path.join(folder,id+".json"),prior=await load(file);
  const key=await renderKey(scene);
  let info;
  if(prior?.key===key && prior.video===await digest(video).catch(()=>null)) {
    info=await media.probe(ctx.tools,video);
    ctx.report("4 / 4　样片 "+id+" 未变，复用已核验的视频");
  } else {
    const temp=path.join(folder,randomUUID()+".mp4");
    try {
      info=await media.render(ctx.tools,scene,temp,__dirname,(frame,total)=>
        ctx.report("4 / 4　渲染样片 "+id+"　"+Math.round(100*frame/total)+"%"));
      await fs.rename(temp,video);
    } finally {await fs.unlink(temp).catch(()=>{});}
    await write(file,{key,video:await digest(video)});
  }
  if(info.audio || info.frames!==Math.ceil(scene[0].duration*30) || info.width!==scene[0].width || info.height!==scene[0].height)
    throw Error("样片音轨、帧数或尺寸异常");
  if((await fs.stat(video)).size<65536)throw Error("样片过小，技能阅览将无法识别，请增加画面内容或时长");
  await media.sheet(ctx.tools,video,shot,info.duration);
  return {video,shot,info};
}
async function reviewKey(prompt,config,samples) {
  return hash([prompt,config,await Promise.all(samples.flatMap(s=>[digest(s.video),digest(s.shot)]))]);
}
async function review(ctx,draft,prompt,ask,write) {
  const folder=path.join(ctx.dir,"入库预检");
  await fs.mkdir(folder,{recursive:true});
  const samples=[];
  for(const [i,ex] of draft.examples.entries()) samples.push(await sample(ctx,folder,"AB"[i],ex.scene,write));
  const key=await reviewKey(prompt,draft.config,samples);
  const file=path.join(folder,"复核.json"), prior=await load(file);
  if(prior?.key===key && prior.qa?.pass===true && typeof prior.qa.notes==="string" && prior.qa.notes.trim()){
    ctx.report("4 / 4　两条样片和验收要求均未变，已核对通过记录");
    return {samples,qa:prior.qa};
  }
  ctx.report("4 / 4　复核两组 24 帧拼图与画面质量");
  const qa=await ask(prompt,samples.map(s=>s.shot),value=>{
    if(typeof value?.pass!=="boolean" || typeof value.notes!=="string" || !value.notes.trim())throw Error("缺少验收结果或意见");
    return {pass:value.pass,notes:value.notes};
  });
  await write(file,{key,qa});
  return {samples,qa};
}
module.exports={review,renderKey,reviewKey,digest};
