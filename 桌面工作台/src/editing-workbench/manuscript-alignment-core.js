/**
 * 文稿对照核心算法
 * 负责对齐识别文本与原始文稿
 */

class ManuscriptAlignmentCore {
  constructor(spokenText, originalText) {
    this.spokenText = spokenText;
    this.originalText = originalText;

    // 处理后的单元
    this.spokenUnits = [];
    this.originalUnits = [];

    // 映射关系
    this.mappings = [];
  }

  /**
   * 执行对照
   */
  align() {
    console.log('[Core] 开始执行对照...');

    // 1. 处理识别文本
    this.spokenUnits = this.processSpokenText();
    console.log(`[Core] 识别单元数: ${this.spokenUnits.length}`);

    // 2. 处理原始文稿
    this.originalUnits = this.processOriginalText();
    console.log(`[Core] 原始单元数: ${this.originalUnits.length}`);

    // 3. 执行匹配
    this.mappings = this.performMatching();
    console.log(`[Core] 匹配数: ${this.mappings.length}`);

    // 4. 统计结果
    const stats = this.calculateStats();

    return {
      spokenUnits: this.spokenUnits,
      originalUnits: this.originalUnits,
      mappings: this.mappings,
      stats: stats,
    };
  }

  /**
   * 处理识别文本
   */
  processSpokenText() {
    if (!Array.isArray(this.spokenText)) {
      console.error('[Core] 识别文本格式错误');
      return [];
    }

    return this.spokenText.map((sentence, index) => ({
      id: `spoken_${index + 1}`,
      text: sentence.text,
      startTime: sentence.start_time,
      endTime: sentence.end_time,
      confidence: sentence.confidence,
      matchedTo: null,
    }));
  }

  /**
   * 处理原始文稿
   */
  processOriginalText() {
    const units = [];
    let unitId = 1;

    // 按行分割
    const lines = this.originalText.split('\n').filter(line => line.trim());

    let currentSection = '未分类';

    for (const line of lines) {
      const trimmed = line.trim();

      // Markdown标题
      if (trimmed.startsWith('#')) {
        const level = trimmed.match(/^#+/)[0].length;
        const text = trimmed.replace(/^#+\s*/, '');

        units.push({
          id: `original_${unitId++}`,
          text: text,
          type: 'header',
          level: level,
          section: currentSection,
          matchedFrom: [],
        });

        currentSection = text;
        continue;
      }

      // 跳过空行
      if (!trimmed) continue;

      // 列表项
      if (trimmed.startsWith('-') || trimmed.startsWith('*')) {
        const text = trimmed.replace(/^[-*]\s*/, '');
        units.push({
          id: `original_${unitId++}`,
          text: text,
          type: 'list',
          section: currentSection,
          matchedFrom: [],
        });
        continue;
      }

      // 普通段落 - 按句子分割
      const sentences = this.splitIntoSentences(trimmed);
      for (const sentence of sentences) {
        if (sentence.trim()) {
          units.push({
            id: `original_${unitId++}`,
            text: sentence.trim(),
            type: 'paragraph',
            section: currentSection,
            matchedFrom: [],
          });
        }
      }
    }

    return units;
  }

  /**
   * 将文本分割成句子
   */
  splitIntoSentences(text) {
    // 按照中文标点符号分句
    const sentences = text.match(/[^。！？]+[。！？]?/g) || [text];
    return sentences.filter(s => s.trim());
  }

  /**
   * 执行匹配
   */
  performMatching() {
    const mappings = [];

    for (const spoken of this.spokenUnits) {
      let bestMatch = null;
      let bestScore = 0;

      for (const original of this.originalUnits) {
        // 跳过已匹配的原文
        if (original.matchedFrom.length > 0) continue;

        const score = this.calculateMatchScore(spoken.text, original.text);

        if (score > bestScore && score > 0.6) {
          bestMatch = original;
          bestScore = score;
        }
      }

      if (bestMatch) {
        // 创建映射
        const mapping = {
          spokenId: spoken.id,
          originalId: bestMatch.id,
          score: bestScore,
          type: this.getMatchType(bestScore),
        };

        mappings.push(mapping);

        // 更新引用
        spoken.matchedTo = bestMatch.id;
        bestMatch.matchedFrom.push(spoken.id);
      }
    }

    return mappings;
  }

  /**
   * 计算匹配分数
   */
  calculateMatchScore(text1, text2) {
    const t1 = this.normalizeText(text1);
    const t2 = this.normalizeText(text2);

    // 1. 完全匹配
    if (t1 === t2) {
      return 1.0;
    }

    // 2. 包含关系
    if (t1.includes(t2)) {
      return 0.9;
    }
    if (t2.includes(t1)) {
      return 0.85;
    }

    // 3. 相似度计算
    const similarity = this.calculateSimilarity(t1, t2);

    // 4. 关键词匹配加权
    const keywordBonus = this.calculateKeywordBonus(t1, t2);

    return Math.min(1.0, similarity * 0.7 + keywordBonus * 0.3);
  }

  /**
   * 文本规范化
   */
  normalizeText(text) {
    return text
      .toLowerCase()
      .replace(/[，。！？；：""''（）《》、\s]/g, '')
      .replace(/[,\.!?;:"'()\s]/g, '');
  }

  /**
   * 计算相似度（基于字符重叠）
   */
  calculateSimilarity(text1, text2) {
    const chars1 = new Set(text1);
    const chars2 = new Set(text2);

    const intersection = [...chars1].filter(c => chars2.has(c)).length;
    const union = new Set([...chars1, ...chars2]).size;

    return intersection / union;
  }

  /**
   * 计算关键词匹配加成
   */
  calculateKeywordBonus(text1, text2) {
    // 简单的关键词提取（长度 >= 2的字符串）
    const keywords1 = this.extractKeywords(text1);
    const keywords2 = this.extractKeywords(text2);

    const matched = keywords1.filter(kw => keywords2.includes(kw)).length;
    const total = Math.max(keywords1.length, keywords2.length);

    return total > 0 ? matched / total : 0;
  }

  /**
   * 提取关键词
   */
  extractKeywords(text) {
    const keywords = [];
    for (let i = 0; i < text.length - 1; i++) {
      keywords.push(text.substr(i, 2));
    }
    return keywords;
  }

  /**
   * 获取匹配类型
   */
  getMatchType(score) {
    if (score >= 0.95) return 'exact';
    if (score >= 0.85) return 'high';
    if (score >= 0.7) return 'medium';
    return 'low';
  }

  /**
   * 计算统计信息
   */
  calculateStats() {
    const matchedSpoken = this.spokenUnits.filter(u => u.matchedTo).length;
    const matchedOriginal = this.originalUnits.filter(u => u.matchedFrom.length > 0).length;

    return {
      totalSpoken: this.spokenUnits.length,
      totalOriginal: this.originalUnits.length,
      matchedSpoken: matchedSpoken,
      matchedOriginal: matchedOriginal,
      matchRate: (matchedSpoken / this.spokenUnits.length * 100).toFixed(1),
      avgScore: this.calculateAverageScore(),
    };
  }

  /**
   * 计算平均匹配分数
   */
  calculateAverageScore() {
    if (this.mappings.length === 0) return 0;

    const sum = this.mappings.reduce((acc, m) => acc + m.score, 0);
    return (sum / this.mappings.length).toFixed(3);
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ManuscriptAlignmentCore;
}
