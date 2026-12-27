// Each sheet holds 30 consecutive frames sampled at 8 Hz. A sentence or shot
// spanning a cut belongs to both windows, but each analysis has its own bounds.
const SHEET_SECONDS = 30 / 8;
function studyBatches(cuts, timing, sheetCount, limit=15) {
  if (!Number.isInteger(limit) || limit<1 || sheetCount<1 || cuts.at(-2)>=sheetCount*SHEET_SECONDS)
    throw Error("原片拼图未覆盖单元起点，请检查视频的末尾时间码");
  const batches = [];
  for (let i=0; i<cuts.length-1; i++) {
    const id = String(i+1).padStart(2, "0");
    const last = Math.min(sheetCount, Math.ceil(cuts[i+1] / SHEET_SECONDS));
    for (let first=Math.floor(cuts[i]/SHEET_SECONDS); first<last; first+=limit) {
      const stop = Math.min(first+limit,last);
      const start = Math.max(cuts[i], first*SHEET_SECONDS);
      const end = stop===last ? cuts[i+1] : stop*SHEET_SECONDS;
      const lines = timing.filter(s=>s.end>start && s.start<end);
      let batch=batches.at(-1);
      if (!batch || stop-batch.first>limit || batch.units.length>=4) {
        batch={first,stop,units:[]};
        batches.push(batch);
      }
      batch.stop=stop;
      batch.units.push({id,start,end,lines});
    }
  }
  return batches;
}

function batchSchema(units) {
  const properties = {};
  for (const { id, lines } of units) {
    properties[id] = {
      type:"object", additionalProperties:false, required:["rows","summary"],
      properties:{
        rows:{type:"array", items:{type:"string"}, minItems:lines.length || 1,
          ...(lines.length ? {maxItems:lines.length} : {})},
        summary:{type:"string"}
      }
    };
  }
  return {type:"object", additionalProperties:false, properties, required:Object.keys(properties)};
}

async function analyzeBatches({cuts, timing, shots, context, report, ask, concurrency=1}) {
  const batches=studyBatches(cuts,timing,shots.length,concurrency===1?6:15);
  const answers=[];
  let next=0, completed=0, failure;
  const progress=()=>report("1 / 4　逐句分析　"+completed+" / "+batches.length+" 批 · "+(cuts.length-1)+" 个单元");
  progress();
  async function worker() {
    while(!failure && next<batches.length) {
      const index=next++;
      const {first,stop,units}=batches[index];
      const prompt=context+"\n按顺序分析这些时间窗 "+JSON.stringify(units)+
        "\n拼图按行连续，每张5列6行共30帧，8fps，从第 "+first*SHEET_SECONDS+
        " 秒起，忽略末尾空白。每个单元只分析给定起讫秒内的画面。逐句对照，保留跨界句，"+
        "每句概括画面变化、语义取舍、运镜和可泛化做法，不要重复原句。无口播时按镜头分析。"+
        '返回 JSON 对象，键为每个单元的 id 原字符串，值为 {"rows":["分析"],"summary":"色板、节奏、动作与语义映射"}，rows 与 lines 必须等长且按顺序对应；无口播时至少一项。';
      try {
        answers[index]=await ask(prompt,shots.slice(first,stop),result=>{
          for (const {id,lines} of units) {
            const unit=result?.[id];
            if (typeof unit?.summary!=="string" || !unit.summary.trim() ||
                !Array.isArray(unit.rows) || !unit.rows.length || (lines.length && unit.rows.length!==lines.length) ||
                !unit.rows.every(r=>typeof r==="string" && r.trim()))
              throw Error("U"+id+" 需要逐句覆盖 "+lines.length+" 条原句并提供总结");
          }
          return result;
        },batchSchema(units));
        completed++;
        progress();
      } catch (e) { failure ||= e; }
    }
  }
  await Promise.all(Array.from({length:Math.min(batches.length,concurrency)},worker));
  if (failure) throw failure;
  const analysis=new Map();
  batches.forEach(({units},index)=>{
    for (const {id,lines,start,end} of units) {
      const {rows,summary}=answers[index][id];
      if (!analysis.has(id)) analysis.set(id,{rows:[],summaries:[]});
      const part=analysis.get(id);
      part.summaries.push(summary);
      rows.forEach((text,j)=>{
        const line=lines[j];
        part.rows.push((line ? line.start+"–"+line.end+" s　"+line.text : start+"–"+end+" s")+" \n\n"+text);
      });
    }
  });
  return analysis;
}
module.exports={studyBatches,analyzeBatches};
