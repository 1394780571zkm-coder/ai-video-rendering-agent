/**
 * 内容承载对照系统
 * 将原始文稿（带图片/资料/想法）与真实口播识别文本进行对照和承载映射
 */

class ContentCarryingSystem {
  constructor() {
    this.originalManuscript = []; // 原始文稿单元
    this.spokenTranscript = [];   // 真实口播文本
    this.carryingMappings = [];   // 承载映射关系

    this.unmappedOriginal = [];   // 未映射的原始单元
    this.unmappedSpoken = [];     // 未映射的口播文本
  }

  /**
   * 加载原始文稿
   * @param {Array} manuscript - 文稿单元数组
   * 每个单元: { id, text, attachments: [{ type, data, description }] }
   */
  loadOriginalManuscript(manuscript) {
    this.originalManuscript = manuscript.map((unit, index) => ({
      id: unit.id || `orig_${index}`,
      text: unit.text,
      attachments: unit.attachments || [],
      words: this.segmentWords(unit.text),
      mapped: false
    }));

    console.log(`[CarryingSystem] 加载原始文稿: ${this.originalManuscript.length} 个单元`);
  }

  /**
   * 加载口播识别文本
   * @param {Array} transcript - 识别文本数组
   * 每个片段: { text, startTime, endTime }
   */
  loadSpokenTranscript(transcript) {
    // 将识别文本按句子分组
    this.spokenTranscript = this.groupByUnits(transcript).map((unit, index) => ({
      id: `spoken_${index}`,
      text: unit.text,
      startTime: unit.startTime,
      endTime: unit.endTime,
      originalUnit: null, // 对应的原始单元ID
      carriedContent: [],  // 承载的内容
      mapped: false
    }));

    console.log(`[CarryingSystem] 加载口播文本: ${this.spokenTranscript.length} 个单元`);
  }

  /**
   * 将识别片段按单元分组
   */
  groupByUnits(transcript) {
    // 简单实现：按标点符号分组
    const units = [];
    let currentUnit = {
      text: '',
      startTime: 0,
      endTime: 0,
      segments: []
    };

    for (const seg of transcript) {
      if (!currentUnit.startTime) {
        currentUnit.startTime = seg.startTime;
      }

      currentUnit.text += seg.text;
      currentUnit.endTime = seg.endTime;
      currentUnit.segments.push(seg);

      // 遇到句号/问号/感叹号，结束当前单元
      if (/[。？！]$/.test(seg.text.trim())) {
        units.push({ ...currentUnit });
        currentUnit = {
          text: '',
          startTime: 0,
          endTime: 0,
          segments: []
        };
      }
    }

    // 最后一个单元
    if (currentUnit.text) {
      units.push(currentUnit);
    }

    return units;
  }

  /**
   * 分词（简单实现）
   */
  segmentWords(text) {
    // 移除标点，按字符分割
    return text.replace(/[，。！？、；：""''《》（）]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 0);
  }

  /**
   * 执行AI自动匹配
   * 将原始文稿单元映射到口播文本单元
   */
  async performAutoMapping() {
    console.log('[CarryingSystem] 开始自动匹配...');

    const mappings = [];

    // 对每个原始单元，找到最佳匹配的口播单元
    for (const origUnit of this.originalManuscript) {
      let bestMatch = null;
      let bestScore = 0;

      for (const spokenUnit of this.spokenTranscript) {
        if (spokenUnit.mapped) continue;

        const score = this.calculateSimilarity(origUnit.text, spokenUnit.text);

        if (score > bestScore) {
          bestScore = score;
          bestMatch = spokenUnit;
        }
      }

      // 如果相似度超过阈值，建立映射
      if (bestMatch && bestScore > 0.6) {
        const mapping = {
          originalId: origUnit.id,
          spokenId: bestMatch.id,
          score: bestScore,
          strategy: 'autoMatch',
          confirmed: false
        };

        mappings.push(mapping);

        // 标记为已映射
        origUnit.mapped = true;
        bestMatch.mapped = true;
        bestMatch.originalUnit = origUnit.id;
        bestMatch.carriedContent = [...origUnit.attachments];
      }
    }

    this.carryingMappings = mappings;

    // 找出未映射的单元
    this.unmappedOriginal = this.originalManuscript.filter(u => !u.mapped);
    this.unmappedSpoken = this.spokenTranscript.filter(u => !u.mapped);

    console.log(`[CarryingSystem] 自动匹配完成:`);
    console.log(`  - 成功映射: ${mappings.length}`);
    console.log(`  - 原始文稿未映射: ${this.unmappedOriginal.length}`);
    console.log(`  - 口播文本未映射: ${this.unmappedSpoken.length}`);

    return {
      mappings: mappings,
      unmappedOriginal: this.unmappedOriginal,
      unmappedSpoken: this.unmappedSpoken
    };
  }

  /**
   * 计算文本相似度
   */
  calculateSimilarity(text1, text2) {
    const words1 = new Set(this.segmentWords(text1));
    const words2 = new Set(this.segmentWords(text2));

    // 交集
    const intersection = new Set([...words1].filter(w => words2.has(w)));

    // 并集
    const union = new Set([...words1, ...words2]);

    // Jaccard相似度
    const jaccard = intersection.size / union.size;

    // 长度相似度
    const lenSim = 1 - Math.abs(text1.length - text2.length) / Math.max(text1.length, text2.length);

    // 综合得分
    return jaccard * 0.7 + lenSim * 0.3;
  }

  /**
   * 手动创建映射
   * @param {string} originalId - 原始单元ID
   * @param {string} spokenId - 口播单元ID
   */
  createManualMapping(originalId, spokenId) {
    const origUnit = this.originalManuscript.find(u => u.id === originalId);
    const spokenUnit = this.spokenTranscript.find(u => u.id === spokenId);

    if (!origUnit || !spokenUnit) {
      console.error('[CarryingSystem] 单元未找到');
      return false;
    }

    // 检查是否已有映射
    const existingMapping = this.carryingMappings.find(
      m => m.originalId === originalId || m.spokenId === spokenId
    );

    if (existingMapping) {
      console.warn('[CarryingSystem] 单元已有映射，将被覆盖');
      this.removeMapping(existingMapping);
    }

    // 创建新映射
    const mapping = {
      originalId: originalId,
      spokenId: spokenId,
      score: 1.0,
      strategy: 'manual',
      confirmed: true
    };

    this.carryingMappings.push(mapping);

    // 更新单元
    origUnit.mapped = true;
    spokenUnit.mapped = true;
    spokenUnit.originalUnit = originalId;
    spokenUnit.carriedContent = [...origUnit.attachments];

    // 更新未映射列表
    this.unmappedOriginal = this.originalManuscript.filter(u => !u.mapped);
    this.unmappedSpoken = this.spokenTranscript.filter(u => !u.mapped);

    console.log(`[CarryingSystem] 手动映射: ${originalId} -> ${spokenId}`);

    return true;
  }

  /**
   * 删除映射
   */
  removeMapping(mapping) {
    const index = this.carryingMappings.indexOf(mapping);
    if (index === -1) return false;

    // 恢复单元状态
    const origUnit = this.originalManuscript.find(u => u.id === mapping.originalId);
    const spokenUnit = this.spokenTranscript.find(u => u.id === mapping.spokenId);

    if (origUnit) origUnit.mapped = false;
    if (spokenUnit) {
      spokenUnit.mapped = false;
      spokenUnit.originalUnit = null;
      spokenUnit.carriedContent = [];
    }

    // 删除映射
    this.carryingMappings.splice(index, 1);

    // 更新未映射列表
    this.unmappedOriginal = this.originalManuscript.filter(u => !u.mapped);
    this.unmappedSpoken = this.spokenTranscript.filter(u => !u.mapped);

    return true;
  }

  /**
   * 确认所有映射
   */
  confirmAllMappings() {
    for (const mapping of this.carryingMappings) {
      mapping.confirmed = true;
    }

    console.log('[CarryingSystem] 所有映射已确认');
  }

  /**
   * 获取承载结果
   * 返回最终的口播文稿（带承载内容）
   */
  getCarriedManuscript() {
    return this.spokenTranscript.map(unit => ({
      id: unit.id,
      text: unit.text,
      startTime: unit.startTime,
      endTime: unit.endTime,
      originalUnit: unit.originalUnit,
      carriedContent: unit.carriedContent,
      hasAttachments: unit.carriedContent.length > 0
    }));
  }

  /**
   * 获取匹配统计
   */
  getMatchingStats() {
    const total = this.originalManuscript.length;
    const mapped = this.carryingMappings.length;
    const autoMapped = this.carryingMappings.filter(m => m.strategy === 'autoMatch').length;
    const manualMapped = this.carryingMappings.filter(m => m.strategy === 'manual').length;

    return {
      total: total,
      mapped: mapped,
      unmapped: total - mapped,
      mappingRate: (mapped / total * 100).toFixed(1) + '%',
      autoMapped: autoMapped,
      manualMapped: manualMapped,
      unmappedOriginal: this.unmappedOriginal.length,
      unmappedSpoken: this.unmappedSpoken.length
    };
  }

  /**
   * 导出数据
   */
  exportData() {
    return {
      originalManuscript: this.originalManuscript,
      spokenTranscript: this.spokenTranscript,
      carryingMappings: this.carryingMappings,
      stats: this.getMatchingStats()
    };
  }

  /**
   * 导入数据
   */
  importData(data) {
    this.originalManuscript = data.originalManuscript;
    this.spokenTranscript = data.spokenTranscript;
    this.carryingMappings = data.carryingMappings;

    this.unmappedOriginal = this.originalManuscript.filter(u => !u.mapped);
    this.unmappedSpoken = this.spokenTranscript.filter(u => !u.mapped);

    console.log('[CarryingSystem] 数据导入完成');
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ContentCarryingSystem;
}
