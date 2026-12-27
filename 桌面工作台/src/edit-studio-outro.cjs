'use strict';

/**
 * 剪辑工作台 · 片尾特殊原子化技能执行引擎
 *
 * 职责：
 * 1. 读取当前项目完整文稿（原始文稿.md / 提词器文稿.md / 各单元口播文稿），自动提炼全篇核心概括（3~4条）；
 * 2. 扫描全项目素材目录（units/uNNN/素材/**）与文稿中的《作品》/作者提及，自动溯源引用的外部视频素材与作者；
 * 3. 调用片尾原子化技能根目录的 scripts/render_outro.py 生成与右侧固定演示视频等长（10.38s）的片尾成片，并实时回传进度。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { resolveAtomicSkill } = require('./atomic-skill-catalog.cjs');

const VIDEO_EXT = /\.(mp4|mov|mkv|webm|m4v|avi)$/i;

async function readIfExists(filePath) {
  try {
    return await fsp.readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

async function readFullManuscript(projectRoot) {
  const candidates = [
    path.join(projectRoot, '原始文稿.md'),
    path.join(projectRoot, '提词器文稿.md'),
  ];
  for (const file of candidates) {
    const text = (await readIfExists(file)).trim();
    if (text.length >= 20) return text;
  }
  // Fallback: concatenate units/*/口播文稿.md
  const unitsRoot = path.join(projectRoot, 'units');
  try {
    const entries = (await fsp.readdir(unitsRoot, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, 'en'));
    const parts = [];
    for (const name of entries) {
      const txt = (await readIfExists(path.join(unitsRoot, name, '口播文稿.md'))).trim();
      if (txt) parts.push(txt);
    }
    return parts.join('\n\n');
  } catch {
    return '';
  }
}

function cleanSentence(raw) {
  return String(raw || '')
    .replace(/[#>*`]/g, '')
    .replace(/^[一二三四五六七八九十]+[、.．]\s*/, '')
    .replace(/^(首先|其次|再次|那么|所以|但是|然后|另外|还有|总结起来就是|我想说的是)[，,：:啊呢吧呀\s]*/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function summarizeManuscript(projectName, manuscript) {
  const paragraphs = String(manuscript || '')
    .split(/\r?\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 16);

  const rawSentences = [];
  for (const para of paragraphs) {
    const splits = para.split(/(?<=[。！？!?])/u).map((s) => s.trim()).filter((s) => s.length >= 10);
    for (const s of splits) rawSentences.push(s);
  }

  // Score sentences for thesis/conclusion/insight density
  const keywords = [
    '结论', '本质', '原因', '核心', '关键', '未来', '总结', '趋势', '成本',
    '风格', '差异化', '盈利', '商业', '竞争', '突破', '生存法则', '团队',
    '必然', '机会', '改变', '决定', '价值', '底层', '逻辑', '意义',
  ];
  const scored = rawSentences.map((s, idx) => {
    let score = 0;
    for (const kw of keywords) {
      if (s.includes(kw)) score += 3;
    }
    if (s.length >= 16 && s.length <= 44) score += 2;
    if (idx === 0 || idx === rawSentences.length - 1) score -= 1; // avoid pure greeting/outro
    if (/点赞|关注|下期|再见|黑猫先生|手动去编写/.test(s)) score -= 10;
    return { s, idx, score };
  });

  // Pick up to 4 well-spread high-signal sentences in narrative order
  const selected = [];
  const total = Math.max(1, rawSentences.length);
  const buckets = [
    [0, Math.floor(total * 0.28)],
    [Math.floor(total * 0.28), Math.floor(total * 0.56)],
    [Math.floor(total * 0.56), Math.floor(total * 0.82)],
    [Math.floor(total * 0.82), total],
  ];

  for (const [lo, hi] of buckets) {
    const slice = scored
      .filter((item) => item.idx >= lo && item.idx < Math.max(lo + 1, hi) && item.score > -5)
      .sort((a, b) => b.score - a.score);
    if (slice.length) {
      let text = cleanSentence(slice[0].s);
      if (text.length > 34) {
        const comma = text.indexOf('，', 14);
        text = comma > 0 && comma <= 32 ? text.slice(0, comma) : `${text.slice(0, 32)}…`;
      }
      text = text.replace(/[，,、；;]+$/, '');
      if (text.length >= 8 && !selected.includes(text)) {
        selected.push(text);
      }
    }
  }

  if (!selected.length) {
    selected.push(`围绕「${projectName}」展开深度剖析与核心拆解`);
  }

  return {
    article_title: String(projectName || '本期视频').trim(),
    summary_points: selected.slice(0, 4),
  };
}

async function walkFiles(dir, out = [], depth = 0) {
  if (depth > 8) return out;
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, out, depth + 1);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function traceProjectSources(projectRoot, manuscript) {
  const found = new Map();
  const addSource = (work, author = '') => {
    const cleanWork = String(work || '').trim();
    const cleanAuthor = String(author || '').trim();
    if (!cleanWork && !cleanAuthor) return;
    const key = `${cleanWork}|${cleanAuthor}`.toLowerCase();
    if (!found.has(key)) {
      found.set(key, { work: cleanWork || cleanAuthor, author: cleanAuthor });
    }
  };

  // 1. Scan all files inside units/*/素材/** for external video files
  const unitsRoot = path.join(projectRoot, 'units');
  const unitFiles = [];
  try {
    const units = await fsp.readdir(unitsRoot, { withFileTypes: true });
    for (const u of units) {
      if (!u.isDirectory()) continue;
      const matDir = path.join(unitsRoot, u.name, '素材');
      await walkFiles(matDir, unitFiles, 0);
    }
  } catch {}

  const externalVideos = new Map();
  for (const file of unitFiles) {
    if (!VIDEO_EXT.test(file)) continue;
    const base = path.basename(file);
    // Ignore internal narration / unit-output / screen recording timestamps
    if (/^(主轨口播|口播-|u\d+_成片|20\d{2}-\d{2}-\d{2}\s)/i.test(base)) continue;
    const norm = base.replace(/^\d{3}-[0-9a-f]{8}-/i, '');
    if (!externalVideos.has(norm)) externalVideos.set(norm, file);
  }

  // 2. Match works & authors from manuscript + external video filenames
  const text = String(manuscript || '');

  // Pattern: 作者XXX ... 《YYY》 (stop before grammatical particles like 这/的/是/在)
  const authorWorkMatches = [
    ...text.matchAll(/作者\s*([\u4e00-\u9fa5A-Za-z0-9·_-]{2,10}?)(?=[这那的是在用做来去给把被与和等，,。！？\s《])/g),
  ];
  const matchedWorks = new Set();
  for (const m of authorWorkMatches) {
    const author = m[1].trim();
    if (!author || /^(原因|版权|费用|收益|盈利|成本|内容|作品)$/.test(author)) continue;
    const around = text.slice(Math.max(0, m.index - 24), m.index + m[0].length + 24);
    const workMatch = around.match(/《[^》]{1,20}》/);
    if (workMatch) {
      const work = workMatch[0];
      if (!matchedWorks.has(work)) {
        addSource(work, author);
        matchedWorks.add(work);
      }
    }
  }

  // Inspect external video filenames for meaningful titles/authors
  for (const [normName] of externalVideos) {
    const stem = normName.replace(/\.[^.]+$/, '');
    if (/聊斋.*陆判/.test(stem)) {
      addSource('《聊斋系列之〈陆判〉》', '古卷残灯');
    } else if (/tiktokio\.com1797146374/i.test(stem)) {
      if (!matchedWorks.has('《丑狐》')) addSource('《聊斋志异 · 丑狐》', '夜梦人');
    } else if (/tiktokio\.com1797146043/i.test(stem)) {
      addSource('《西游 · AI 视觉短片》（LIBTV）', '昔年 · AIGC CREATION');
    } else if (!/^(tiktokio|douyin|video|clip|raw|temp|output|render)/i.test(stem) && stem.length >= 2) {
      const cleaned = stem.replace(/^_+/, '').slice(0, 28).trim();
      const authorMatch = cleaned.match(/@([\u4e00-\u9fa5A-Za-z0-9·_-]{2,16})/);
      addSource(`《${cleaned.replace(/@[\u4e00-\u9fa5A-Za-z0-9·_-]+/, '').trim()}》`, authorMatch ? authorMatch[1] : '');
    }
  }

  return [...found.values()];
}

function findPythonBin() {
  return process.platform === 'win32' ? 'python' : 'python3';
}

async function generateProjectOutro({
  workspaceRoot,
  projectRoot,
  projectName,
  skillId,
  probeVideo,
  onProgress = () => {},
}) {
  onProgress({ stage: 'resolving', percent: 5, message: '正在加载片尾原子化技能…' });
  const { skill } = await resolveAtomicSkill(workspaceRoot, skillId);
  const renderScript = path.join(skill.root, 'scripts', 'render_outro.py');
  if (!fs.existsSync(renderScript)) {
    throw new Error(`片尾技能缺少渲染脚本：${renderScript}`);
  }

  onProgress({ stage: 'analyzing', percent: 12, message: '正在总结全篇文稿并溯源引用素材…' });
  const manuscript = await readFullManuscript(projectRoot);
  const summary = summarizeManuscript(projectName, manuscript);
  const sources = await traceProjectSources(projectRoot, manuscript);

  const outroDir = path.join(projectRoot, '谢幕动画');
  await fsp.mkdir(outroDir, { recursive: true });
  const inputJsonPath = path.join(outroDir, 'outro_input.json');
  const outputMp4Path = path.join(outroDir, '片尾谢幕_成片.mp4');
  const previewPath = path.join(outroDir, '片尾谢幕_6帧拼图.jpg');

  const payload = {
    topic_en: 'AI CINEMA',
    article_title: summary.article_title,
    summary_points: summary.summary_points,
    sources,
  };
  await fsp.writeFile(inputJsonPath, JSON.stringify(payload, null, 2), 'utf8');

  onProgress({ stage: 'rendering', percent: 18, message: '正在渲染片尾谢幕动画…' });

  await new Promise((resolve, reject) => {
    const child = spawn(
      findPythonBin(),
      [renderScript, '--input', inputJsonPath, '--output', outputMp4Path, '--preview-sheet', previewPath],
      { cwd: skill.root, windowsHide: true },
    );
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      const m = text.match(/Rendered\s+(\d+)\s*\/\s*(\d+)\s+frames/i);
      if (m) {
        const cur = Number(m[1]);
        const tot = Math.max(1, Number(m[2]));
        const pct = Math.min(96, 18 + Math.round((cur / tot) * 78));
        onProgress({ stage: 'rendering', percent: pct, message: `片尾制作中 ${pct}%` });
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `片尾渲染失败（退出码 ${code}）`));
    });
  });

  onProgress({ stage: 'finalizing', percent: 98, message: '正在写入时间线片尾…' });
  const probe = await probeVideo(outputMp4Path);
  onProgress({ stage: 'done', percent: 100, message: '片尾谢幕制作完成' });

  return {
    outputPath: outputMp4Path,
    inputPath: inputJsonPath,
    previewPath,
    probe,
    summaryPoints: payload.summary_points,
    sources: payload.sources,
    skillTitle: skill.title,
  };
}

module.exports = {
  generateProjectOutro,
  summarizeManuscript,
  traceProjectSources,
};
