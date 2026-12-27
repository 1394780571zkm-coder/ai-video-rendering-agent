/**
 * 参考文稿存储管理模块
 * 管理用户收藏的优秀参考文稿,提供查询、分析和应用功能
 */

const fs = require('fs').promises;
const path = require('path');
const { app } = require('electron');

class ReferenceArticleStore {
  constructor() {
    this.storePath = path.join(app.getPath('userData'), '参考文稿库');
    this.metaFile = path.join(this.storePath, 'meta.json');
    this.articles = new Map();
    this.initialized = false;
  }

  /**
   * 初始化存储目录和元数据
   */
  async initialize() {
    if (this.initialized) return;

    try {
      await fs.mkdir(this.storePath, { recursive: true });

      // 尝试加载现有元数据
      try {
        const metaContent = await fs.readFile(this.metaFile, 'utf-8');
        const meta = JSON.parse(metaContent);

        // 加载所有文稿到内存
        for (const article of meta.articles || []) {
          this.articles.set(article.id, article);
        }
      } catch (err) {
        // 元数据文件不存在,创建初始结构
        await this.saveMeta();
      }

      this.initialized = true;
    } catch (err) {
      console.error('初始化参考文稿库失败:', err);
      throw err;
    }
  }

  /**
   * 保存元数据到磁盘
   */
  async saveMeta() {
    const meta = {
      version: '1.0',
      articles: Array.from(this.articles.values()),
      updatedAt: new Date().toISOString()
    };

    await fs.writeFile(
      this.metaFile,
      JSON.stringify(meta, null, 2),
      'utf-8'
    );
  }

  /**
   * 添加参考文稿
   * @param {Object} options - 文稿选项
   * @param {string} options.title - 文稿标题
   * @param {string} options.content - 文稿内容
   * @param {Object} options.meta - 元信息(播放量、作者等)
   */
  async addArticle({ title, content, meta = {} }) {
    await this.initialize();

    const id = `ref_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const fileName = `${id}.md`;
    const filePath = path.join(this.storePath, fileName);

    // 分析文稿特征
    const analysis = await this.analyzeArticle(content);

    const article = {
      id,
      title,
      fileName,
      filePath,
      meta: {
        author: meta.author || '未知',
        views: meta.views || 0,
        platform: meta.platform || 'B站',
        tags: meta.tags || [],
        addedAt: new Date().toISOString(),
        ...meta
      },
      analysis, // 文稿分析结果
      wordCount: content.length
    };

    // 保存文稿内容到文件
    await fs.writeFile(filePath, content, 'utf-8');

    // 添加到内存和元数据
    this.articles.set(id, article);
    await this.saveMeta();

    return article;
  }

  /**
   * 分析文稿特征
   * @param {string} content - 文稿内容
   */
  async analyzeArticle(content) {
    const lines = content.split('\n').filter(line => line.trim());

    return {
      // 基础统计
      totalLines: lines.length,
      avgLineLength: lines.reduce((sum, line) => sum + line.length, 0) / lines.length,

      // 段落结构
      paragraphCount: this.countParagraphs(lines),

      // 语言特征
      questionCount: this.countQuestions(lines),
      exclamationCount: this.countExclamations(lines),

      // 修辞手法
      metaphorIndicators: this.findMetaphors(lines),
      contrastPatterns: this.findContrasts(lines),

      // 叙事结构
      narrativeStructure: this.analyzeNarrativeStructure(lines),

      // 高频词汇(去除常见停用词)
      frequentWords: this.extractFrequentWords(content),

      // 开头和结尾风格
      openingStyle: this.analyzeOpening(lines.slice(0, 10)),
      closingStyle: this.analyzeClosing(lines.slice(-10)),

      // 节奏特征
      rhythm: this.analyzeRhythm(lines)
    };
  }

  /**
   * 计算段落数量
   */
  countParagraphs(lines) {
    let count = 0;
    let inParagraph = false;

    for (const line of lines) {
      if (line.trim()) {
        if (!inParagraph) {
          count++;
          inParagraph = true;
        }
      } else {
        inParagraph = false;
      }
    }

    return count;
  }

  /**
   * 统计疑问句数量
   */
  countQuestions(lines) {
    return lines.filter(line => line.includes('?') || line.includes('吗') || line.includes('呢')).length;
  }

  /**
   * 统计感叹句数量
   */
  countExclamations(lines) {
    return lines.filter(line => line.includes('!') || line.includes('!')).length;
  }

  /**
   * 找出比喻性表达
   */
  findMetaphors(lines) {
    const metaphorKeywords = ['就像', '好比', '仿佛', '如同', '犹如', '类似于'];
    return lines.filter(line =>
      metaphorKeywords.some(keyword => line.includes(keyword))
    ).slice(0, 5); // 返回前5个示例
  }

  /**
   * 找出对比句式
   */
  findContrasts(lines) {
    const contrastKeywords = ['但', '但是', '然而', '可是', '不过', '相反', '相对'];
    return lines.filter(line =>
      contrastKeywords.some(keyword => line.includes(keyword))
    ).slice(0, 5);
  }

  /**
   * 分析叙事结构
   */
  analyzeNarrativeStructure(lines) {
    const structure = {
      hasIntroQuestion: false,
      hasStorytelling: false,
      hasDataEvidence: false,
      hasConclusion: false
    };

    // 检查是否有开篇提问
    const firstFewLines = lines.slice(0, 10).join('\n');
    structure.hasIntroQuestion = firstFewLines.includes('?') || firstFewLines.includes('吗');

    // 检查是否有故事叙述
    const storyKeywords = ['曾经', '当时', '那时', '有一次', '故事', '案例'];
    structure.hasStorytelling = lines.some(line =>
      storyKeywords.some(keyword => line.includes(keyword))
    );

    // 检查是否有数据支撑
    const hasNumbers = lines.some(line => /\d+/.test(line));
    structure.hasDataEvidence = hasNumbers;

    // 检查是否有总结
    const lastFewLines = lines.slice(-10).join('\n');
    const conclusionKeywords = ['所以', '因此', '总之', '综上', '可见'];
    structure.hasConclusion = conclusionKeywords.some(keyword =>
      lastFewLines.includes(keyword)
    );

    return structure;
  }

  /**
   * 提取高频词汇
   */
  extractFrequentWords(content) {
    // 简单的分词(实际应用中应该使用专业分词库)
    const stopWords = new Set(['的', '了', '是', '在', '有', '和', '就', '不', '人', '都', '一', '个', '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没', '看', '好', '自己', '这', '那', '为', '么', '什么']);

    const words = content.match(/[一-龥]{2,}/g) || [];
    const wordFreq = {};

    words.forEach(word => {
      if (!stopWords.has(word)) {
        wordFreq[word] = (wordFreq[word] || 0) + 1;
      }
    });

    // 返回前20个高频词
    return Object.entries(wordFreq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([word, count]) => ({ word, count }));
  }

  /**
   * 分析开头风格
   */
  analyzeOpening(firstLines) {
    const opening = firstLines.join('\n');

    return {
      type: this.detectOpeningType(opening),
      examples: firstLines.slice(0, 3)
    };
  }

  detectOpeningType(text) {
    if (text.includes('?') || text.includes('吗') || text.includes('呢')) {
      return '提问式';
    }
    if (text.includes('大家好') || text.includes('各位')) {
      return '问候式';
    }
    if (/曾经|有一次|那时/.test(text)) {
      return '故事式';
    }
    if (/数据|研究|报告/.test(text)) {
      return '数据式';
    }
    return '陈述式';
  }

  /**
   * 分析结尾风格
   */
  analyzeClosing(lastLines) {
    const closing = lastLines.join('\n');

    return {
      type: this.detectClosingType(closing),
      examples: lastLines.slice(-3)
    };
  }

  detectClosingType(text) {
    if (text.includes('关注') || text.includes('点赞') || text.includes('分享')) {
      return '引导互动式';
    }
    if (/所以|因此|总之|综上/.test(text)) {
      return '总结式';
    }
    if (text.includes('下次') || text.includes('再见')) {
      return '展望式';
    }
    return '开放式';
  }

  /**
   * 分析节奏特征
   */
  analyzeRhythm(lines) {
    const lineLengths = lines.map(line => line.length);
    const variance = this.calculateVariance(lineLengths);

    return {
      avgLength: lineLengths.reduce((a, b) => a + b, 0) / lineLengths.length,
      variance,
      pattern: variance > 50 ? '节奏变化大' : '节奏平稳'
    };
  }

  calculateVariance(numbers) {
    const mean = numbers.reduce((a, b) => a + b, 0) / numbers.length;
    const squareDiffs = numbers.map(n => Math.pow(n - mean, 2));
    return squareDiffs.reduce((a, b) => a + b, 0) / numbers.length;
  }

  /**
   * 获取所有参考文稿列表
   */
  async listArticles() {
    await this.initialize();
    return Array.from(this.articles.values());
  }

  /**
   * 获取单个文稿详情(包含内容)
   */
  async getArticle(id) {
    await this.initialize();

    const article = this.articles.get(id);
    if (!article) {
      throw new Error(`文稿不存在: ${id}`);
    }

    // 读取文稿内容
    const content = await fs.readFile(article.filePath, 'utf-8');

    return {
      ...article,
      content
    };
  }

  /**
   * 删除文稿
   */
  async deleteArticle(id) {
    await this.initialize();

    const article = this.articles.get(id);
    if (!article) return false;

    // 删除文件
    try {
      await fs.unlink(article.filePath);
    } catch (err) {
      console.error('删除文稿文件失败:', err);
    }

    // 从内存中移除
    this.articles.delete(id);
    await this.saveMeta();

    return true;
  }

  /**
   * 更新文稿元信息
   */
  async updateArticleMeta(id, newMeta) {
    await this.initialize();

    const article = this.articles.get(id);
    if (!article) {
      throw new Error(`文稿不存在: ${id}`);
    }

    article.meta = {
      ...article.meta,
      ...newMeta,
      updatedAt: new Date().toISOString()
    };

    this.articles.set(id, article);
    await this.saveMeta();

    return article;
  }

  /**
   * 搜索文稿
   */
  async searchArticles(query) {
    await this.initialize();

    const articles = Array.from(this.articles.values());

    if (!query || !query.trim()) {
      return articles;
    }

    const lowerQuery = query.toLowerCase();

    return articles.filter(article =>
      article.title.toLowerCase().includes(lowerQuery) ||
      article.meta.author?.toLowerCase().includes(lowerQuery) ||
      article.meta.tags?.some(tag => tag.toLowerCase().includes(lowerQuery))
    );
  }
}

// 单例实例
const referenceArticleStore = new ReferenceArticleStore();

module.exports = { referenceArticleStore };
