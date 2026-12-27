'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const LIBRARY_DIR_NAME = '参考文稿库';
const ARTICLES_DIR_NAME = 'articles';
const INDEX_FILE_NAME = 'index.json';
const DEFAULT_BUILTIN_SEED_DIR = path.resolve(__dirname, '..', '内置参考文稿');

const BUILTIN_SEEDS = Object.freeze([
  {
    seedKey: 'builtin-xiaolin-1',
    fileName: '小lin.md',
    title: 'SpaceX史上最大IPO与资本控制权游戏（小lin）',
    author: '小Lin说',
    tags: ['商业拆解', '底牌悬念', '降维类比', '口语唠嗑'],
    styleSummary: '巨量数据具象化对比，层层剥开招股书大饼、过桥贷款与AB股投票权白送计划，压轴放出核心底牌。',
  },
  {
    seedKey: 'builtin-xiaolin-2',
    fileName: '小lin2.md',
    title: '日本财团隐秘网络与兴衰演变（小lin2）',
    author: '小Lin说',
    tags: ['商业史诗', '家庭拟人比喻', '结构归类', '口语唠嗑'],
    styleSummary: '用“家族大伞变星系网络”“银行如父输血、商社如母谋划”拟人化拆解庞杂商业体系，穿插高细节故事钩子。',
  },
  {
    seedKey: 'builtin-xiaolin-3',
    fileName: '小lin3.md',
    title: '万达王健林对赌困局与断臂求生（小lin3）',
    author: '小Lin说',
    tags: ['人物商业故事', '主支线闯关', '戏剧现场还原', '首尾闭环'],
    styleSummary: '游戏化“主线对赌倒计时+海外支线危机”双线推进，高颗粒度还原签约现场冲突，结尾呼应开篇《一无所有》。',
  },
  {
    seedKey: 'builtin-tasihai-0',
    fileName: '塔斯海.md',
    title: '从光速不变推导E=mc²质能方程（塔斯海）',
    author: '塔斯海',
    tags: ['硬核科普', '第一性原理', '思想实验', '阶梯追问'],
    styleSummary: '从习以为常的公式揪出反直觉疑问，用“动动与静静”思想实验与勾股定理零门槛推导出宇宙汇率与静能。',
  },
  {
    seedKey: 'builtin-tasihai-1',
    fileName: '塔斯海1.md',
    title: '我们的上一秒去哪了：相对论与时间本质（塔斯海1）',
    author: '塔斯海',
    tags: ['追问本质标杆', '第一性原理', '一字传神比喻', '哲学金句收尾'],
    styleSummary: '纵向单线连续找Bug深挖，用巨人脚印与一个“扽”字讲透洛伦兹变换，最终收束于四维时空哲学反转金句。',
  },
  {
    seedKey: 'builtin-tasihai-2',
    fileName: '塔斯海2.md',
    title: '风冷为何一夜逆袭水冷：热管外挂揭秘（塔斯海2）',
    author: '塔斯海',
    tags: ['认知纠偏', '反常现象切入', '数据降维对比', '原理揭秘'],
    styleSummary: '先打破“水冷一定更高级”的固有印象，抛出90年代一夜逆袭悬念，用马车vs汽车对比引出中空蒸发吸热原理。',
  },
  {
    seedKey: 'builtin-tasihai-3',
    fileName: '塔斯海3.md',
    title: '人类的体温为什么偏偏是36度（塔斯海3）',
    author: '塔斯海',
    tags: ['日常现象深挖', '排除法框定', '找Bug反转', '生态位升华'],
    styleSummary: '对日常36度体温发问，先用0-40度排除法缩圈，再主动替观众找“变温动物更节能”的Bug，升华到时空优势。',
  },
  {
    seedKey: 'builtin-tasihai-4',
    fileName: '塔斯海4.md',
    title: '兴奋剂与反兴奋剂的极限猫鼠博弈（塔斯海4）',
    author: '塔斯海',
    tags: ['极限博弈叙事', '数据反差开篇', '攻防递进升级', '悬念钩子'],
    styleSummary: '43.6%承认使用与1%检出率的强反差开场，围绕尿检替换、静脉注射、生物护照到基因比值漏洞层层升级。',
  },
  {
    seedKey: 'builtin-tasihai-5',
    fileName: '塔斯海5.md',
    title: '追问本质方法论拆解：第一性原理链条（塔斯海5）',
    author: '塔斯海',
    tags: ['写作方法论', '第一性原理链', '纵向深挖', '闭环推导'],
    styleSummary: '完整拆解“真实困惑→纵向追问不横跳→触达第一性原理→反向推导回选题”的硬核爆款行文结构。',
  },
  {
    seedKey: 'builtin-liziran-1',
    fileName: '李自然.md',
    title: '读懂Transformer与Attention传奇（李自然）',
    author: '李自然',
    tags: ['人文科技叙事', '拟人化拆解', '人物八卦弧光', '宿命感升华'],
    styleSummary: '3000亿美金传奇定调+幼儿园数学降门槛承诺，穿插食堂干饭诞生故事，用“小人开会与回房消化”讲透QKV架构。',
  },
  {
    seedKey: 'builtin-chaping-0',
    fileName: '差评君.md',
    title: '荒诞的新数学运动：美国小学生学群论（差评君）',
    author: '差评君',
    tags: ['历史故事洞察', '打赌反差开篇', '荒诞层层升级', '对称金句收尾'],
    styleSummary: '同事打赌翻车切入，顺着冷战焦虑展现老师、学生、家长连环崩溃的荒诞升级，以“抽象终点vs具体入口”金句收尾。',
  },
  {
    seedKey: 'builtin-chaping-1',
    fileName: '差评君1.md',
    title: '手机充电谣言为何总杀不死（差评君1）',
    author: '差评君',
    tags: ['生活辟谣科普', '家族群共鸣开篇', '先立原理再破局', '传播心理洞察'],
    styleSummary: '家族群转发槽点拉满共鸣，先立住两道电力关卡底层原理再逐个击破半真谣言，最后升华到恐惧压缩传播心理。',
  },
]);

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function normalizeText(value) {
  return String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

async function atomicWriteText(filePath, content) {
  const target = path.resolve(filePath);
  const temporary = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`,
  );
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(temporary, String(content), 'utf8');
  try {
    await fsp.rename(temporary, target);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
    await fsp.rm(target, { force: true });
    await fsp.rename(temporary, target);
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {});
  }
}

async function atomicWriteJson(filePath, data) {
  await atomicWriteText(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function extractArticleMetrics(text) {
  const normalized = normalizeText(text);
  const lines = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  const compactLength = normalized.replace(/\s+/g, '').length;
  const avgLineLength = lines.length
    ? Math.round((lines.reduce((sum, line) => sum + line.length, 0) / lines.length) * 10) / 10
    : 0;
  const questionLines = lines.filter((line) => /[?？]|(?:为什么|为啥|凭啥|怎么办|是不是|难道|吗|呢)/.test(line)).length;
  const contrastLines = lines.filter((line) => /(?:但是|然而|不过|可是|相反|奇怪的是|但问题|可这)/.test(line)).length;
  const metaphorLines = lines.filter((line) => /(?:就像|好比|仿佛|如同|相当于|类似于|比作)/.test(line)).length;
  const openingPreview = lines.slice(0, 4).join(' / ').slice(0, 140);

  const hints = [];
  if (avgLineLength > 0 && avgLineLength <= 18) hints.push('短句快节奏口播');
  else if (avgLineLength <= 32) hints.push('中短句呼吸感叙事');
  else hints.push('完整段落深度论述');
  if (lines.length && questionLines / lines.length >= 0.08) hints.push('高频设问追问钩子');
  if (lines.length && contrastLines / lines.length >= 0.06) hints.push('密集反差转折推进');
  if (metaphorLines >= 2) hints.push('善用生活化降维类比');

  return {
    wordCount: compactLength,
    lineCount: lines.length,
    avgLineLength,
    openingPreview,
    autoStyleSummary: hints.join(' · '),
  };
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return [...new Set(tags.map((tag) => String(tag || '').trim()).filter(Boolean))].slice(0, 12);
  }
  if (typeof tags === 'string') {
    return [...new Set(tags.split(/[,，、;；\s]+/).map((tag) => tag.trim()).filter(Boolean))].slice(0, 12);
  }
  return [];
}

class ReferenceLibraryStore {
  constructor(options = {}) {
    if (!options.appRoot) throw new Error('ReferenceLibraryStore 需要提供 appRoot。');
    this.appRoot = path.resolve(options.appRoot);
    this.libraryDir = path.join(this.appRoot, LIBRARY_DIR_NAME);
    this.articlesDir = path.join(this.libraryDir, ARTICLES_DIR_NAME);
    this.indexPath = path.join(this.libraryDir, INDEX_FILE_NAME);
    this.builtinSeedDir = options.builtinSeedDir === false
      ? null
      : path.resolve(options.builtinSeedDir || DEFAULT_BUILTIN_SEED_DIR);
    this.seedBuiltins = options.seedBuiltins !== false;
    this.initPromise = null;
    this.state = null;
  }

  async ensureInitialized() {
    if (this.state) return this.state;
    if (!this.initPromise) {
      this.initPromise = this._loadOrInitialize().finally(() => {
        this.initPromise = null;
      });
    }
    return this.initPromise;
  }

  async _loadOrInitialize() {
    await fsp.mkdir(this.articlesDir, { recursive: true });
    let parsed = null;
    try {
      const raw = await fsp.readFile(this.indexPath, 'utf8');
      parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    const state = {
      version: 1,
      seededBuiltinKeys: Array.isArray(parsed?.seededBuiltinKeys) ? [...new Set(parsed.seededBuiltinKeys)] : [],
      articles: Array.isArray(parsed?.articles) ? parsed.articles.filter((item) => item && typeof item.id === 'string') : [],
      updatedAt: parsed?.updatedAt || new Date().toISOString(),
    };

    let mutated = !parsed;
    if (this.seedBuiltins && this.builtinSeedDir && fs.existsSync(this.builtinSeedDir)) {
      const seededSet = new Set(state.seededBuiltinKeys);
      const existingHashes = new Set(state.articles.map((item) => item.contentHash).filter(Boolean));
      for (const seed of BUILTIN_SEEDS) {
        if (seededSet.has(seed.seedKey)) continue;
        const sourcePath = path.join(this.builtinSeedDir, seed.fileName);
        if (!fs.existsSync(sourcePath)) continue;
        const text = normalizeText(await fsp.readFile(sourcePath, 'utf8'));
        if (!text) continue;
        const contentHash = sha256(text);
        seededSet.add(seed.seedKey);
        if (!existingHashes.has(contentHash)) {
          const id = `ref_${seed.seedKey}`;
          const fileName = `${id}.md`;
          await atomicWriteText(path.join(this.articlesDir, fileName), text);
          const metrics = extractArticleMetrics(text);
          const now = new Date().toISOString();
          state.articles.push({
            id,
            seedKey: seed.seedKey,
            title: seed.title,
            author: seed.author,
            tags: normalizeTags(seed.tags),
            styleSummary: seed.styleSummary || metrics.autoStyleSummary,
            openingPreview: metrics.openingPreview,
            wordCount: metrics.wordCount,
            lineCount: metrics.lineCount,
            avgLineLength: metrics.avgLineLength,
            alwaysInclude: false,
            fileName,
            contentHash,
            addedAt: now,
            updatedAt: now,
          });
          existingHashes.add(contentHash);
        }
        mutated = true;
      }
      state.seededBuiltinKeys = [...seededSet];
    }

    this.state = state;
    if (mutated) await this._persistIndex();
    return this.state;
  }

  async _persistIndex() {
    this.state.updatedAt = new Date().toISOString();
    await atomicWriteJson(this.indexPath, this.state);
  }

  _publicMeta(article) {
    return {
      id: article.id,
      title: article.title,
      author: article.author || '未标注博主',
      tags: Array.isArray(article.tags) ? article.tags : [],
      styleSummary: article.styleSummary || '',
      openingPreview: article.openingPreview || '',
      wordCount: Number(article.wordCount || 0),
      lineCount: Number(article.lineCount || 0),
      avgLineLength: Number(article.avgLineLength || 0),
      alwaysInclude: Boolean(article.alwaysInclude),
      isBuiltin: Boolean(article.seedKey),
      addedAt: article.addedAt,
      updatedAt: article.updatedAt,
    };
  }

  async listArticles(options = {}) {
    const state = await this.ensureInitialized();
    const query = String(options.query || '').trim().toLocaleLowerCase('zh-CN');
    const authorFilter = String(options.author || '').trim();
    let items = state.articles.map((article) => this._publicMeta(article));
    if (authorFilter && authorFilter !== 'all') {
      items = items.filter((item) => item.author === authorFilter);
    }
    if (query) {
      items = items.filter((item) => (
        item.title.toLocaleLowerCase('zh-CN').includes(query)
        || item.author.toLocaleLowerCase('zh-CN').includes(query)
        || item.styleSummary.toLocaleLowerCase('zh-CN').includes(query)
        || item.openingPreview.toLocaleLowerCase('zh-CN').includes(query)
        || item.tags.some((tag) => tag.toLocaleLowerCase('zh-CN').includes(query))
      ));
    }
    // Sort: alwaysInclude first, then most recently updated/added
    items.sort((left, right) => {
      if (left.alwaysInclude !== right.alwaysInclude) return left.alwaysInclude ? -1 : 1;
      return String(right.updatedAt || right.addedAt || '').localeCompare(String(left.updatedAt || left.addedAt || ''));
    });
    const authors = [...new Set(state.articles.map((item) => item.author || '未标注博主'))];
    return {
      totalCount: state.articles.length,
      alwaysIncludeIds: state.articles.filter((item) => item.alwaysInclude).map((item) => item.id),
      authors,
      articles: items,
    };
  }

  async getArticle(id) {
    const state = await this.ensureInitialized();
    const targetId = String(id || '').trim();
    const article = state.articles.find((entry) => entry.id === targetId);
    if (!article) throw new Error(`找不到参考文稿：${targetId}`);
    const filePath = path.join(this.articlesDir, article.fileName);
    if (!filePath.startsWith(this.articlesDir)) throw new Error('参考文稿文件路径越界。');
    const text = await fsp.readFile(filePath, 'utf8');
    return {
      ...this._publicMeta(article),
      text,
    };
  }

  async addArticles(entries = []) {
    const state = await this.ensureInitialized();
    const list = Array.isArray(entries) ? entries : [entries];
    if (!list.length) throw new Error('没有可导入的参考文稿。');
    const added = [];
    const skippedDuplicates = [];

    for (const raw of list) {
      const text = normalizeText(raw?.text ?? raw?.content ?? '');
      if (!text) throw new Error(`参考文稿“${raw?.title || raw?.name || '未命名'}”内容为空。`);
      const contentHash = sha256(text);
      const duplicate = state.articles.find((entry) => entry.contentHash === contentHash);
      if (duplicate && !raw?.allowDuplicate) {
        if (raw?.alwaysInclude && !duplicate.alwaysInclude) {
          duplicate.alwaysInclude = true;
          duplicate.updatedAt = new Date().toISOString();
        }
        skippedDuplicates.push(this._publicMeta(duplicate));
        continue;
      }

      const rawTitle = String(raw?.title || raw?.name || '')
        .replace(/\.(md|markdown|txt)$/i, '')
        .trim();
      const metrics = extractArticleMetrics(text);
      const title = rawTitle || metrics.openingPreview.slice(0, 28) || `参考文稿 ${state.articles.length + 1}`;
      const id = `ref_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const fileName = `${id}.md`;
      await atomicWriteText(path.join(this.articlesDir, fileName), text);

      const now = new Date().toISOString();
      const record = {
        id,
        title,
        author: String(raw?.author || '').trim() || '自定义收藏',
        tags: normalizeTags(raw?.tags),
        styleSummary: String(raw?.styleSummary || '').trim() || metrics.autoStyleSummary,
        openingPreview: metrics.openingPreview,
        wordCount: metrics.wordCount,
        lineCount: metrics.lineCount,
        avgLineLength: metrics.avgLineLength,
        alwaysInclude: Boolean(raw?.alwaysInclude),
        fileName,
        contentHash,
        addedAt: now,
        updatedAt: now,
      };
      state.articles.unshift(record);
      added.push(this._publicMeta(record));
    }

    await this._persistIndex();
    return {
      added,
      skippedDuplicates,
      ...(await this.listArticles()),
    };
  }

  async updateArticle(id, patch = {}) {
    const state = await this.ensureInitialized();
    const targetId = String(id || '').trim();
    const article = state.articles.find((entry) => entry.id === targetId);
    if (!article) throw new Error(`找不到参考文稿：${targetId}`);

    if (typeof patch.title === 'string' && patch.title.trim()) {
      article.title = patch.title.trim();
    }
    if (typeof patch.author === 'string') {
      article.author = patch.author.trim() || '自定义收藏';
    }
    if (patch.tags !== undefined) {
      article.tags = normalizeTags(patch.tags);
    }
    if (typeof patch.styleSummary === 'string') {
      article.styleSummary = patch.styleSummary.trim();
    }
    if (typeof patch.alwaysInclude === 'boolean') {
      article.alwaysInclude = patch.alwaysInclude;
    }
    if (typeof patch.text === 'string' && patch.text.trim()) {
      const normalized = normalizeText(patch.text);
      await atomicWriteText(path.join(this.articlesDir, article.fileName), normalized);
      const metrics = extractArticleMetrics(normalized);
      article.contentHash = sha256(normalized);
      article.wordCount = metrics.wordCount;
      article.lineCount = metrics.lineCount;
      article.avgLineLength = metrics.avgLineLength;
      article.openingPreview = metrics.openingPreview;
      if (!article.styleSummary) article.styleSummary = metrics.autoStyleSummary;
    }

    article.updatedAt = new Date().toISOString();
    await this._persistIndex();
    return {
      article: this._publicMeta(article),
      ...(await this.listArticles()),
    };
  }

  async deleteArticle(id) {
    const state = await this.ensureInitialized();
    const targetId = String(id || '').trim();
    const index = state.articles.findIndex((entry) => entry.id === targetId);
    if (index === -1) throw new Error(`找不到要删除的参考文稿：${targetId}`);
    const [removed] = state.articles.splice(index, 1);
    const filePath = path.join(this.articlesDir, removed.fileName);
    if (filePath.startsWith(this.articlesDir)) {
      await fsp.rm(filePath, { force: true }).catch(() => {});
    }
    await this._persistIndex();
    return {
      deletedId: targetId,
      ...(await this.listArticles()),
    };
  }

  /**
   * 仅按用户明确选中的文稿 ID 读取正文，绝不把未选中的本地库存文稿发送给大模型。
   */
  async resolveSelectedReferences(selectedIds = []) {
    await this.ensureInitialized();
    const uniqueIds = [...new Set((Array.isArray(selectedIds) ? selectedIds : []).map((id) => String(id || '').trim()).filter(Boolean))];
    const resolved = [];
    for (const id of uniqueIds) {
      const article = await this.getArticle(id);
      resolved.push({
        id: article.id,
        name: article.title,
        author: article.author,
        tags: article.tags,
        styleSummary: article.styleSummary,
        alwaysInclude: article.alwaysInclude,
        text: article.text,
      });
    }
    return resolved;
  }
}

module.exports = {
  BUILTIN_SEEDS,
  ReferenceLibraryStore,
  extractArticleMetrics,
};
