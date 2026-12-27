import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const destination = path.join(root, '复现代码/HyperFrames/inputs');
fs.mkdirSync(destination, { recursive: true });
const blocks = [];
function block(id, text, x, y, width, height, group = 'body') {
  blocks.push({ id, text, group, box: { x, y, width, height } });
}
block('top-left', '报纸的版面来自文稿，也回应上下文。先建立整页印象，再用镜头靠近关键文字，让内容的层次自然显现。', 620, 26, 415, 105);
block('top-right', '文章提供内容，图像让名词变得具体。标题、照片与正文共同构成阅读顺序。需要精读的文字，按整页同字号统一清空并重新排字，让每一栏拥有一致的字形与印刷节奏。', 1080, 26, 800, 106);
const sections = [
  ['right-a', '版面来自内容', '把用户的文字放在内容的起点。原文充足时直接编排，篇幅不足时围绕已有信息扩写，让段落在同一主题之中展开。', 1035, 278],
  ['right-b', '名词成为图像', '文章提到的物件可以成为照片，场景也可以成为拼贴。图片回应文字里的具体对象，与标题和正文一起组成报纸。', 1340, 270],
  ['right-c', '精读保持一致', '某个字号需要被读清或标注时，全页同字号文字统一清空。再用本地字体重新排入所有对应栏目，保持字形一致。', 1637, 255]
];
for (const [id, title, text, x, w] of sections) {
  block(`${id}-title`, title, x, 174, w, 48, 'heading');
  block(id, text, x, 230, w, 196);
}
const bottom = [
  ['bottom-a', '整页建立印象', '报纸的纹理、色彩与图文密度共同形成第一眼的感受。装饰大字承担主题，栏线组织内容，让整页像一张可以阅读的报纸。', 23, 249],
  ['bottom-b', '镜头靠近原文', '当叙述来到关键句，镜头从全页缓缓靠近局部。文字跟随纸面一起放大，阅读的焦点也随之从整体转向具体内容。', 300, 203],
  ['bottom-c', '标注跟随文字', '划线和圈注从实际文字位置出发。即使段落换行，标注仍沿着对应行展开，强调的对象始终是文章里的那句话。', 535, 209],
  ['bottom-d', '为解释腾出空间', '原文下方的文字先移动，再把解释放进留出的空位。提取重点时保留它原来的位置关系，让阅读路径清楚可见。', 780, 215]
];
for (const [id, title, text, x, w] of bottom) {
  block(`${id}-title`, title, x, 798, w, 50, 'heading');
  block(id, text, x, 853, w, 196);
}
block('lead', '需要精读的文字，整页同字号统一重排。\n字形一致，镜头靠近之后才能清楚阅读。', 1045, 575, 815, 105);
block('lower-left', '文字的样式应当在整张报纸中保持一致。一个栏目需要编辑时，同字号的其他栏目也需要一起处理。重新排版之后，正文仍保有自然的栏宽、行距与纸张质感。', 1045, 705, 390, 192);
block('lower-right', '标注的起点来自真实文字，批注窗口跟随纸面一起运动。段落移动会留下空间，解释在这个空位展开。整页与局部之间，内容始终保持连贯。', 1480, 705, 390, 192);

const base = {
  canvas: { width: 1920, height: 1080 }, duration: 10,
  image: 'assets/images/classic-cleared.png',
  contentOrigin: '依据用户报纸原子化技能需求与补充要求撰写的说明性样例',
  groups: {
    body: { fontSize: 22, fontFamily: 'NewspaperLocal', source: 'local', clearedAcrossWholePage: true },
    heading: { fontSize: 30, fontFamily: 'NewspaperLocal', source: 'local', clearedAcrossWholePage: true }
  },
  rasterTextGroups: [
    { id: 'masthead', description: '左上刊头', estimatedFontSize: 115 },
    { id: 'hero', description: '左侧红色主标题', estimatedFontSize: 140 },
    { id: 'subtitle', description: '左侧主标题下副标题', estimatedFontSize: 55 },
    { id: 'banner', description: '右侧红色横条大字', estimatedFontSize: 65 }
  ],
  imageAudit: { approvedClearedBase: true, description: 'AI编辑清空整页全部小标题及正文，仅保留四组大字和照片。照片内纸张属于图像纹理。' },
  blocks, actions: [],
  camera: { x: 1450, y: 745, scale: 1.55, at: 1.6 }, returnAt: 8.5
};
const write = (name, value) => fs.writeFileSync(path.join(destination, `${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
write('01_整页精读划取', { ...base, actions: [{ type: 'highlight', block: 'lead', target: '整页同字号统一重排', at: 3.1 }] });
write('02_圈注与下划线', { ...base, actions: [
  { type: 'circle', block: 'lead', target: '整页同字号统一重排', at: 3.1 },
  { type: 'underline', block: 'lead', target: '字形一致', at: 4.3 }
] });
write('03_引线批注', { ...base, actions: [
  { type: 'callout', block: 'lead', target: '整页同字号统一重排', at: 3,
    note: '从这一字号开始，\n统一检查整张报纸的所有栏目。',
    noteBox: { x: 1050, y: 706, width: 820, height: 138 },
    shiftBlocks: ['lower-left', 'lower-right'], shiftBy: 145 }
] });
write('04_文字移出留空', { ...base, actions: [
  { type: 'extract', block: 'lead', target: '整页同字号统一重排', at: 3,
    note: '这组文字被提取出来，\n原行保留真实的空位。',
    noteBox: { x: 1050, y: 706, width: 820, height: 162 },
    shiftBlocks: ['lower-left', 'lower-right'], shiftBy: 175 }
] });
write('05_腾位插入解释', { ...base, actions: [
  { type: 'insert', block: 'lead', target: '需要精读的文字', at: 3,
    note: '同字号统一使用本地字体，\n每个栏目一起重新排版。',
    noteBox: { x: 1050, y: 706, width: 820, height: 138 },
    shiftBlocks: ['lower-left', 'lower-right'], shiftBy: 145 }
] });
write('06_复古甜品整图', {
  canvas: { width: 1080, height: 1920 }, duration: 8, image: 'assets/images/dessert.png',
  contentOrigin: '风格泛化样例，成年虚构人物，主题由草莓蛋糕参考图确定',
  groups: {}, rasterTextGroups: [{ id: 'all', description: '整图AI文字与图片' }],
  imageAudit: { approvedClearedBase: false, description: '纯整图，精读或标注正文前须切换全页同字号重排流程' },
  blocks: [], actions: [], camera: { x: 530, y: 790, scale: 1.15, at: 1.5 }, returnAt: 6.7
});
write('07_东京拼贴整图', {
  canvas: { width: 1080, height: 1920 }, duration: 8, image: 'assets/images/tokyo.png',
  contentOrigin: '风格泛化样例，成年虚构人物，主题由东京旅行参考图确定',
  groups: {}, rasterTextGroups: [{ id: 'all', description: '整图AI文字与图片' }],
  imageAudit: { approvedClearedBase: false, description: '纯整图，精读或标注正文前须切换全页同字号重排流程' },
  blocks: [], actions: [], camera: { x: 535, y: 860, scale: 1.12, at: 1.5 }, returnAt: 6.7
});
fs.writeFileSync(path.join(root, '复现代码/HyperFrames/content.js'), `window.NEWSPAPER = ${JSON.stringify({ ...base, actions: [{ type: 'highlight', block: 'lead', target: '整页同字号统一重排', at: 3.1 }] }, null, 2)};\n`);
console.log(destination);
