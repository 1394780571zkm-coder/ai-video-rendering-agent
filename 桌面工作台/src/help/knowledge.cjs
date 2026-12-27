'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const topics = require('./guides.cjs');
const authorManual = require('./author-manual.cjs');
const {loadControlGroups} = require('./control-groups.cjs');

const modes = {
  writer: '作 · 文稿创作',
  read: '念 · 提词器',
  studio: '台 · 剪辑工作台',
  cover: '封 · 封面创作',
  atomic: '单 · 单篇技能',
  creation: '创 · 创造技能'
};
const root = path.resolve(__dirname, '..');
const pages = {
  writer: '../../文稿编辑器/src',
  read: '../../自媒体口播神器/teleprompter/提词器/static',
  cover: '../cover-workspace/src/public'
};

// Cross-window operations explicitly link their data-producing and data-reading panels.
const workflowGroupLinks = {
  '划选文字记录想法与素材': ['writer.selection', 'studio.materials', 'studio.timeline', 'writer.shared'],
  '划选文字联网查找资料': ['writer.selection', 'writer.unit'],
  '划选文字指定使用我的视频': ['writer.selection', 'writer.shared'],
  '在时间线拖入本地素材与查看单元素材': ['studio.timeline', 'studio.materials', 'writer.selection'],
  '添加项目通用素材': ['writer.shared', 'writer.selection'],
  '调整程序动画元素、最终渲染与定稿清理': ['studio.scene', 'studio.unit'],
  '给单元挑选原子化技能并制作动画': ['studio.unit', 'studio.materials', 'studio.scene'],
  '连接智能助手账号（Codex 与 MiniMax 选择建议）': ['global.settings', 'creation.settings'],
  '接入会员反代池（豆包、Kimi、GLM、MiniMax 会员额度代理）': ['global.settings', 'creation.settings']
};

// Only read shipping UI files, never project data, form values, filenames or chat messages.
async function sources(dir) {
  const html = await fs.readFile(path.join(dir, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["'](?:\.?\/|\/teleprompter\/static\/)?([\w.-]+\.js)(?:\?[^"']*)?["']/g)];
  const files = await Promise.all(scripts.map(async ([, name]) => [
    name,
    await fs.readFile(path.join(dir, name), 'utf8').catch(() => '')
  ]));
  return { html, files };
}

function indexControls(source) {
  source = source.replace(/<!--[\s\S]*?-->/g, '');
  const controls = new Map();
  const add = (key, selector, label, tag, parent, declaredHelp) => {
    if (controls.has(key)) return;
    const clean = label.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    controls.set(key, {
      selector,
      tag,
      parent,
      declaredHelp,
      label: /[\u3400-\u9fffA-Za-z]/.test(clean) && !/[$<>{}\\]|\.{3}/.test(clean) && clean.length <= 40 ? clean : ''
    });
  };
  for (const [, tag, attrs, body] of source.matchAll(/<(button|select|input|textarea|div|section|label)\b([^<>]*)>(?:<(?:span|i)\b[^>]*>[^<]*<\/(?:span|i)>)?([^<]*)/gi)) {
    const id = attrs.match(/\sid=["']([a-zA-Z][\w-]*)["']/)?.[1];
    const interactive = /^(button|select|input|textarea)$/.test(tag) || /role="button"/.test(attrs);
    const declaredHelp = attrs.match(/\sdata-help="([^"]+)"/)?.[1];
    const label = declaredHelp || (interactive ?
      (attrs.match(/\s(?:title|aria-label)="([^"]+)"/)?.[1] || body.trim() || '') : '');
    const parent = attrs.match(/\sdata-help-parent="([\w=-]+)"/)?.[1];
    if (id) add(id, '#' + id, label, tag, parent, declaredHelp);
    if (interactive && !id && !/\sdata-[\w-]+(?:=|\s|$)/.test(attrs)) {
      const classes = attrs.match(/\sclass="([\w -]+)"/)?.[1]?.split(/\s+/) || [];
      const specific = classes.at(-1);
      if (specific) add('class=' + specific, tag + '.' + specific, label, tag, parent, declaredHelp);
    }
    if (interactive) {
      for (const [, name] of attrs.matchAll(/\sdata-([\w-]+)=["']\$\{/g)) {
        add(name, '[data-' + name + ']', label, tag, parent);
      }
    }
    for (const [, name, value] of attrs.matchAll(/\sdata-([\w-]+)(?:="([\w.-]+)")?(?=\s|\/|$)/g)) {
      if (name === 'help' || name === 'help-parent') continue;
      const suffix = value ? '=' + value : '';
      add(name + suffix, '[data-' + name + (value ? '="' + value + '"' : '') + ']', id ? '' : label, tag, parent, declaredHelp);
    }
  }
  for (const [, id, label] of source.matchAll(/\baction\('([\w-]+)',\s*'([^']*)'/g)) {
    add('action=' + id, '[data-action="' + id + '"]', label, 'button');
  }
  return controls;
}

// Menus shared by several controls can supply their opener once.
const openers = {
  writer: [[/^outline/, 'openOutlineButton'], [/^(refreshCodex|loginCodex|saveSettings)Button$/, 'settingsButton']],
  studio: [
    [/^assetsTab$/, 'left-tab=preview'],
    [/guidance/i, 'left-tab=canvas'],
    [/^inspector-action=/, 'right-tab=params'],
    [/^res-/, 'left-tab=resources'],
    [/^choose-path$/, 'stExportBtn']
  ],
  read: [[/^teleprompterReset$/, 'constantModeButton'], [/^refreshMicrophones$/, 'voiceModeButton']],
  cover: [
    [/^canvas/, 'openCreativeCanvasBtn'],
    [/^real-category=/, 'mode=real'],
    [/^category=/, 'mode=nonReal'],
    [/^connectCodexBtn$/, 'openSettingsBtn']
  ]
};

function entrySteps(mode, controls, key, seen = new Set()) {
  if (seen.has(key) || !controls.has(key)) return [];
  seen.add(key);
  const {parent, selector, tag, label} = controls.get(key);
  const opener = parent || openers[mode]?.find(([pattern]) => pattern.test(key))?.[1];
  const steps = opener ? entrySteps(mode, controls, opener, seen) : [];
  const verb = tag === 'select' ? '选择' : tag === 'input' || tag === 'textarea' ? '设置' : '点击';
  steps.push({selector, key, text: verb + '「' + (label || '对应入口') + '」。'});
  return steps;
}

async function loadKnowledge(readPage = sources) {
  const definitions = loadControlGroups();
  const {html, files} = await readPage(root);
  const all = {};
  const chunk = (start, end) => html.split('id="' + start + '"')[1]?.split('id="' + end + '"')[0] || '';
  const shared = (html.match(/<button id="settingsBtn"[^>]*>/)?.[0] || '') + chunk('settingsModalLayer', 'guidanceCanvasModalLayer');
  const renderer = files.find(([name]) => name === 'renderer.js')?.[1] || '';
  const atomicTemplates = renderer.split('\n').filter(line => /data-(?:atomic-|remove-atomic-|delete-atomic-|open-atomic-|reveal-atomic-)/.test(line)).join('\n');
  all.atomic = indexControls(chunk('atomicWorkspaceHeader', 'closeUploadBtn') + shared + atomicTemplates);
  all.creation = indexControls((files.find(([name]) => name === 'creation.js')?.[1] || '') + shared);
  const borrowed = chunk('previewTitle', 'projectWorkspaceTimeline') + chunk('guidanceCanvasModalLayer', 'unitMaterialDialog') + html.slice(html.indexOf('id="unitMaterialDialog"'));
  all.studio = indexControls(html.split('id="projectWorkspaceHeader"')[0] + borrowed + chunk('studioWorkspace', 'atomicWorkspaceHeader') + files.filter(([name]) => name !== 'creation.js').map(([, js]) => js).join('\n'));
  await Promise.all(Object.entries(pages).map(async ([mode, rel]) => {
    const page = await readPage(path.resolve(root, rel)).catch(() => null);
    all[mode] = indexControls(page ? [page.html, ...page.files.map(([, js]) => js)].join('\n') : '');
  }));
  const available = Object.keys(modes).filter(mode => html.includes('id="' + mode + 'WorkspaceBtn"'));
  const entries = [];
  const missing = [];
  for (const topic of topics) {
    const steps = topic.steps.map(({key, text}) => ({
      key,
      text,
      selector: key.split('|').map(k => all[topic.mode].get(k)?.selector).filter(Boolean).join(',')
    }));
    const absent = steps.filter(s => !s.selector);
    if (absent.length || !available.includes(topic.mode)) {
      missing.push([topic.title, absent.map(s => s.key)]);
      continue;
    }
    const groups = definitions.filter(group => group.mode === topic.mode &&
      topic.steps.some(step => step.key.split('|').some(key => group.controls.some(control => control.key === key)))).map(group => group.id);
    entries.push({
      ...topic,
      kind: 'workflow',
      groups: [...new Set([...(workflowGroupLinks[topic.title] || []), ...groups])],
      steps
    });
  }
  const curated = entries.length;
  const groups = [];
  const covered = new Map();
  const unlocated = [];
  const expanded = [...definitions, ...definitions.filter(g => g.id === 'global.settings').map(g => ({...g, mode: 'creation', id: 'creation.global-settings'}))];
  for (const group of expanded) {
    if (!available.includes(group.mode)) continue;
    const records = [];
    for (const control of group.controls) {
      const found = all[group.mode].get(control.key);
      if (!found) { unlocated.push({group: group.id, ...control}); continue; }
      const repeated = expanded.filter(g => g.mode === group.mode && g.controls.some(c => c.key === control.key)).length > 1;
      const targetIsFamily = found.selector.startsWith('[data-') && !found.selector.includes('=');
      const guideable = control.guideable !== false && !repeated && !targetIsFamily && !['reset', 'undo', 'redo', 'save', 'render', 'start', 'history', 'toggle', 'retry', 'open-path', 'open-url'].includes(control.key);
      records.push({...control, selector: found.selector, guideable});
      if (!covered.has(group.mode)) covered.set(group.mode, new Set());
      covered.get(group.mode).add(control.key);
      entries.push({
        mode: group.mode,
        kind: 'control',
        groups: [group.id],
        title: control.label,
        aliases: [],
        scope: group.scope,
        note: '「' + group.title + '」 · 作用范围：' + group.scope + '。' + control.purpose,
        steps: guideable ? [{key: control.key, selector: found.selector, text: control.purpose}] : []
      });
    }
    groups.push({...group, controls: records});
  }
  for (const mode of available) {
    const route = mode + '.unreviewed';
    const controls = [...all[mode]].filter(([key, value]) => !covered.get(mode)?.has(key) &&
      !(mode === 'studio' && /atomic-|^remove-atomic|^delete-atomic/.test(key)) &&
      !/^(unit-id|skill-id|owner-unit|refinement-key|color|project-id|task-instance-id|candidate-video-path|slot-accept|review-(url|name|size|modified)|clip-id|edge|action)$/.test(key) &&
      (['button', 'input', 'select', 'textarea'].includes(value.tag) || value.label))
      .map(([key, value]) => ({key, label: value.label || key, selector: value.selector, tag: value.tag, review: value.declaredHelp ? '界面开发者已标注名称' : '待核对实际用途'}));
    for (const record of controls) {
      const info = all[mode].get(record.key);
      if (!info.declaredHelp) continue;
      const steps = entrySteps(mode, all[mode], record.key);
      steps[steps.length - 1].text = '找到「' + record.label + '」。';
      entries.push({
        mode,
        kind: 'control',
        groups: [route],
        title: record.label,
        aliases: [],
        note: '界面已标注此控件为「' + record.label + '」。可定位该入口；完整功能说明待补充。',
        steps
      });
    }
    groups.push({mode, id: route, title: '新增与待核对的界面控件', scope: '当前工作区', controls});
  }
  return { entries, curated, missing, available, groups, unlocated, manual: authorManual };
}

const norm = s => String(s || '').toLowerCase().replace(/怎么用|如何使用|怎样使用|有什么作用|有什么用|什么作用|什么意思|怎么|怎样|如何|我想|请问|可以|帮我|这个|一个|按钮|控件|[的了呀啊吗呢]|[^\p{L}\p{N}]/gu, '');

function isConceptualQuestion(question) {
  const text = String(question || '').trim();
  if (!text) return false;
  // Asking specifically about a named UI button/control should resolve to that control's definition first.
  if (/按钮|控件|选项/.test(text) && !/为什么|区别|对比|推荐/.test(text)) return false;
  // Explicit action requests still want UI step guidance unless purely asking why/compare/philosophy.
  const pureWhyOrConcept = /为什么|为啥|初衷|设计理念|想实现什么|什么概念|是什么(?:意思|东西|功能)?|区别|对比|相比|还是.*好|推荐哪个|推荐用哪个|费钱|太贵|多少钱|划算|性价比|月更|几篇|质量优先|内容为王|你是谁|你是干嘛|你能做什么|能自己录|能录像吗|完整流程|正确顺序|最佳顺序|先做什么|顺序是什么/.test(text);
  const explicitAction = /带我|点哪个|在哪点|怎么操作|怎么点|去哪找|打开哪个|帮我找|一步步/.test(text);
  return pureWhyOrConcept && !explicitAction;
}

function searchManual(question, mode) {
  const raw = String(question || '').toLowerCase();
  const q = norm(question);
  if (!raw.trim()) return [];
  const scored = authorManual.map(mod => {
    let score = 0;
    const titleNorm = norm(mod.title);
    if (titleNorm && q && (titleNorm === q || q.includes(titleNorm))) score += 120;
    for (const kw of mod.keywords || []) {
      const k = kw.toLowerCase();
      const kn = norm(kw);
      if (k && raw.includes(k)) score += 18 + k.length * 2;
      else if (kn && kn.length >= 2 && q.includes(kn)) score += 14 + kn.length;
    }
    if (score > 0 && mod.mode === mode) score += 2;
    return { mod, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  return scored.map(x => x.mod);
}

function lookup(entries, question, mode) {
  const q = norm(question);
  if (!q) return [];
  const ranked = entries.map(entry => {
    let score = 0;
    for (const word of [entry.title, ...(entry.aliases || [])]) {
      const w = norm(word);
      if (!w) continue;
      const askingControl = /按钮|选项|控件|什么作用|什么意思|有什么用|功能是/.test(question);
      const exact = w === q;
      const namedButton = entry.kind === 'control' && w.length >= 3 && q.includes(w) && askingControl;
      if (!exact && /^(素材|资料|文件|操作|单元|保存|恢复|删除|关闭|取消|设置|模型|资源|生成|播放)$/.test(w)) continue;
      const exactScore = entry.kind === 'workflow' && !askingControl
        ? (word === entry.title ? 120 : 115)
        : (word === entry.title ? 110 : 100);
      score = Math.max(
        score,
        exact ? exactScore :
          entry.kind === 'workflow' && w.length >= 2 && q.includes(w) ? 20 + w.length :
          namedButton ? 15 + w.length : 0
      );
    }
    if (entry.kind === 'workflow' && /素材|资料|附件/.test(q) && /单元|本地|储存|存储|保存|存放/.test(q)) {
      if (entry.title === '划选文字记录想法与素材' && !/删除|移除|清空|查看|在哪|拖到|拖入时间线|拖入单元/.test(q)) score = Math.max(score, 90);
    }
    if (entry.title === '在时间线拖入本地素材与查看单元素材' && /素材|图片|视频|音频/.test(q) && /拖[到入].*时间线|拖[到入].*单元/.test(q)) {
      score = Math.max(score, 95);
    }
    return {entry, score: score && score + (entry.kind === 'workflow' ? 2 : 0) + (entry.mode === mode ? 0.3 : 0)};
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  return ranked.map(x => x.entry);
}

function localAnswer(entries, question, mode) {
  const manualHits = searchManual(question, mode);
  const conceptual = isConceptualQuestion(question);
  const ranked = lookup(entries, question, mode);
  const q = norm(question);
  if (conceptual && manualHits.length) {
    return { ranked, entry: null, manual: manualHits[0], needGuide: false };
  }
  if (!ranked.length) {
    if (manualHits.length) return { ranked: [], entry: null, manual: manualHits[0], needGuide: false };
    return { ranked, entry: null, manual: null, needGuide: false };
  }
  if (/删除|移除|清空|重置|恢复/.test(q) && !ranked.some(e => /删除|移除|清空|重置|恢复/.test(e.title))) {
    return { ranked: [], entry: null, manual: null, needGuide: false };
  }
  if (!/按钮|选项|控件|什么作用|什么意思|有什么用/.test(question)) {
    const workflows = ranked.filter(e => e.kind === 'workflow' && [e.title, ...(e.aliases || [])].some(word => norm(word) === q));
    if (workflows.length === 1) return { ranked, entry: workflows[0], manual: manualHits[0] || null, needGuide: workflows[0].steps.length > 0 };
  }
  const exact = ranked.filter(entry => norm(entry.title) === q);
  const unique = exact.length === 1 ? exact[0] : exact.filter(entry => entry.mode === mode);
  const exactEntry = Array.isArray(unique) ? (unique.length === 1 ? unique[0] : null) : unique;
  if (exactEntry) {
    const isButtonQuery = exactEntry.kind === 'control' && /什么意思|有什么用|什么作用|功能是/.test(question);
    return { ranked, entry: exactEntry, manual: manualHits[0] || null, needGuide: !isButtonQuery && exactEntry.steps.length > 0 };
  }
  if (exact.length > 1) return { ranked, entry: null, manual: manualHits[0] || null, needGuide: false };
  const first = ranked[0];
  if (first.kind === 'control' && !/按钮|选项|控件|什么作用|什么意思|有什么用|功能是/.test(question)) {
    return { ranked, entry: null, manual: manualHits[0] || null, needGuide: false };
  }
  if (/区别|区别在|分别|和.*(?:还是|以及)|系统|完整流程/.test(question)) {
    return { ranked, entry: null, manual: manualHits[0] || null, needGuide: false };
  }
  const isButtonExplain = first.kind === 'control' && /什么意思|有什么用|什么作用|功能是/.test(question);
  return { ranked, entry: first, manual: manualHits[0] || null, needGuide: !isButtonExplain && first.steps.length > 0 };
}

function retrieve(book, question, mode, previous) {
  const hits = lookup(book.entries, question, mode);
  const prior = previous?.topics?.flatMap(title => book.entries.filter(entry => entry.title === title)) || [];
  const manualHits = searchManual(question, mode);
  const manualLinkedEntries = manualHits.slice(0, 3).flatMap(m => (m.guideTitles || []).flatMap(t => book.entries.filter(e => e.title === t)));
  const ids = new Set([...hits.slice(0, 6), ...prior.slice(0, 3), ...manualLinkedEntries.slice(0, 4)].flatMap(entry => entry.groups || []));
  const q = norm(question);
  const grouped = (book.groups || []).filter(g => !g.id.endsWith('.unreviewed')).map(group => {
    const words = group.title.split(/[、与和及，·]/).map(norm).filter(word => word.length >= 2);
    const score = words.reduce((total, word) => total + (q.includes(word) ? word.length : 0), 0);
    return {group, score: score ? score + (group.mode === mode ? 0.2 : 0) : 0};
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score);
  for (const row of grouped.slice(0, 3)) ids.add(row.group.id);
  const relevant = [...ids].slice(0, 4);
  const selected = new Set([...hits.slice(0, 6), ...prior.slice(0, 3), ...manualLinkedEntries.slice(0, 4)]);
  for (const id of relevant) {
    const rows = book.entries.filter(e => e.groups?.includes(id)).map(entry => {
      const label = norm(entry.title);
      const score = (q.includes(label) ? 100 : 0) + (entry.kind === 'workflow' ? 8 : 0);
      return {entry, score};
    }).sort((a, b) => b.score - a.score);
    for (const {entry} of rows.slice(0, 12)) selected.add(entry);
  }
  const modules = manualHits.length ? manualHits.slice(0, 4) : authorManual.filter(m => m.mode === mode || m.id === 'workflow.golden-path').slice(0, 3);
  return {
    entries: [...selected].slice(0, 40),
    groups: (book.groups || []).filter(g => relevant.includes(g.id)),
    modules
  };
}

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'needGuide', 'ids'],
  properties: {
    answer: { type: 'string' },
    needGuide: { type: 'boolean' },
    ids: { type: 'array', items: { type: 'integer' } }
  }
};

async function askModel(server, book, question, mode, previous, signal) {
  const task = await server.createStructuredTask({
    cwd: __dirname,
    serviceName: 'workbench-help',
    taskLabel: '黑猫先生软件问答',
    sandboxMode: 'read-only',
    ephemeral: true,
    networkAccess: false,
    developerInstructions:
      '你是「黑猫先生」，这款 AI 视频渲染工作台的专属软件助手，承载了作者在教学视频中对所有功能页面的完整理解、设计初衷与实操建议。' +
      'authorModules 是作者教学视频模块化提炼出的真实理念与教程；catalog 是已核对的操作指南与界面按钮清单；groups 说明窗口与数据作用范围。' +
      '回答要求：1) 用自然清晰的中文完整回答用户问题，并主动告诉用户作者设计这个功能页面想实现什么效果、有哪些避坑提醒（例如：为什么建议先写完→念完→剪完口播并自动回写文稿后再划选存素材；为什么按回车分单元；为什么优先选预制原子化技能；为什么确认单元动画会清理中间废料；为什么推荐 $20/月 Codex 原生账号而非昂贵的 MiniMax API）。' +
      '2) 谨慎判断 needGuide（是否需要自动跳转到对应窗口并亮标按钮弹出右上方分步提示）：只有当用户需要动手操作界面（如“怎么做/在哪点/帮我实现某效果”）且 catalog 中有对应可执行步骤时才设 needGuide=true 并填入对应 ids；如果用户只是在问概念、原理、作者意图、方案对比、费用建议或单按钮含义且无需立刻跳窗操作，务必设 needGuide=false（避免乱弹窗打扰用户）。' +
      '3) 严格区分保存、删除、恢复、导入、预览以及整个项目/单元/选区/时间线/资源库的作用范围；绝不编造不存在的按钮或步骤，不索要密钥，禁止调用工具或访问文件。信息不足时说明缺少什么并返回 needGuide=false、ids=[]。'
  });
  signal.throwIfAborted();
  const context = retrieve(book, question, mode, previous);
  const allowed = new Set(context.entries.map(entry => book.entries.indexOf(entry)));
  const catalog = context.entries.map(entry => [
    book.entries.indexOf(entry),
    entry.mode,
    entry.title,
    entry.note,
    entry.steps.map(s => s.text)
  ]);
  const authorModules = context.modules.map(({id, mode: m, title, designIntent, summary, cautions}) => ({
    id, mode: m, title, designIntent, summary, cautions
  }));
  const workspaces = Object.fromEntries(book.available.map(id => [id, modes[id]]));
  const result = await task.runTurn({
    input: JSON.stringify({
      workspaces,
      mode,
      previous,
      question,
      authorModules,
      catalog,
      groups: context.groups.map(({id, title, scope}) => ({id, title, scope})),
      currentControls: book.visible?.filter(row => allowed.has(row.id))
    }),
    outputSchema: schema,
    timeoutMs: 25000,
    signal
  });
  const parsed = JSON.parse(result.content);
  const {answer, ids} = parsed;
  if (typeof answer !== 'string' || !answer.trim() || !Array.isArray(ids) || ids.some(id => !Number.isInteger(id) || !allowed.has(id))) {
    throw Error('无效回答');
  }
  const matchedEntries = [...new Set(ids)].slice(0, 5).map(id => book.entries[id]);
  const hasSteps = matchedEntries.some(e => e.steps?.length);
  const needGuide = typeof parsed.needGuide === 'boolean' ? (parsed.needGuide && hasSteps) : hasSteps;
  const designIntent = context.modules[0]?.designIntent || matchedEntries[0]?.designIntent || '';
  return {
    note: answer.trim().slice(0, 1400),
    designIntent,
    needGuide,
    entries: matchedEntries
  };
}

module.exports = {
  loadKnowledge,
  lookup,
  localAnswer,
  retrieve,
  askModel,
  searchManual,
  isConceptualQuestion,
  modes,
  indexControls,
  authorManual
};
