import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import sharp from 'sharp';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
};
const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const smooth = (v) => { const x = clamp(v, 0, 1); return x * x * (3 - 2 * x); };
const font = 'Microsoft YaHei, SimHei, Arial, sans-serif';
const text = (x, y, value, size, fill = '#ffffff', weight = 700, extra = '') =>
  `<text x="${x}" y="${y}" fill="${fill}" font-family="${font}" font-size="${size}" font-weight="${weight}" ${extra}>${esc(value)}</text>`;
const rect = (x, y, w, h, fill, radius = 0, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" ${extra}/>`;
const group = (content, time, offset = 0, duration = 2) => {
  const p = smooth((time - offset) / 0.32);
  const exit = smooth((duration - time) / 0.24);
  return `<g opacity="${(p * exit).toFixed(3)}" transform="translate(0 ${(1 - p) * 18})">${content}</g>`;
};
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">${body}</svg>`;

function layer(spec, time, which) {
  const l = spec.lines;
  const a = spec.accent || '#f0d05b';
  const item = (i, content, delay = i * 0.13) => group(content, time, delay, spec.duration || 2);
  let front = '';
  let back = '';
  switch (spec.layout) {
    case 'hero-detail':
      front += item(0, text(58, 220, l[0], 116, '#ffffff', 900));
      l.slice(1, 4).forEach((v, i) => { front += item(i + 1, text(64, 365 + i * 47, v, 27, '#ffffff', 600), 0.25 + i * 0.15); });
      front += rect(60, 250, 300, 7, a, 3);
      break;
    case 'stacked-benefits':
      l.slice(0, 3).forEach((v, i) => { front += item(i, text(915, 230 + i * 105, v, 60, i === 0 ? a : '#ffffff', 800), i * 0.2); });
      break;
    case 'step-tags':
      l.slice(0, 3).forEach((v, i) => {
        const y = 145 + i * 122;
        const width = Math.max(240, v.length * 36 + 38);
        front += item(i, rect(55, y - 53, width, 70, '#f7f7f5', 7) + text(73, y - 7, v, 35, '#16201d', 700) + rect(55, y - 76, 165, 19, '#172c22', 3) + text(64, y - 61, '重点', 12, a, 700), i * 0.24);
      });
      break;
    case 'number-compare':
      front += item(0, text(52, 185, l[1], 48, '#ffffff', 700));
      front += item(1, text(44, 440, l[0], 230, '#ffffff', 900), 0.12);
      l.slice(2, 5).forEach((v, i) => { front += item(i + 2, text(955, 230 + i * 92, v, 39, '#ffffff', 700), 0.25 + i * 0.16); });
      break;
    case 'conclusion-pills':
      front += item(0, text(54, 114, l[0], 50, '#ffffff', 800));
      l.slice(1, 5).forEach((v, i) => {
        const y = 85 + i * 105;
        front += item(i + 1, rect(932, y, 295, 70, '#075d5a', 34, 'fill-opacity="0.78" stroke="#ffffff" stroke-width="3"') + text(1080, y + 48, v, 30, '#ffffff', 700, 'text-anchor="middle"'), 0.17 + i * 0.14);
      });
      break;
    case 'checklist':
      l.slice(0, 4).forEach((v, i) => {
        const y = 190 + i * 95;
        front += item(i, `<path d="M 66 ${y - 18} l 15 15 28 -38" fill="none" stroke="${a}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>` + text(126, y, v, 37, '#ffffff', 700), i * 0.16);
      });
      break;
    case 'oval-options':
      l.slice(0, 4).forEach((v, i) => {
        const y = 126 + i * 98;
        front += item(i, rect(61, y - 45, 280, 65, '#ffffff', 32, `fill-opacity="0.94" stroke="${i === 0 ? a : '#ffffff'}" stroke-width="3"`) + text(201, y - 2, v, 30, '#192421', 700, 'text-anchor="middle"'), i * 0.16);
      });
      break;
    case 'editorial-note':
      front += item(0, text(65, 157, l[0], 49, '#ffffff', 800));
      front += item(1, text(65, 230, l[1], 31, '#ffffff', 500), 0.17);
      front += item(2, `<ellipse cx="213" cy="136" rx="173" ry="58" fill="none" stroke="${a}" stroke-width="5" transform="rotate(-7 213 136)"/>`, 0.35);
      break;
    case 'behind-person':
      {
        const chars = Array.from(l[0]);
        const size = Math.min(360, Math.floor(470 / Math.max(1, chars.length - 1)));
        back += item(0, text(160, 550, chars[0] || '', size, a, 900), 0);
        back += item(1, text(820, 550, chars.slice(1).join(''), size, a, 900), 0.12);
        front += item(2, text(966, 642, l[1], 38, '#ffffff', 800), 0.32);
      }
      break;
    default: throw new Error(`未知排版: ${spec.layout}`);
  }
  return svg(which === 'front' ? front : back);
}

function presenter() {
  return svg(`<defs><clipPath id="person"><path d="M 436 720 L 447 586 Q 481 539 554 525 L 572 477 Q 538 452 531 395 Q 505 382 514 354 L 525 350 Q 523 245 632 230 Q 751 237 751 355 Q 777 360 761 394 L 750 399 Q 747 452 710 479 L 726 526 Q 814 548 841 613 L 862 720 Z"/></clipPath></defs>
  <rect width="1280" height="720" fill="#23302d"/><rect x="0" y="0" width="220" height="720" fill="#343d31"/><rect x="240" y="0" width="24" height="720" fill="#677064" opacity="0.35"/><rect x="995" y="0" width="32" height="720" fill="#74604c" opacity="0.45"/>
  <g clip-path="url(#person)"><path d="M 436 720 L 447 586 Q 481 539 554 525 L 572 477 Q 538 452 531 395 Q 505 382 514 354 L 525 350 Q 523 245 632 230 Q 751 237 751 355 Q 777 360 761 394 L 750 399 Q 747 452 710 479 L 726 526 Q 814 548 841 613 L 862 720 Z" fill="#1a1d1b"/><ellipse cx="639" cy="363" rx="107" ry="139" fill="#c48d6b"/><path d="M 523 352 Q 518 236 638 217 Q 766 224 756 362 Q 743 310 720 291 Q 622 332 547 302 Z" fill="#20201e"/><path d="M 547 528 Q 632 602 723 527 L 830 578 L 874 722 L 416 722 L 445 581 Z" fill="#171a19"/><path d="M 589 395 Q 610 408 630 395 M 669 395 Q 689 407 710 395" fill="none" stroke="#392c29" stroke-width="4"/><path d="M 619 450 Q 643 464 675 449" fill="none" stroke="#754d41" stroke-width="4" stroke-linecap="round"/></g>`);
}
function mediaPreview() {
  return svg(`<rect width="1280" height="720" fill="#153c30"/><rect x="0" y="486" width="1280" height="234" fill="#102820"/><rect x="161" y="88" width="360" height="564" rx="53" fill="#0b0d0c" stroke="#68756e" stroke-width="8"/><rect x="183" y="108" width="316" height="523" rx="33" fill="#eef1eb"/><rect x="286" y="113" width="111" height="22" rx="11" fill="#0b0d0c"/><rect x="204" y="157" width="270" height="32" rx="16" fill="#d5dfd8"/><circle cx="223" cy="173" r="7" fill="#809489"/><rect x="204" y="215" width="270" height="53" rx="10" fill="#a9cebd"/><rect x="204" y="287" width="121" height="180" rx="13" fill="#d3dfd3"/><rect x="347" y="287" width="127" height="180" rx="13" fill="#dce4d8"/><rect x="216" y="310" width="97" height="75" rx="7" fill="#81a88d"/><rect x="359" y="310" width="103" height="75" rx="7" fill="#9abc9d"/><rect x="216" y="401" width="75" height="8" rx="4" fill="#789182"/><rect x="359" y="401" width="87" height="8" rx="4" fill="#789182"/><rect x="204" y="487" width="270" height="110" rx="12" fill="#d6e1d4"/><rect x="221" y="509" width="85" height="67" rx="8" fill="#8db59b"/><rect x="325" y="517" width="125" height="10" rx="5" fill="#8aa392"/><rect x="325" y="542" width="100" height="8" rx="4" fill="#a2b9a8"/><circle cx="341" cy="612" r="8" fill="#89968e"/>`);
}

async function png(svgSource, width, height) {
  return sharp(Buffer.from(svgSource)).resize(width, height).png().toBuffer();
}
async function still(spec, out) {
  await fs.mkdir(out, { recursive: true });
  const width = spec.width || 1280, height = spec.height || 720;
  const back = await png(layer(spec, 1, 'back'), width, height);
  const front = await png(layer(spec, 1, 'front'), width, height);
  await fs.writeFile(path.join(out, 'back.png'), back);
  await fs.writeFile(path.join(out, 'front.png'), front);
  const base = spec.previewImage ? await sharp(spec.previewImage).resize(width, height, { fit: 'cover' }).png().toBuffer() : await png(spec.layout === 'stacked-benefits' ? mediaPreview() : presenter(), width, height);
  const cutout = spec.cutoutImage ? await sharp(spec.cutoutImage).resize(width, height, { fit: 'cover' }).png().toBuffer() : await png(presenter().replace(/<rect width="1280" height="720" fill="#23302d"\/>.*?<g clip-path/s, '<g clip-path'), width, height);
  const layers = spec.layout === 'behind-person' ? [{ input: back }, { input: cutout }, { input: front }] : [{ input: back }, { input: front }];
  const preview = await sharp(base).composite(layers).png().toBuffer();
  await fs.writeFile(path.join(out, 'preview.png'), preview);
}
async function frames(spec, out) {
  const width = spec.width || 1280, height = spec.height || 720;
  const fps = spec.fps || 25, count = Math.ceil((spec.duration || 2) * fps);
  for (const which of ['front', 'back']) await fs.mkdir(path.join(out, `${which}-frames`), { recursive: true });
  for (let i = 0; i < count; i++) {
    const t = i / fps;
    for (const which of ['front', 'back']) {
      const frame = await png(layer(spec, t, which), width, height);
      await fs.writeFile(path.join(out, `${which}-frames`, `${String(i).padStart(5, '0')}.png`), frame);
    }
  }
  return fps;
}
function run(command, argv) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, argv, { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${command} 退出码 ${code}`)));
  });
}
async function encode(out, fps) {
  for (const which of ['front', 'back']) {
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', path.join(out, `${which}-frames`, '%05d.png'), '-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0', path.join(out, `${which}.mov`)]);
  }
}
async function renderReference(output) {
  const samples = JSON.parse(await fs.readFile(path.join(root, 'presets.json'), 'utf8'));
  const width = 960, height = 540, fps = 25, duration = 2.2;
  const frameRoot = path.join(root, 'outputs', '参考视频帧');
  await fs.mkdir(frameRoot, { recursive: true });
  const portraitPath = path.join(root, 'assets', '真人口播原图.png');
  const cutoutPath = path.join(root, 'assets', '真人口播抠像.png');
  const cutoutMeta = await sharp(cutoutPath).metadata();
  if (!cutoutMeta.hasAlpha) throw new Error('真人口播抠像.png 必须带透明通道');
  const personBase = await sharp(portraitPath).resize(width, height, { fit: 'cover' }).png().toBuffer();
  const personCutout = await sharp(cutoutPath).resize(width, height, { fit: 'cover' }).png().toBuffer();
  let frameIndex = 0;
  for (const original of samples) {
    const spec = { ...original, duration };
    for (let i = 0; i < Math.round(duration * fps); i++) {
      const time = i / fps;
      const back = await png(layer(spec, time, 'back'), width, height);
      const front = await png(layer(spec, time, 'front'), width, height);
      const layers = spec.layout === 'behind-person'
        ? [{ input: back }, { input: personCutout }, { input: front }]
        : [{ input: back }, { input: front }];
      const frame = await sharp(personBase).composite(layers).png().toBuffer();
      await fs.writeFile(path.join(frameRoot, `${String(frameIndex++).padStart(5, '0')}.png`), frame);
    }
  }
  await fs.mkdir(path.dirname(output), { recursive: true });
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', path.join(frameRoot, '%05d.png'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', output]);
  console.log(output);
}
async function main() {
  if (args.includes('--reference')) {
    await renderReference(path.resolve(root, option('--out', 'outputs/参考视频候选.mp4')));
    return;
  }
  if (args.includes('--sample')) {
    const samples = JSON.parse(await fs.readFile(path.join(root, 'presets.json'), 'utf8'));
    const output = path.resolve(root, option('--out', 'outputs/九式实验'));
    const previews = [];
    for (let i = 0; i < samples.length; i++) {
      const scene = path.join(output, `场景${String(i + 1).padStart(2, '0')}_${samples[i].layout}`);
      await still(samples[i], scene);
      previews.push(await sharp(path.join(scene, 'preview.png')).resize(480, 270).toBuffer());
      const motion = { ...samples[i], width: 640, height: 360, fps: 15, duration: 1.6 };
      const motionOut = path.join(scene, '动画实验');
      await encode(motionOut, await frames(motion, motionOut));
    }
    const tiles = previews.map((input, i) => ({ input, left: (i % 3) * 480, top: Math.floor(i / 3) * 270 }));
    const board = await sharp({ create: { width: 1440, height: 810, channels: 4, background: '#202725' } }).composite(tiles).png().toBuffer();
    await fs.writeFile(path.join(output, '九式总览.png'), board);
    console.log(output);
    return;
  }
  const input = option('--input');
  if (!input) throw new Error('需要 --input 输入 JSON，或使用 --sample');
  const inputPath = path.resolve(input);
  const spec = JSON.parse(await fs.readFile(inputPath, 'utf8'));
  if (!Array.isArray(spec.lines) || !spec.lines.length || !spec.lines.every(v => typeof v === 'string')) throw new Error('lines 必须是非空文字数组');
  if (![spec.width, spec.height, spec.fps, spec.duration].every(v => Number.isFinite(v) && v > 0)) throw new Error('width、height、fps、duration 必须为正数');
  const limits = { 'hero-detail': [1, 4, 7], 'stacked-benefits': [3, 3, 6], 'step-tags': [3, 3, 7], 'number-compare': [5, 5, 7], 'conclusion-pills': [5, 5, 7], checklist: [4, 4, 9], 'oval-options': [4, 4, 7], 'editorial-note': [2, 2, 9], 'behind-person': [2, 2, 4] };
  const limit = limits[spec.layout];
  if (!limit || spec.lines.length < limit[0] || spec.lines.length > limit[1] || spec.lines.some(v => Array.from(v).length > limit[2])) throw new Error('当前排版的字句数或单句长度超限，请精简文字或调整版式');
  if (Math.abs(spec.width / spec.height - 16 / 9) > 0.04) throw new Error('当前母工程为 16:9；其他比例需要先重新排版，不能直接拉伸');
  for (const key of ['previewImage', 'cutoutImage']) if (spec[key]) spec[key] = path.resolve(path.dirname(inputPath), spec[key]);
  if (spec.layout === 'behind-person' && spec.previewImage && !spec.cutoutImage) throw new Error('人物后景使用真实预览底图时，必须提供对应透明人物帧 cutoutImage');
  if (spec.cutoutImage) {
    const cutoutMeta = await sharp(spec.cutoutImage).metadata();
    if (!cutoutMeta.hasAlpha) throw new Error('cutoutImage 必须带透明通道');
    if (spec.previewImage) {
      const previewMeta = await sharp(spec.previewImage).metadata();
      if (previewMeta.width !== cutoutMeta.width || previewMeta.height !== cutoutMeta.height) throw new Error('预览底图与人物抠像帧尺寸必须相同');
    }
  }
  const output = path.resolve(option('--out', 'outputs/自定义片段'));
  await still(spec, output);
  await encode(output, await frames(spec, output));
  console.log(output);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
