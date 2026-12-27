'use strict';

const SOURCE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'url', 'publisher', 'publishedAt', 'claim', 'usage'],
  properties: Object.fromEntries(['title', 'url', 'publisher', 'publishedAt', 'claim', 'usage'].map((key) => [key, { type: 'string' }])),
};
const LINKED_TEXT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['text', 'sourceUrls'],
  properties: { text: { type: 'string' }, sourceUrls: { type: 'array', items: { type: 'string' } } },
};
const SELECTION_RESEARCH_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false,
  required: ['summary', 'sources', 'dataTable', 'mindMap', 'sourceNotes', 'answerSections'],
  properties: {
    summary: { type: 'string' },
    sources: { type: 'array', items: SOURCE_SCHEMA },
    dataTable: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['item', 'result', 'asOf', 'sourceUrl'],
        properties: Object.fromEntries(['item', 'result', 'asOf', 'sourceUrl'].map((key) => [key, { type: 'string' }])),
      },
    },
    mindMap: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['title', 'nodes'],
        properties: { title: { type: 'string' }, nodes: { type: 'array', items: LINKED_TEXT_SCHEMA } },
      },
    },
    sourceNotes: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['sourceUrl', 'explanation'],
        properties: { sourceUrl: { type: 'string' }, explanation: { type: 'string' } },
      },
    },
    answerSections: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['direction', 'sentences'],
        properties: { direction: { type: 'string' }, sentences: { type: 'array', items: LINKED_TEXT_SCHEMA } },
      },
    },
  },
});

function normalizeHttpsUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && url.hostname ? url.href : '';
  } catch { return ''; }
}

function validateSelectionResearch(report) {
  const fail = (message) => { throw new Error(message); };
  if (!report || typeof report !== 'object') fail('网页搜索结果为空。');
  const sources = Array.isArray(report.sources) ? report.sources : [];
  if (!sources.length) fail('网页搜索没有提供来源。');
  const sourceByUrl = new Map();
  for (const source of sources) {
    const url = normalizeHttpsUrl(source?.url);
    if (!url || sourceByUrl.has(url) || !String(source.title || '').trim()) fail('来源链接无效、重复或缺少标题。');
    source.url = url;
    sourceByUrl.set(url, source);
  }
  const linkedUrls = (value, label) => {
    if (!String(value?.text || '').trim() || !Array.isArray(value.sourceUrls) || !value.sourceUrls.length) fail(`${label}缺少文字或来源。`);
    value.sourceUrls = [...new Set(value.sourceUrls.map(normalizeHttpsUrl))];
    if (value.sourceUrls.some((url) => !sourceByUrl.has(url))) fail(`${label}引用了未收集的来源。`);
  };
  if (!Array.isArray(report.mindMap) || !report.mindMap.length) fail('缺少知识思维导图。');
  for (const branch of report.mindMap) {
    if (!String(branch?.title || '').trim() || !Array.isArray(branch.nodes) || !branch.nodes.length) fail('思维导图分支缺少主题或节点。');
    for (const node of branch.nodes) linkedUrls(node, '思维导图节点');
  }
  if (!Array.isArray(report.sourceNotes) || report.sourceNotes.length !== sources.length) fail('每个来源都需要单独的简要解释。');
  const noteUrls = new Set();
  for (const note of report.sourceNotes) {
    const url = normalizeHttpsUrl(note?.sourceUrl);
    if (!sourceByUrl.has(url) || noteUrls.has(url) || !String(note.explanation || '').trim()) fail('来源解释缺失、重复或指向未知链接。');
    note.sourceUrl = url;
    noteUrls.add(url);
  }
  if (!Array.isArray(report.answerSections) || !report.answerSections.length) fail('缺少按查找方向组织的回答。');
  for (const section of report.answerSections) {
    if (!String(section?.direction || '').trim() || !Array.isArray(section.sentences) || !section.sentences.length) fail('回答方向缺少标题或具体内容。');
    for (const sentence of section.sentences) linkedUrls(sentence, '回答句子');
  }
  for (const row of report.dataTable || []) {
    const url = normalizeHttpsUrl(row?.sourceUrl);
    if (!sourceByUrl.has(url)) fail('数据表引用了未收集的来源。');
    row.sourceUrl = url;
  }
  return report;
}

function renderSelectionResearchMarkdown(report) {
  const link = (text, url) => `[${String(text).replace(/[\[\]]/g, '')}](${url})`;
  const linked = (entry) => entry.sourceUrls.length === 1
    ? link(entry.text, entry.sourceUrls[0])
    : `<details><summary>${entry.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</summary>${entry.sourceUrls.map((url, index) => `<p>${link(`来源 ${index + 1}`, url)}</p>`).join('')}</details>`;
  return [
    '# 网页搜索结果', '', '## 具体结果', '',
    ...report.answerSections.map((section) => `- ${linked(section.sentences[0])}`),
    '', '## 知识思维导图', '',
    ...report.mindMap.flatMap((branch) => [`- ${linked({ text: branch.title, sourceUrls: [...new Set(branch.nodes.flatMap((node) => node.sourceUrls))] })}`, ...branch.nodes.map((node) => `  - ${linked(node)}`)]),
    '', '## 按查找方向的详细回答', '',
    ...report.answerSections.flatMap((section) => [`### ${section.direction}`, '', ...section.sentences.map((sentence) => linked(sentence)), '']),
    '## 逐条来源解释', '',
    ...report.sourceNotes.map((note, index) => `${index + 1}. ${link(report.sources.find((source) => source.url === note.sourceUrl).title, note.sourceUrl)}：${note.explanation}`),
    '', '## 数据表', '', '| 项目 | 具体结果 | 数据时点 | 来源 |', '| --- | --- | --- | --- |',
    ...(report.dataTable || []).map((row) => `| ${String(row.item).replace(/\|/g, '\\|')} | ${String(row.result).replace(/\|/g, '\\|')} | ${String(row.asOf).replace(/\|/g, '\\|')} | ${link('网页链接', row.sourceUrl)} |`),
    '', '## 可核验来源', '',
    ...report.sources.map((source, index) => `${index + 1}. ${link(source.title, source.url)} · ${source.publisher || '发布者未标注'} · ${source.publishedAt || '日期未标注'}\n   - 支持内容：${source.claim}`),
    '',
  ].join('\n');
}

module.exports = { SELECTION_RESEARCH_SCHEMA, validateSelectionResearch, renderSelectionResearchMarkdown };
