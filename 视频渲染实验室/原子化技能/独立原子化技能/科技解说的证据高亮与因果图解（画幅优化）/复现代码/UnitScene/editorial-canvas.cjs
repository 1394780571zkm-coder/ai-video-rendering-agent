const fs = require("node:fs/promises");
const path = require("node:path");

function isEditorial(job) {
  return job?.skillTitle === "极简策展画报三基底口播" || path.basename(job?.skillPath || "") === "极简策展画报三基底口播";
}
function dimensions(canvas) {
  if (canvas == null) return null;
  const {width,height}=canvas;
  if (![width,height].every(n=>Number.isInteger(n) && n>=128 && n<=4096 && n%2===0))
    throw Error("画报画幅需要 128–4096 范围内的偶数宽高");
  return {width,height};
}
// A task runs under <project>/units/<unit>/制作任务/... . Never use the
// aspect of the reference video, monitor or another project's open window.
async function timelineCanvas(...locations) {
  for (const start of locations.filter(Boolean)) {
    for(let dir=path.resolve(start); dir!==path.dirname(dir); dir=path.dirname(dir)) {
      if (path.basename(dir).toLowerCase()!=="units") continue;
      const file=path.join(path.dirname(dir),"剪辑工作台","时间线.json");
      try {
        const doc=JSON.parse((await fs.readFile(file,"utf8")).replace(/^\uFEFF/,""));
        return dimensions(doc.canvas);
      } catch(e) {
        if(e.code!=="ENOENT") throw e;
      }
      break;
    }
  }
  return null;
}
async function instructions(job) {
  if (!isEditorial(job)) {
    if(!job?.skillPath || job.kind!=="unit-render-job") return "";
    let metadata;
    try { metadata=JSON.parse(await fs.readFile(path.join(job.skillPath,"技能元数据.json"),"utf8")); } catch { return ""; }
    if (!metadata.creationId || metadata.engine!=="UnitScene") return "";
    const target=await timelineCanvas(job.projectRoot,job.taskMetadata?.unitRoot);
    if(!target) return "";
    return "这是创工作台生成的自适应技能，当前画幅 "+target.width+"×"+target.height+
      "。使用 kit.load(样片编号,"+JSON.stringify(target)+")，保持 responsive 区域、图层 region 和独立编辑能力，按当前宽高生成关键帧及 scene.jsonl。";
  }
  const canvas=await timelineCanvas(job.projectRoot,job.taskMetadata?.unitRoot);
  if (!canvas) return "";
  const {width:w,height:h}=canvas;
  const layout=w>h?"横版左右双栏，肖像和题注分居左右":w===h?"方版紧凑构图，保证人物和文字有独立区域":"竖版上图下文";
  return "剪辑台画幅为 "+w+"×"+h+"，优先于技能示例和参考视频。调用 produce.mjs 传 --width "+w+" --height "+h+
    "。关键帧和 scene.jsonl 均按这个尺寸原生排版，"+layout+"。背景铺满，禁止将竖版成片居中、拉伸人物或裁掉题注。"+
    "保留独立可编辑图层，图层 layoutRole 按用途填写 speaker（真人窗）、header（页眉）、content（主内容），全屏底色标记 role=background。";
}
module.exports={isEditorial,dimensions,timelineCanvas,instructions};
