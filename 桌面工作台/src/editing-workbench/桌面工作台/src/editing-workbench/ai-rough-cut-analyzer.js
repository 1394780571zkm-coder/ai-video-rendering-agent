/**
 * AI智能粗剪分析器
 * 分析语音识别结果，智能标记建议删除的区域
 */

class AIRoughCutAnalyzer {
  constructor() {
    // 删除判断规则权重
    this.weights = {
      silence: 1.0,        // 沉默
      filler: 0.9,         // 口头禅/填充词
      repetition: 0.8,     // 重复
      hesitation: 0.7,     // 犹豫
      error: 0.95,         // 明显错误
      lowConfidence: 0.6   // 低置信度
    };

    // 填充词库
    this.fillerWords = new Set([
      '嗯', '啊', '呃', '哦', '哎', '额',
      '那个', '这个', '然后', '就是说',
      '怎么说呢', '我觉得', '你知道吗',
      '其实', '应该说', '可以说'
    ]);

    // 犹豫词库
    this.hesitationWords = new Set([
      '我', '我...', '就...', '嗯...',
      '呃...', '那...'
    ]);
  }

  /**
   * 分析ASR结果，标记建议删除的区域
   * @param {Array} asrSegments - FunASR识别的片段
   * @param {Object} options - 分析选项
   * @returns {Array} 黄色区域数组
   */
  analyze(asrSegments, options = {}) {
    const {
      silenceThreshold = 0.5,  // 沉默判定阈值（秒）
      confidenceThreshold = 0.6, // 置信度阈值
      aggressiveness = 'balanced' // 激进程度: conservative, balanced, aggressive
    } = options;

    const yellowRegions = [];

    console.log(`[AI Analyzer] 开始分析 ${asrSegments.length} 个片段`);

    for (let i = 0; i < asrSegments.length; i++) {
      const seg = asrSegments[i];
      const prevSeg = i > 0 ? asrSegments[i - 1] : null;
      const nextSeg = i < asrSegments.length - 1 ? asrSegments[i + 1] : null;

      // 1. 检查沉默区域
      if (prevSeg) {
        const silenceDuration = seg.startTime - prevSeg.endTime;
        if (silenceDuration > silenceThreshold) {
          yellowRegions.push({
            start: prevSeg.endTime,
            end: seg.startTime,
            duration: silenceDuration,
            reason: 'silence',
            score: this.weights.silence,
            description: `沉默 ${silenceDuration.toFixed(2)}秒`
          });
        }
      }

      // 2. 检查填充词
      if (this.isFillerWord(seg.text)) {
        yellowRegions.push({
          start: seg.startTime,
          end: seg.endTime,
          duration: seg.endTime - seg.startTime,
          reason: 'filler',
          score: this.weights.filler,
          description: `填充词: "${seg.text}"`
        });
        continue;
      }

      // 3. 检查重复
      if (prevSeg && this.isRepetition(prevSeg.text, seg.text)) {
        yellowRegions.push({
          start: seg.startTime,
          end: seg.endTime,
          duration: seg.endTime - seg.startTime,
          reason: 'repetition',
          score: this.weights.repetition,
          description: `重复: "${seg.text}"`
        });
        continue;
      }

      // 4. 检查犹豫
      if (this.isHesitation(seg.text)) {
        yellowRegions.push({
          start: seg.startTime,
          end: seg.endTime,
          duration: seg.endTime - seg.startTime,
          reason: 'hesitation',
          score: this.weights.hesitation,
          description: `犹豫: "${seg.text}"`
        });
        continue;
      }

      // 5. 检查低置信度
      if (seg.confidence < confidenceThreshold) {
        yellowRegions.push({
          start: seg.startTime,
          end: seg.endTime,
          duration: seg.endTime - seg.startTime,
          reason: 'lowConfidence',
          score: this.weights.lowConfidence,
          description: `低置信度 (${(seg.confidence * 100).toFixed(0)}%): "${seg.text}"`
        });
        continue;
      }
    }

    // 根据激进程度过滤
    const filtered = this.filterByAggressiveness(yellowRegions, aggressiveness);

    // 合并相邻区域
    const merged = this.mergeAdjacentRegions(filtered);

    console.log(`[AI Analyzer] 标记了 ${merged.length} 个删除区域`);

    return merged;
  }

  /**
   * 判断是否为填充词
   */
  isFillerWord(text) {
    const cleaned = text.trim().toLowerCase();
    return this.fillerWords.has(cleaned);
  }

  /**
   * 判断是否为犹豫
   */
  isHesitation(text) {
    const cleaned = text.trim().toLowerCase();
    return this.hesitationWords.has(cleaned) || text.includes('...');
  }

  /**
   * 判断是否为重复
   */
  isRepetition(prevText, currentText) {
    const prev = prevText.trim().toLowerCase();
    const curr = currentText.trim().toLowerCase();

    // 完全重复
    if (prev === curr) return true;

    // 部分重复（前一句的结尾 = 当前句的开头）
    if (prev.length > 2 && curr.startsWith(prev.slice(-3))) {
      return true;
    }

    return false;
  }

  /**
   * 根据激进程度过滤
   */
  filterByAggressiveness(regions, aggressiveness) {
    const thresholds = {
      conservative: 0.8,  // 只删除很确定的
      balanced: 0.6,      // 平衡
      aggressive: 0.4     // 激进删除
    };

    const threshold = thresholds[aggressiveness] || thresholds.balanced;

    return regions.filter(region => region.score >= threshold);
  }

  /**
   * 合并相邻的黄色区域
   */
  mergeAdjacentRegions(regions, mergeGap = 0.2) {
    if (regions.length === 0) return [];

    // 按开始时间排序
    const sorted = regions.sort((a, b) => a.start - b.start);

    const merged = [sorted[0]];

    for (let i = 1; i < sorted.length; i++) {
      const current = sorted[i];
      const last = merged[merged.length - 1];

      // 如果间隔很小，合并
      if (current.start - last.end < mergeGap) {
        last.end = current.end;
        last.duration = last.end - last.start;
        last.description += ` + ${current.description}`;
      } else {
        merged.push(current);
      }
    }

    return merged;
  }

  /**
   * 分析单个片段的特征
   */
  analyzeSegmentFeatures(seg, prevSeg, nextSeg) {
    const features = {
      duration: seg.endTime - seg.startTime,
      textLength: seg.text.length,
      confidence: seg.confidence,
      isFiller: this.isFillerWord(seg.text),
      isHesitation: this.isHesitation(seg.text),
      isRepetition: prevSeg ? this.isRepetition(prevSeg.text, seg.text) : false,
      silenceBefore: prevSeg ? seg.startTime - prevSeg.endTime : 0,
      silenceAfter: nextSeg ? nextSeg.startTime - seg.endTime : 0
    };

    return features;
  }

  /**
   * 计算删除建议分数
   */
  calculateDeletionScore(features) {
    let score = 0;
    let reasons = [];

    // 填充词
    if (features.isFiller) {
      score += this.weights.filler;
      reasons.push('填充词');
    }

    // 犹豫
    if (features.isHesitation) {
      score += this.weights.hesitation;
      reasons.push('犹豫');
    }

    // 重复
    if (features.isRepetition) {
      score += this.weights.repetition;
      reasons.push('重复');
    }

    // 低置信度
    if (features.confidence < 0.6) {
      score += this.weights.lowConfidence;
      reasons.push('低置信度');
    }

    // 长时间沉默
    if (features.silenceBefore > 1.0) {
      score += 0.3;
      reasons.push('前置沉默');
    }

    return {
      score: Math.min(score, 1.0),
      reasons: reasons
    };
  }

  /**
   * 生成分析报告
   */
  generateReport(asrSegments, yellowRegions) {
    const totalDuration = asrSegments.length > 0
      ? asrSegments[asrSegments.length - 1].endTime
      : 0;

    const deletedDuration = yellowRegions.reduce(
      (sum, r) => sum + r.duration,
      0
    );

    const reasonCounts = {};
    for (const region of yellowRegions) {
      reasonCounts[region.reason] = (reasonCounts[region.reason] || 0) + 1;
    }

    return {
      totalSegments: asrSegments.length,
      totalDuration: totalDuration,
      yellowRegionsCount: yellowRegions.length,
      deletedDuration: deletedDuration,
      deletionRate: (deletedDuration / totalDuration * 100).toFixed(1) + '%',
      reasonBreakdown: reasonCounts,
      suggestions: this.generateSuggestions(yellowRegions)
    };
  }

  /**
   * 生成优化建议
   */
  generateSuggestions(yellowRegions) {
    const suggestions = [];

    const fillerCount = yellowRegions.filter(r => r.reason === 'filler').length;
    if (fillerCount > 5) {
      suggestions.push(`检测到 ${fillerCount} 个填充词，建议录制时更加自信流畅`);
    }

    const silenceCount = yellowRegions.filter(r => r.reason === 'silence').length;
    if (silenceCount > 3) {
      suggestions.push(`检测到 ${silenceCount} 处长时间沉默，建议提前准备台词`);
    }

    const repetitionCount = yellowRegions.filter(r => r.reason === 'repetition').length;
    if (repetitionCount > 3) {
      suggestions.push(`检测到 ${repetitionCount} 处重复，建议录制前再熟悉一下文稿`);
    }

    return suggestions;
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AIRoughCutAnalyzer;
}
