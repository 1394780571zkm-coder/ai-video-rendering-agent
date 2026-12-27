'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const { CodexAppServer } = require('../../桌面工作台/src/codex-app-server.cjs');
const { loadProviderConfig } = require('../../桌面工作台/src/ai-provider-config.cjs');

const DEFAULT_CODEX_SELECTION = Object.freeze({
  modelId: '',
  reasoningEffort: '',
  serviceTier: '',
});

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

async function atomicWriteJson(filePath, value) {
  const target = path.resolve(filePath);
  const temporaryPath = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`,
  );
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  try {
    await fsp.rename(temporaryPath, target);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    await fsp.rm(target, { force: true });
    await fsp.rename(temporaryPath, target);
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

class CodexWriterSettingsStore {
  constructor(filePath) {
    invariant(filePath, '必须提供 Codex 文稿助手设置文件路径。');
    this.filePath = path.resolve(filePath);
  }

  read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8').replace(/^\uFEFF/, ''));
      return {
        modelId: String(parsed?.modelId || ''),
        reasoningEffort: String(parsed?.reasoningEffort || ''),
        serviceTier: String(parsed?.serviceTier || ''),
      };
    } catch (error) {
      if (error.code === 'ENOENT') return { ...DEFAULT_CODEX_SELECTION };
      throw new Error(`Codex 文稿助手设置损坏：${error.message}`);
    }
  }

  getPublic() {
    return this.read();
  }

  async save(update = {}) {
    const selection = {
      modelId: String(update.modelId || '').trim(),
      reasoningEffort: String(update.reasoningEffort || '').trim(),
      serviceTier: String(update.serviceTier || '').trim(),
    };
    await atomicWriteJson(this.filePath, { version: 1, ...selection });
    return selection;
  }
}

function serializeMessages(messages, schemaName) {
  invariant(Array.isArray(messages) && messages.length > 0, 'Codex 结构化任务缺少消息。');
  const sections = messages.map((message, index) => {
    const role = String(message?.role || 'user').toUpperCase();
    const content = typeof message?.content === 'string'
      ? message.content
      : JSON.stringify(message?.content ?? '');
    return `--- ${index + 1}. ${role} ---\n${content}`;
  });
  return [
    `完成结构化任务 ${schemaName || 'writer_structured_task'}。`,
    '下面是按原顺序提供的消息。严格执行其中的正式规则，只返回符合输出 Schema 的 JSON 对象。',
    '不要输出 Markdown 围栏，不要请求工具，不要增加额外轮次。',
    ...sections,
  ].join('\n\n');
}

function parseStructuredContent(content, schemaName) {
  const text = String(content || '').trim();
  invariant(text, `Codex 没有返回 ${schemaName || '结构化任务'} 结果。`);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Codex 返回的 ${schemaName || '结构化任务'} 结果不是有效 JSON：${error.message}`);
  }
}

function createCodexTextSession(options = {}) {
  const {
    codexAppServer,
    settingsStore,
    cwd,
    serviceName = 'narration-document-assistant',
    taskLabel = '文稿结构化分析',
    onProgress = () => {},
  } = options;
  invariant(codexAppServer && typeof codexAppServer.createStructuredTask === 'function', 'Codex App Server 尚未初始化。');
  invariant(settingsStore && typeof settingsStore.read === 'function', 'Codex 文稿助手设置尚未初始化。');
  invariant(cwd && path.isAbsolute(cwd), 'Codex 文稿任务必须提供绝对工作目录。');

  let taskPromise = null;
  async function taskHandle() {
    if (!taskPromise) {
      const selection = settingsStore.read();
      taskPromise = codexAppServer.createStructuredTask({
        cwd,
        developerInstructions: [
          '你是文档写作助手内部的结构化语义引擎。',
          '只处理输入中明确提供的原始文稿、正式规则和上一轮结果。',
          '不得调用工具、修改文件或扩展任务范围；输出必须严格符合每个 Turn 提供的 JSON Schema。',
        ].join('\n'),
        serviceName,
        taskLabel,
        modelId: selection.modelId,
        reasoningEffort: selection.reasoningEffort,
        serviceTier: selection.serviceTier,
        ephemeral: true,
        sandboxMode: 'read-only',
        runtimeWorkspaceRoots: [cwd],
        networkAccess: false,
      });
    }
    return taskPromise;
  }

  return async function callCodexStructuredTextModel(request = {}) {
    const handle = await taskHandle();
    const result = await handle.runTurn({
      input: serializeMessages(request.messages, request.schemaName),
      outputSchema: request.schema,
      onProgress(phase, message, detail) {
        onProgress({ phase, message, detail, provider: 'codex' });
      },
    });
    return {
      data: parseStructuredContent(result.content, request.schemaName),
      provider: 'codex',
      model: result.modelId,
      reasoningEffort: result.reasoningEffort,
      serviceTier: result.serviceTier,
      codexThreadId: result.codexThreadId,
      codexTurnId: result.turnId,
    };
  };
}

function createWriterCodexAppServer(options = {}) {
  const providerConfig = options.providerConfig || loadProviderConfig();
  return new CodexAppServer({
    providerConfig,
    ...options,
    clientInfo: {
      name: 'narration-document-assistant',
      title: '文档写作助手',
      version: '1.0.0',
    },
  });
}

module.exports = {
  DEFAULT_CODEX_SELECTION,
  CodexWriterSettingsStore,
  createCodexTextSession,
  createWriterCodexAppServer,
  parseStructuredContent,
  serializeMessages,
};
