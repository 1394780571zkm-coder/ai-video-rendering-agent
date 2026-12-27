import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..");
const assetsRoot = path.join(projectRoot, "assets");
const framesRoot = path.join(assetsRoot, "rice-frames");
const generatedSource = path.join(assetsRoot, "generated", "rice-growth-spritesheet-v3-tight-alpha.png");
const generatedSoilSource = path.join(assetsRoot, "generated", "soil-photographic-source-v2.png");

const WIDTH = 900;
const HEIGHT = 900;
const ANCHOR_X = 450;
const ANCHOR_Y = 705;

const colors = {
  seed: "#D7A33E",
  seedDark: "#A66F27",
  root: "#F1DEB7",
  rootEdge: "#D8C08D",
  young: "#79A84D",
  green: "#4F7D38",
  deep: "#365E32",
  olive: "#65723A",
  gold: "#D5A83D",
  goldLight: "#E8C85B",
  shadow: "#4D3B25",
};

function svgDocument(body, width = WIDTH, height = HEIGHT, seed = 1) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <filter id="paper" x="-18%" y="-18%" width="136%" height="136%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="${seed}" result="noise"/>
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="2.2" xChannelSelector="R" yChannelSelector="G" result="rough"/>
      <feColorMatrix in="noise" type="matrix" values="0.22 0 0 0 0.62  0 0.22 0 0 0.58  0 0 0.22 0 0.46  0 0 0 0.30 0" result="grainTint"/>
      <feComposite in="grainTint" in2="rough" operator="in" result="paperGrain"/>
      <feBlend in="rough" in2="paperGrain" mode="multiply" result="papered"/>
      <feDropShadow in="papered" dx="5" dy="7" stdDeviation="3.2" flood-color="${colors.shadow}" flood-opacity="0.22"/>
    </filter>
    <filter id="rootPaper" x="-30%" y="-25%" width="160%" height="160%" color-interpolation-filters="sRGB">
      <feDropShadow dx="3" dy="4" stdDeviation="2" flood-color="#3C2919" flood-opacity="0.24"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="${seed + 23}" result="rootNoise"/>
      <feDisplacementMap in="SourceGraphic" in2="rootNoise" scale="1.5" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
  </defs>
  ${body}
</svg>`;
}

function leaf(x, y, length, width, angle, fill, flip = false) {
  const direction = flip ? -1 : 1;
  const bend = width * 0.8 * direction;
  return `<path d="M 0 0 C ${-width * 0.18} ${-length * 0.28}, ${-width * 0.52 + bend} ${-length * 0.72}, 0 ${-length} C ${width * 0.66 + bend} ${-length * 0.70}, ${width * 0.46} ${-length * 0.24}, 0 0 Z" fill="${fill}" transform="translate(${x} ${y}) rotate(${angle})"/>`;
}

function seed(x = ANCHOR_X, y = ANCHOR_Y + 31, cracked = false) {
  return `<g transform="translate(${x} ${y}) rotate(-14)" filter="url(#paper)">
    <path d="M -42 -12 C -30 -36, 16 -37, 45 -10 C 30 18, -11 28, -43 11 Z" fill="${colors.seed}"/>
    <path d="M 27 -16 C 40 -12, 48 -5, 48 3 C 34 4, 24 -2, 18 -10 Z" fill="#E7C263"/>
    <path d="M -31 8 C -5 17, 18 13, 37 2" fill="none" stroke="${colors.seedDark}" stroke-width="5" stroke-linecap="round" opacity="0.65"/>
    ${cracked ? `<path d="M -4 -25 L -12 -8 L 2 2 L -7 18" fill="none" stroke="#7D5423" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
  </g>`;
}

function rootSystem(stage) {
  if (stage <= 1) return "";
  const extent = [0, 58, 94, 125, 145, 164, 176, 186, 194, 202][stage - 1] || 58;
  const branches = Math.max(0, Math.min(8, stage - 2));
  const paths = [
    `<path d="M ${ANCHOR_X} ${ANCHOR_Y} C ${ANCHOR_X - 5} ${ANCHOR_Y + extent * 0.26}, ${ANCHOR_X + 15} ${ANCHOR_Y + extent * 0.62}, ${ANCHOR_X - 7} ${ANCHOR_Y + extent}"/>`,
  ];
  const offsets = [-18, 20, -31, 34, -45, 48, -56, 59];
  for (let i = 0; i < branches; i += 1) {
    const side = offsets[i];
    const startY = ANCHOR_Y + 28 + i * 10;
    const endY = Math.min(HEIGHT - 24, startY + 55 + i * 9);
    paths.push(`<path d="M ${ANCHOR_X + (i % 2 ? 4 : -3)} ${startY} C ${ANCHOR_X + side * 0.34} ${startY + 16}, ${ANCHOR_X + side * 0.72} ${endY - 18}, ${ANCHOR_X + side} ${endY}"/>`);
  }
  return `<g fill="none" stroke="${colors.root}" stroke-width="11" stroke-linecap="round" filter="url(#rootPaper)">
    <g stroke="${colors.rootEdge}" stroke-width="16" opacity="0.65">${paths.join("")}</g>
    ${paths.join("")}
  </g>`;
}

function stem(x, topY, bend = 0, color = colors.green, width = 19) {
  const d = `M ${x} ${ANCHOR_Y + 5} C ${x - bend * 0.25} ${ANCHOR_Y - 150}, ${x + bend * 0.55} ${topY + 80}, ${x + bend} ${topY}`;
  return `<g>
    <path d="${d}" fill="none" stroke="#304D2C" stroke-width="${width + 6}" stroke-linecap="round" opacity="0.28" transform="translate(4 5)"/>
    <path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>
    <path d="${d}" fill="none" stroke="#A3B96A" stroke-width="${Math.max(3, width * 0.18)}" stroke-linecap="round" opacity="0.42" transform="translate(-2 0)"/>
  </g>`;
}

function panicle(x, y, direction = 1, mature = false, scale = 1) {
  const stemColor = mature ? colors.olive : colors.green;
  const grainColor = mature ? colors.gold : "#8FA24E";
  const light = mature ? colors.goldLight : "#A7B75C";
  const main = `<path d="M 0 0 C ${20 * direction * scale} ${-24 * scale}, ${48 * direction * scale} ${-64 * scale}, ${59 * direction * scale} ${-101 * scale}" fill="none" stroke="${stemColor}" stroke-width="${8 * scale}" stroke-linecap="round"/>`;
  const twigs = [];
  const grains = [];
  for (let i = 0; i < 7; i += 1) {
    const yy = -26 - i * 12;
    const side = i % 2 === 0 ? 1 : -1;
    const endX = direction * (22 + i * 2) + side * (16 + i * 1.3);
    twigs.push(`<path d="M ${direction * (10 + i * 3)} ${yy} C ${endX * 0.7} ${yy - 7}, ${endX * 0.88} ${yy - 15}, ${endX} ${yy - 21}"/>`);
    grains.push(`<ellipse cx="${endX}" cy="${yy - 23}" rx="${5.5 * scale}" ry="${11 * scale}" transform="rotate(${direction * 28} ${endX} ${yy - 23})" fill="${i % 2 ? grainColor : light}"/>`);
  }
  return `<g transform="translate(${x} ${y}) rotate(${direction * 9}) scale(${scale})" filter="url(#paper)">
    ${main}
    <g fill="none" stroke="${stemColor}" stroke-width="5" stroke-linecap="round">${twigs.join("")}</g>
    ${grains.join("")}
  </g>`;
}

function plantBody(stage) {
  if (stage === 1) return seed();
  if (stage === 2) {
    return `${rootSystem(stage)}${seed(ANCHOR_X, ANCHOR_Y + 31, true)}
      <path d="M ${ANCHOR_X - 2} ${ANCHOR_Y + 6} C ${ANCHOR_X - 14} ${ANCHOR_Y - 8}, ${ANCHOR_X - 18} ${ANCHOR_Y - 22}, ${ANCHOR_X - 7} ${ANCHOR_Y - 38}" fill="none" stroke="${colors.young}" stroke-width="14" stroke-linecap="round" filter="url(#paper)"/>`;
  }
  if (stage === 3) {
    return `${rootSystem(stage)}${seed(ANCHOR_X, ANCHOR_Y + 31, true)}
      ${stem(ANCHOR_X, ANCHOR_Y - 116, -8, colors.young, 16)}
      <g filter="url(#paper)">${leaf(ANCHOR_X - 1, ANCHOR_Y - 42, 112, 25, -27, colors.young)}</g>`;
  }

  const configs = {
    4: { top: 510, leaves: [[-2, 622, 122, 28, -48, colors.young], [3, 590, 132, 28, 45, colors.young]] },
    5: { top: 440, leaves: [[-2, 625, 165, 32, -54, colors.green], [3, 588, 188, 34, 52, colors.young], [-1, 542, 158, 30, -38, colors.young]] },
    6: { top: 355, leaves: [[-8, 632, 208, 36, -57, colors.green], [8, 612, 220, 37, 58, colors.young], [-5, 548, 215, 34, -44, colors.green], [7, 508, 180, 32, 43, colors.young]] },
    7: { top: 245, leaves: [[-12, 634, 265, 39, -61, colors.deep], [14, 617, 284, 40, 62, colors.green], [-8, 548, 260, 37, -50, colors.green], [10, 488, 235, 35, 49, colors.young], [-3, 410, 190, 31, -31, colors.green]] },
    8: { top: 188, leaves: [[-17, 638, 306, 40, -62, colors.deep], [18, 620, 315, 42, 63, colors.green], [-10, 550, 290, 39, -52, colors.green], [11, 480, 265, 36, 50, colors.young], [-4, 386, 205, 33, -34, colors.green]] },
    9: { top: 172, leaves: [[-20, 640, 318, 41, -63, colors.deep], [22, 622, 326, 43, 64, colors.olive], [-12, 548, 300, 40, -53, colors.green], [12, 472, 275, 37, 51, colors.olive], [-4, 390, 208, 33, -35, colors.green]] },
    10: { top: 166, leaves: [[-24, 642, 324, 42, -63, colors.deep], [25, 624, 332, 44, 64, colors.olive], [-14, 554, 306, 41, -54, colors.olive], [14, 478, 280, 38, 52, colors.green], [-5, 392, 214, 34, -36, colors.olive]] },
  };
  const cfg = configs[stage];
  const body = [rootSystem(stage)];

  if (stage >= 6) {
    body.push(stem(ANCHOR_X - 24, cfg.top + 34, -18, stage >= 9 ? colors.olive : colors.green, 17));
    body.push(stem(ANCHOR_X + 27, cfg.top + 48, 21, stage >= 9 ? colors.olive : colors.green, 17));
  }
  body.push(stem(ANCHOR_X, cfg.top, stage >= 8 ? 8 : 0, stage >= 9 ? colors.olive : colors.green, 20));
  body.push(`<g filter="url(#paper)">${cfg.leaves.map(([dx, y, len, w, angle, fill], i) => leaf(ANCHOR_X + dx, y, len, w, angle, fill, i % 2 === 1)).join("")}</g>`);

  if (stage === 8) body.push(panicle(ANCHOR_X + 8, cfg.top + 14, 1, false, 0.82));
  if (stage === 9) {
    body.push(panicle(ANCHOR_X + 8, cfg.top + 18, 1, true, 0.91));
    body.push(panicle(ANCHOR_X - 43, cfg.top + 66, -1, false, 0.78));
  }
  if (stage === 10) {
    body.push(panicle(ANCHOR_X + 9, cfg.top + 18, 1, true, 1.0));
    body.push(panicle(ANCHOR_X - 44, cfg.top + 59, -1, true, 0.86));
    body.push(panicle(ANCHOR_X + 50, cfg.top + 72, 1, true, 0.81));
  }
  return body.join("");
}

function frameSvg(stage) {
  const body = `<g>${plantBody(stage)}</g>`;
  return svgDocument(body, WIDTH, HEIGHT, 100 + stage * 13);
}

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function soilBackSvg() {
  const rand = lcg(81203);
  const flecks = [];
  const palette = ["#70452F", "#9B6744", "#B37B51", "#5C3928", "#C09369"];
  for (let i = 0; i < 250; i += 1) {
    const cx = Math.round(rand() * 1920);
    const cy = Math.round(rand() * 340);
    const rx = 3 + Math.round(rand() * 15);
    const ry = 2 + Math.round(rand() * 8);
    const angle = Math.round(rand() * 170 - 85);
    const color = palette[Math.floor(rand() * palette.length)];
    const opacity = (0.16 + rand() * 0.32).toFixed(2);
    flecks.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${color}" opacity="${opacity}" transform="rotate(${angle} ${cx} ${cy})"/>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1920" height="340" viewBox="0 0 1920 340">
    <rect width="1920" height="340" fill="#8A5A3A"/>
    ${flecks.join("")}
  </svg>`;
}

function soilCapSvg() {
  const points = [];
  const edgeOffsets = [0, 3, 1, 4];
  for (let x = 0; x <= 1920; x += 40) {
    const y = 9 + edgeOffsets[(x / 40) % edgeOffsets.length];
    points.push(`${x},${y.toFixed(1)}`);
  }
  const topPath = `M ${points.join(" L ")} L 1920,56 L 0,56 Z`;
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1920" height="56" viewBox="0 0 1920 56">
    <path d="${topPath}" fill="#6E452F"/>
    <path d="M 0 25 C 260 18, 520 31, 780 23 S 1320 29, 1920 21 L 1920 56 L 0 56 Z" fill="#7F5135" opacity="0.9"/>
    <path d="M 0 18 C 300 9, 620 26, 910 15 S 1460 23, 1920 14" fill="none" stroke="#B17B51" stroke-width="5" stroke-linecap="round" opacity="0.65"/>
  </svg>`;
}

async function renderPng(svg, outPath, width, height) {
  await sharp(Buffer.from(svg)).resize(width, height, { fit: "fill" }).png({ compressionLevel: 9, palette: false }).toFile(outPath);
}

async function isolateSeedOnly(input) {
  const { data, info } = await input.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let offset = 0; offset < data.length; offset += 4) {
    const red = data[offset];
    const green = data[offset + 1];
    const blue = data[offset + 2];
    const alpha = data[offset + 3];
    const isSeedGold =
      alpha > 0 &&
      red > 78 &&
      green > 45 &&
      blue < 145 &&
      red > blue * 1.18 &&
      green > blue * 0.72;
    if (!isSeedGold) data[offset + 3] = 0;
  }
  return sharp(data, { raw: info });
}

async function keepLargestOpaqueComponent(input) {
  const { data, info } = await input.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const visited = new Uint8Array(width * height);
  let largest = [];
  const neighbors = [-1, 1, -width, width, -width - 1, -width + 1, width - 1, width + 1];

  for (let index = 0; index < width * height; index += 1) {
    if (visited[index] || data[index * 4 + 3] <= 8) continue;
    const queue = [index];
    const component = [];
    visited[index] = 1;
    while (queue.length) {
      const current = queue.pop();
      component.push(current);
      const x = current % width;
      const y = Math.floor(current / width);
      for (const delta of neighbors) {
        const next = current + delta;
        if (next < 0 || next >= width * height || visited[next]) continue;
        const nx = next % width;
        const ny = Math.floor(next / width);
        if (Math.abs(nx - x) > 1 || Math.abs(ny - y) > 1) continue;
        if (data[next * 4 + 3] <= 8) continue;
        visited[next] = 1;
        queue.push(next);
      }
    }
    if (component.length > largest.length) largest = component;
  }

  const keep = new Uint8Array(width * height);
  for (const index of largest) keep[index] = 1;
  for (let index = 0; index < width * height; index += 1) {
    if (!keep[index]) data[index * 4 + 3] = 0;
  }
  return sharp(data, { raw: info });
}

async function expandPaperRim(input, stage) {
  const basePng = await input.png().toBuffer();
  const metadata = await sharp(basePng).metadata();
  const mask = await sharp(basePng)
    .extractChannel(3)
    .dilate(4)
    .blur(0.35)
    .raw()
    .toBuffer();
  const paper = Buffer.alloc(metadata.width * metadata.height * 4);
  const rand = lcg(8419 + stage * 97);
  for (let index = 0; index < metadata.width * metadata.height; index += 1) {
    const grain = Math.round((rand() - 0.5) * 10);
    paper[index * 4] = Math.max(0, Math.min(255, 246 + grain));
    paper[index * 4 + 1] = Math.max(0, Math.min(255, 242 + grain));
    paper[index * 4 + 2] = Math.max(0, Math.min(255, 230 + grain));
    paper[index * 4 + 3] = mask[index];
  }
  const merged = await sharp(paper, {
    raw: {
      width: metadata.width,
      height: metadata.height,
      channels: 4,
    },
  })
    .composite([{ input: basePng, left: 0, top: 0 }])
    .png()
    .toBuffer();
  return sharp(merged);
}

async function generatedRiceFrame(stage) {
  const metadata = await sharp(generatedSource).metadata();
  const xCuts = [0, 0.2, 0.4, 0.6, 0.8, 1].map((ratio) => Math.round(metadata.width * ratio));
  const yCuts = [0, 0.5, 1].map((ratio) => Math.round(metadata.height * ratio));
  const column = (stage - 1) % 5;
  const row = stage <= 5 ? 0 : 1;
  const cell = sharp(generatedSource).extract({
    left: xCuts[column],
    top: yCuts[row],
    width: xCuts[column + 1] - xCuts[column],
    height: yCuts[row + 1] - yCuts[row],
  });

  // Keep only the centered stage and preserve the narrow paper rim that hugs its silhouette.
  const centeredSubject = await keepLargestOpaqueComponent(cell);
  const subject = await expandPaperRim(centeredSubject, stage);
  const sourceAnchorY = [318, 300, 327, 342, 354, 402, 394, 408, 400, 407][stage - 1];
  const scales = [1.4, 1.4, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.6, 1.7];
  const scale = scales[stage - 1];
  const cellWidth = xCuts[column + 1] - xCuts[column];
  const cellHeight = yCuts[row + 1] - yCuts[row];
  const resizedWidth = Math.round(cellWidth * scale);
  const resizedHeight = Math.round(cellHeight * scale);
  const targetY = stage === 1 ? 619 : stage === 2 ? 679 : ANCHOR_Y;
  const top = Math.round(targetY - sourceAnchorY * scale);
  const left = Math.round((WIDTH - resizedWidth) / 2);

  return sharp({
    create: {
      width: WIDTH,
      height: HEIGHT,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  }).composite([
    {
      input: await subject.resize(resizedWidth, resizedHeight, { fit: "fill" }).png().toBuffer(),
      left,
      top,
    },
  ]);
}

async function main() {
  await fs.mkdir(framesRoot, { recursive: true });
  const outputs = [];
  for (let stage = 1; stage <= 10; stage += 1) {
    const filename = `frame-${String(stage).padStart(2, "0")}.png`;
    const output = path.join(framesRoot, filename);
    await (await generatedRiceFrame(stage)).png({ compressionLevel: 9, palette: false }).toFile(output);
    outputs.push({ stage, filename, anchor: { x: ANCHOR_X, y: ANCHOR_Y } });
  }
  await sharp(generatedSoilSource)
    .resize(1920, 340, { fit: "cover", position: "north" })
    .png({ compressionLevel: 9, palette: false })
    .toFile(path.join(assetsRoot, "soil-back.png"));
  await fs.writeFile(
    path.join(assetsRoot, "rice-frames.json"),
    `${JSON.stringify({ width: WIDTH, height: HEIGHT, anchor: { x: ANCHOR_X, y: ANCHOR_Y }, paperRimExpansionPx: 4, frames: outputs }, null, 2)}\n`,
    "utf8",
  );
  console.log(`generated ${outputs.length} rice frames at ${framesRoot}`);
}

await main();
