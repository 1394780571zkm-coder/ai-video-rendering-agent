import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const warnings = [];

async function mustExist(rel) {
  const full = path.join(projectRoot, rel);
  const st = await fs.stat(full).catch(() => null);
  if (!st || !st.isFile()) {
    errors.push(`缺少必需离线文件: ${rel}`);
    return "";
  }
  return full;
}

async function run() {
  // 1. Offline vendor, fonts, and core engine files
  const requiredFiles = [
    "index.html",
    "hyperframes.json",
    "scene-data.js",
    "assets/css/timeline-story.css",
    "assets/js/models-3d.js",
    "assets/js/overlay-2d.js",
    "assets/js/timeline-engine.js",
    "assets/vendor/gsap/gsap-3.14.2.min.js",
    "assets/vendor/three/three.module.min.js",
    "assets/vendor/three/three.core.min.js",
    "assets/fonts/NotoSansSC-VF.ttf",
    "assets/fonts/Geom-Black.ttf",
    "assets/fonts/Geom-Bold.ttf",
    "assets/fonts/Consolas-Bold.ttf",
    "assets/fonts/Consolas-Regular.ttf",
  ];
  for (const rel of requiredFiles) {
    await mustExist(rel);
  }

  // 2. Hard visual rule checks (zero gradients, zero external CDN URLs)
  const cssPath = path.join(projectRoot, "assets/css/timeline-story.css");
  const htmlPath = path.join(projectRoot, "index.html");
  const cssText = await fs.readFile(cssPath, "utf8").catch(() => "");
  const htmlText = await fs.readFile(htmlPath, "utf8").catch(() => "");

  const gradRegex = /(?:linear-gradient|radial-gradient|conic-gradient)\s*\(/i;
  if (gradRegex.test(cssText)) {
    errors.push("硬规则拦截: assets/css/timeline-story.css 含有禁止的 gradient 渐变函数");
  }
  if (gradRegex.test(htmlText)) {
    errors.push("硬规则拦截: index.html 含有禁止的 gradient 渐变函数");
  }

  const cdnRegex = /(?:https?:)?\/\/(?:cdn|unpkg|jsdelivr|fonts\.googleapis|fonts\.gstatic)/i;
  if (cdnRegex.test(htmlText) || cdnRegex.test(cssText)) {
    errors.push("离线规则拦截: index.html 或 CSS 中检测到外部 CDN 链接");
  }

  // 3. Validate scene data (scene.json or params/example.json)
  let sceneJsonPath = path.join(projectRoot, "scene.json");
  if (!(await fs.stat(sceneJsonPath).catch(() => null))) {
    sceneJsonPath = path.join(projectRoot, "params/example.json");
  }
  const rawJson = await fs.readFile(sceneJsonPath, "utf8").catch(() => "");
  if (!rawJson) {
    errors.push("缺少剧本数据文件 scene.json 或 params/example.json");
  } else {
    const data = JSON.parse(rawJson);
    const dur = Number(data.duration);
    if (!Number.isFinite(dur) || dur <= 0 || dur > 600) {
      errors.push(`时长 duration 越界: ${data.duration}（必须在 0–600 秒之间）`);
    }

    const ids = new Set();
    const byTrack = new Map();

    for (const nd of data.nodes || []) {
      if (!nd.id || ids.has(nd.id)) errors.push(`节点 ID 缺失或重复: ${nd.id}`);
      ids.add(nd.id);
      if (Number(nd.at) < 0 || Number(nd.at) > dur) {
        errors.push(`节点 ${nd.id} 出现时间越界: at=${nd.at}, duration=${dur}`);
      }
      if (nd.type === "standee") {
        if (String(nd.title || "").length > 26) {
          errors.push(`防 PPT 化拦截: 立牌 ${nd.id} 标题过长 (${String(nd.title).length}字 > 26字)`);
        }
        const key = `${nd.track || "default"}::${Math.round(Number(nd.zOffset ?? -2.4))}`;
        if (!byTrack.has(key)) byTrack.set(key, []);
        byTrack.get(key).push(nd);
      }
    }

    for (const [key, list] of byTrack.entries()) {
      list.sort((a, b) => Number(a.x) - Number(b.x));
      for (let i = 1; i < list.length; i++) {
        const dx = Math.abs(Number(list[i].x) - Number(list[i - 1].x));
        if (dx < 5.0) {
          errors.push(`防穿模拦截: 同轨相邻立牌 ${list[i - 1].id} 与 ${list[i].id} 间距过小 (Δx=${dx.toFixed(2)} < 5.0, key=${key})`);
        }
      }
    }

    for (const ef of data.effects || []) {
      if (!ids.has(ef.target)) {
        errors.push(`特效目标节点不存在: target=${ef.target}`);
      }
    }

    const ovList = [...(data.overlays || [])].sort((a, b) => Number(a.start) - Number(b.start));
    let total2dSeconds = 0;
    let consecutive2d = 0;
    for (let i = 0; i < ovList.length; i++) {
      const ov = ovList[i];
      const ovDur = Number(ov.end) - Number(ov.start);
      if (Number(ov.start) < 0 || Number(ov.end) > dur + 0.05 || ovDur <= 0) {
        errors.push(`2D 弹窗 ${ov.id} 时间区间非法: [${ov.start}, ${ov.end}]`);
      }
      total2dSeconds += Math.max(0, ovDur);
      if (ovDur > 0 && ovDur < 1.8) {
        warnings.push(`节奏呼吸提示: 2D 弹窗 ${ov.id} 停留时长仅 ${ovDur.toFixed(2)}s（建议 ≥1.8s 保证可读）`);
      }
      if (i > 0 && Number(ov.start) < Number(ovList[i - 1].end) - 0.05) {
        errors.push(`2D 弹窗叠压冲突: ${ovList[i - 1].id} (${ovList[i - 1].end}s) 与 ${ov.id} (${ov.start}s) 重叠`);
      }
      if (i > 0 && Number(ov.start) - Number(ovList[i - 1].end) < 0.8) {
        consecutive2d += 1;
        if (consecutive2d >= 3) {
          warnings.push(`防 PPT 化提示: 检测到连续 ${consecutive2d + 1} 个 2D 弹窗（至 ${ov.id}），正式成片建议穿插回切 3D 时间线保持空间感`);
        }
      } else {
        consecutive2d = 0;
      }
    }

    // Heavy VFX quota check (anti-bloat)
    const heavyCount =
      (data.effects || []).filter((e) => e.type === "explode").length +
      ovList.filter((o) => o.type === "matryoshka_stack").length;
    const maxHeavy = Math.max(2, Math.ceil((dur / 45) * 2));
    if (heavyCount > maxHeavy) {
      warnings.push(`防臃肿提示: 重特效（爆炸/套娃）次数 ${heavyCount} 超出建议配额 ${maxHeavy}`);
    }

    const ratio2d = dur > 0 ? Math.round((total2dSeconds / dur) * 100) : 0;
    const ratio3d = Math.max(0, 100 - ratio2d);
    if (ratio2d > 75 && ovList.length >= 4) {
      warnings.push(`镜头配比提示: 当前 2D 占比 ${ratio2d}% / 3D 占比 ${ratio3d}%（常规叙事建议保持 3D 约 60–70%）`);
    }

    // Constitutional Anti-Watermark & Anti-Unit-Label Check (严禁样片水印与“第X单元/Beat/IMG”工程穿帮字样)
    const forbiddenWatermarkRegex = /(?:样片|测试样片|预览水印|DEMO\s*WATERMARK|第[一二三四五六七八九十百\d]+\s*单元|Unit\s*0?\d+|Beat\s*0?\d+|大排布[①②③④⑤1-9]|IMG-0?\d+)/i;
    const visibleStrings = [];
    for (const tr of data.tracks || []) {
      for (const tk of tr.ticks || []) if (tk.label) visibleStrings.push(`track.tick:${tk.label}`);
    }
    for (const nd of data.nodes || []) {
      for (const k of ["title", "subtitle", "meta", "watermark", "groundLabel", "tag", "name", "role", "quote", "slotTag"]) {
        if (nd[k]) visibleStrings.push(`node(${nd.id}).${k}:${nd[k]}`);
      }
      if (nd.badge?.text) visibleStrings.push(`node(${nd.id}).badge:${nd.badge.text}`);
    }
    for (const ov of data.overlays || []) {
      for (const k of ["dateLabel", "title", "subtitle", "eyebrow", "quote", "claim", "truth", "stampText", "warnTag", "breakText"]) {
        if (ov[k]) visibleStrings.push(`overlay(${ov.id}).${k}:${ov[k]}`);
      }
    }
    for (const s of visibleStrings) {
      if (forbiddenWatermarkRegex.test(s)) {
        errors.push(`底层宪法拦截（禁止工程水印或单元编号上屏）: ${s}`);
      }
    }

    // Standee Multi-Color & Low/Med/High Saturation Hierarchy Guardrail (三大构成色彩主次检查)
    const standees = (data.nodes || []).filter((n) => n.type === "standee");
    if (standees.length >= 3) {
      const coloredCount = standees.filter((n) => (n.theme && n.theme !== "light") || n.importance || n.fillColor || n.accentBand).length;
      if (coloredCount === 0) {
        errors.push(
          `色彩配比拦截: 检测到 ${standees.length} 座立牌全部为单一纯白色 (theme="light")！必须按低中高饱和度配置主次立牌`
        );
      }
    }
    if (standees.length >= 4) {
      const highThemes = new Set(["emerald", "high_emerald", "high_amber", "vermilion", "high_vermilion", "high_cobalt", "dark", "high_dark_orange"]);
      const highCount = standees.filter((n) => n.importance === "high" || (!n.importance && highThemes.has(n.theme))).length;
      if (highCount === standees.length) {
        warnings.push(
          `三大构成主次提示: 检测到全部 ${standees.length} 座立牌均为高饱和重点档 (high)，全员抢戏会丧失视觉焦点；建议次要分支改用 low_slate/low_sage/low_sand，过渡节点用 cobalt/amber/mint`
        );
      } else if (highCount === 0) {
        warnings.push(
          `三大构成主次提示: 检测到 ${standees.length} 座立牌中没有任何高饱和核心焦点 (importance="high")，建议为本单元核心主角开启 high 档双层底座与大小字极差细节`
        );
      }
    }
  }

  const report = {
    ok: errors.length === 0,
    projectRoot,
    errors,
    warnings,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run();
