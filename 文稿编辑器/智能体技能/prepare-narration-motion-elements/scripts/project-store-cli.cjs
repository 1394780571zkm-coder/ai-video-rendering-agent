'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');

const store = require('../../../src/project-store.cjs');
const service = require('../../../src/writer-service.cjs');

const appRoot = path.resolve(process.env.WRITER_APP_ROOT || path.join(__dirname, '..', '..', '..'));

function compactProject(project) {
  return {
    id: project.id,
    name: project.name,
    path: project.path,
    sourcePath: project.sourcePath,
    sourceRelativePath: project.sourceRelativePath,
    sourceModifiedAt: project.sourceModifiedAt,
    status: project.status,
    counts: project.counts,
    elementsDirectory: project.elementsDirectory,
    elements: (project.elements || []).map((element) => ({
      id: element.id,
      order: element.order,
      primaryText: element.primaryText,
      primaryStart: element.primaryStart,
      primaryEnd: element.primaryEnd,
      linkedSpans: element.linkedSpans,
      hoverSummary: element.hoverSummary,
      analysis: element.analysis,
      plan: element.plan,
      outputType: element.outputType,
      generationPrompt: element.generationPrompt,
      status: element.status,
      color: element.color,
      analysisPath: element.analysisPath,
      elementPath: element.elementPath,
      materialPath: element.materialPath,
      outputFiles: element.outputFiles,
    })),
  };
}

function usage() {
  return [
    '用法：',
    '  node project-store-cli.cjs list',
    '  node project-store-cli.cjs status <项目名>',
    '  node project-store-cli.cjs create <项目名> <口播文稿.md>',
    '  node project-store-cli.cjs validate-discovery <项目名> <第一轮.json>',
    '  node project-store-cli.cjs import-analysis <项目名> <第一轮.json> <第二轮.json>',
    '  node project-store-cli.cjs record-material <项目名> <元素ID、顺序或完整主文字> <素材路径>',
  ].join('\n');
}

async function readJson(filePath) {
  return JSON.parse(await fsp.readFile(path.resolve(filePath), 'utf8'));
}

function toStorePayload(sourceText, finalAnalysis) {
  return {
    schema_version: service.ANALYSIS_SCHEMA_VERSION,
    source_text: sourceText,
    elements: finalAnalysis.elements.map((element) => ({
      primaryText: element.primary_text,
      primaryStart: element.primary_start,
      primaryEnd: element.primary_end,
      linkedSpans: element.linked_spans,
      hoverSummary: element.hover_summary,
      analysis: element.analysis,
      plan: element.plan,
      outputType: element.output_type,
      generationPrompt: element.generation_prompt,
    })),
  };
}

async function main() {
  const [, , command, ...args] = process.argv;
  if (command === 'list') {
    const projects = await store.discoverProjects(appRoot);
    process.stdout.write(`${JSON.stringify({ appRoot, projects: projects.map(({ sourceText, text, ...project }) => project) }, null, 2)}\n`);
    return;
  }
  if (command === 'status') {
    if (args.length !== 1) throw new Error(usage());
    process.stdout.write(`${JSON.stringify(compactProject(await store.refreshProjectState(appRoot, args[0])), null, 2)}\n`);
    return;
  }
  if (command === 'create') {
    if (args.length !== 2) throw new Error(usage());
    const sourcePath = path.resolve(args[1]);
    if (path.extname(sourcePath).toLocaleLowerCase('en-US') !== '.md') throw new Error('导入文件必须是 .md 文稿。');
    const sourceText = await fsp.readFile(sourcePath, 'utf8');
    const project = await store.createNarrationProject(appRoot, args[0], { sourceText, sourceFileName: path.basename(sourcePath) });
    process.stdout.write(`${JSON.stringify(compactProject(project), null, 2)}\n`);
    return;
  }
  if (command === 'validate-discovery') {
    if (args.length !== 2) throw new Error(usage());
    const project = await store.loadProject(appRoot, args[0]);
    const validated = service.validateDiscovery(await readJson(args[1]), project.sourceText, { type: 'all' });
    process.stdout.write(`${JSON.stringify({ valid: true, project: project.id, candidateCount: validated.elements.length, discovery: validated }, null, 2)}\n`);
    return;
  }
  if (command === 'import-analysis') {
    if (args.length !== 3) throw new Error(usage());
    const project = await store.loadProject(appRoot, args[0]);
    const discovery = service.validateDiscovery(await readJson(args[1]), project.sourceText, { type: 'all' });
    const finalAnalysis = service.validateFinalAnalysis(await readJson(args[2]), project.sourceText, discovery);
    const updated = await store.writeMotionElements(appRoot, project.id, toStorePayload(project.sourceText, finalAnalysis), { mode: 'replace_all' });
    process.stdout.write(`${JSON.stringify({ valid: true, semanticStages: 2, ...compactProject(updated) }, null, 2)}\n`);
    return;
  }
  if (command === 'record-material') {
    if (args.length !== 3) throw new Error(usage());
    const project = await store.recordElementMaterial(appRoot, args[0], args[1], path.resolve(args[2]));
    process.stdout.write(`${JSON.stringify(compactProject(project), null, 2)}\n`);
    return;
  }
  throw new Error(usage());
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
