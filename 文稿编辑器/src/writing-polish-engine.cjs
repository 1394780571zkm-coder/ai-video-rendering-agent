/**
 * 文稿润色引擎
 * 基于参考文稿的风格,为用户当前写作提供实时润色建议
 */

const { referenceArticleStore } = require('./reference-article-store.cjs');

class WritingPolishEngine {
  constructor() {
    this.activeReferences = []; // 用户选中的参考文稿
    this.currentDraft = ''; // 当前草稿内容
  }

  /**
   * 设置活跃的参考文稿
   * @param {Array<string>} referenceIds - 参考文稿ID列表
   */
  async setActiveReferences(referenceIds) {
    this.activeReferences = [];

    for (const id of referenceIds) {
      try {
        const article = await referenceArticleStore.getArticle(id);
        this.activeReferences.push(article);
      } catch (err) {
        console.error(`加载参考文稿失败: ${id}`, err);
      }
    }

    return this.activeReferences.length;
  }

  /**
   * 更新当前草稿
   * @param {string} content - 草稿内容
   */
  updateDraft(content) {
    this.currentDraft = content;
  }

  /**
   * 生成润色建议
   * @param {Object} options - 选项
   * @returns {Promise<Object>} 润色建议
   */
  async generatePolishSuggestions(options = {}) {
    if (!this.activeReferences.length) {
      return {
        success: false,
        message: '请先选择参考文稿'
      };
    }

    if (!this.currentDraft || !this.currentDraft.trim()) {
      return {
        success: false,
        message: '当前草稿为空'
      };
    }

    // 分析当前草稿
    const draftAnalysis = await this.analyzeDraft(this.currentDraft);

    // 与参考文稿进行风格对比
    const styleComparison = this.compareWithReferences(draftAnalysis);

    // 生成具体的润色建议
    const suggestions = this.generateSuggestions(draftAnalysis, styleComparison);

    // 生成章节续写建议
    const nextSections = this.suggestNextSections(draftAnalysis, styleComparison);

    return {
      success: true,
      draftAnalysis,
      styleComparison,
      suggestions,
      nextSections,
      polishedVersion: await this.generatePolishedVersion(
        this.currentDraft,
        suggestions
      )
    };
  }

  /**
   * 分析草稿
   */
  async analyzeDraft(content) {
    const lines = content.split('\n').filter(line => line.trim());

    return {
      wordCount: content.length,
      lineCount: lines.length,
      avgLineLength: lines.reduce((sum, line) => sum + line.length, 0) / lines.length,
      paragraphs: this.identifyParagraphs(lines),
      tone: this.analyzeTone(content),
      structure: this.analyzeStructure(lines),
      expressions: this.extractExpressions(lines),
      hooks: this.identifyHooks(lines),
      transitions: this.identifyTransitions(lines),
      rhetoricalDevices: this.identifyRhetoricalDevices(lines)
    };
  }

  /**
   * 识别段落
   */
  identifyParagraphs(lines) {
    const paragraphs = [];
    let currentParagraph = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      if (line) {
        currentParagraph.push({ line, index: i });
      } else if (currentParagraph.length > 0) {
        paragraphs.push({
          lines: currentParagraph,
          startIndex: currentParagraph[0].index,
          endIndex: currentParagraph[currentParagraph.length - 1].index
        });
        currentParagraph = [];
      }
    }

    if (currentParagraph.length > 0) {
      paragraphs.push({
        lines: currentParagraph,
        startIndex: currentParagraph[0].index,
        endIndex: currentParagraph[currentParagraph.length - 1].index
      });
    }

    return paragraphs;
  }

  /**
   * 分析语气
   */
  analyzeTone(content) {
    const tones = {
      informative: 0, // 科普型
      casual: 0,      // 轻松型
      serious: 0,     // 严肃型
      humorous: 0     // 幽默型
    };

    // 科普型指标
    if (/为什么|原理|本质|机制|过程|方法|原因/.test(content)) {
      tones.informative += 2;
    }

    // 轻松型指标
    if (/哈哈|哎|嘿|哇|诶|啊|呢|吧|嘛/.test(content)) {
      tones.casual += 2;
    }

    // 严肃型指标
    if (/研究|数据|报告|表明|显示|证明|分析/.test(content)) {
      tones.serious += 2;
    }

    // 幽默型指标
    if (/开玩笑|笑死|绝了|离谱|哈哈|尴尬/.test(content)) {
      tones.humorous += 2;
    }

    const dominantTone = Object.entries(tones)
      .sort((a, b) => b[1] - a[1])[0][0];

    return { tones, dominant: dominantTone };
  }

  /**
   * 分析结构
   */
  analyzeStructure(lines) {
    const structure = {
      hasOpening: false,
      hasBody: false,
      hasClosing: false,
      openingType: null,
      bodyType: null,
      closingType: null
    };

    // 分析开头(前10行)
    const opening = lines.slice(0, Math.min(10, lines.length)).join('\n');
    structure.hasOpening = lines.length > 0;
    structure.openingType = this.detectOpeningType(opening);

    // 分析主体(中间部分)
    if (lines.length > 20) {
      const body = lines.slice(10, -10).join('\n');
      structure.hasBody = true;
      structure.bodyType = this.detectBodyType(body);
    }

    // 分析结尾(后10行)
    if (lines.length > 10) {
      const closing = lines.slice(-Math.min(10, lines.length)).join('\n');
      structure.hasClosing = true;
      structure.closingType = this.detectClosingType(closing);
    }

    return structure;
  }

  detectOpeningType(text) {
    if (text.includes('大家好') || text.includes('各位')) return '问候式';
    if (text.includes('?') || text.includes('吗')) return '提问式';
    if (/曾经|有一次|之前/.test(text)) return '故事式';
    if (/\d+%|\d+人|\d+万/.test(text)) return '数据式';
    return '陈述式';
  }

  detectBodyType(text) {
    if (/第一|第二|首先|其次|然后|最后/.test(text)) return '递进式';
    if (/但是|然而|相反|不过/.test(text)) return '对比式';
    if (/例如|比如|譬如|举例/.test(text)) return '举例式';
    if (/为什么|原因|因为|所以/.test(text)) return '因果式';
    return '平铺式';
  }

  detectClosingType(text) {
    if (text.includes('关注') || text.includes('点赞')) return '引导互动式';
    if (/总之|综上|因此|所以/.test(text)) return '总结式';
    if (text.includes('下次') || text.includes('未来')) return '展望式';
    return '开放式';
  }

  /**
   * 提取表达方式
   */
  extractExpressions(lines) {
    const expressions = {
      questions: [],
      exclamations: [],
      metaphors: [],
      contrasts: [],
      repetitions: []
    };

    lines.forEach((line, index) => {
      // 疑问句
      if (line.includes('?') || /吗|呢|嘛$/.test(line)) {
        expressions.questions.push({ line, index });
      }

      // 感叹句
      if (line.includes('!') || /啊|哇|唉$/.test(line)) {
        expressions.exclamations.push({ line, index });
      }

      // 比喻
      if (/就像|好比|如同|仿佛|犹如/.test(line)) {
        expressions.metaphors.push({ line, index });
      }

      // 对比
      if (/但是|然而|相反|不过|而|可/.test(line)) {
        expressions.contrasts.push({ line, index });
      }
    });

    return expressions;
  }

  /**
   * 识别钩子(吸引注意力的句子)
   */
  identifyHooks(lines) {
    const hooks = [];

    lines.forEach((line, index) => {
      // 开头提问
      if (index < 5 && (line.includes('?') || /吗|呢/.test(line))) {
        hooks.push({ type: '开篇提问', line, index });
      }

      // 反常识
      if (/其实|实际上|事实上|但/.test(line) && /不是|并非|并不/.test(line)) {
        hooks.push({ type: '反常识', line, index });
      }

      // 冲突
      if (/矛盾|冲突|对立|悖论/.test(line)) {
        hooks.push({ type: '制造冲突', line, index });
      }

      // 惊人数据
      if (/\d+%|\d+倍|\d+万|\d+亿/.test(line)) {
        hooks.push({ type: '数据冲击', line, index });
      }
    });

    return hooks;
  }

  /**
   * 识别过渡
   */
  identifyTransitions(lines) {
    const transitions = [];
    const transitionWords = [
      '那么', '所以', '因此', '接下来', '现在',
      '首先', '其次', '然后', '最后', '但是',
      '不过', '然而', '同时', '另外', '此外'
    ];

    lines.forEach((line, index) => {
      for (const word of transitionWords) {
        if (line.includes(word)) {
          transitions.push({
            word,
            line,
            index,
            type: this.classifyTransition(word)
          });
          break;
        }
      }
    });

    return transitions;
  }

  classifyTransition(word) {
    if (['首先', '其次', '然后', '最后'].includes(word)) return '递进';
    if (['但是', '不过', '然而'].includes(word)) return '转折';
    if (['所以', '因此'].includes(word)) return '因果';
    if (['同时', '另外', '此外'].includes(word)) return '并列';
    return '承接';
  }

  /**
   * 识别修辞手法
   */
  identifyRhetoricalDevices(lines) {
    const devices = {
      parallelism: [],  // 排比
      repetition: [],   // 重复
      rhetorical: [],   // 设问
      metaphor: []      // 比喻
    };

    // 简单的排比识别(连续句子结构相似)
    for (let i = 0; i < lines.length - 2; i++) {
      const pattern = this.extractPattern(lines[i]);
      if (pattern &&
          this.extractPattern(lines[i + 1]) === pattern &&
          this.extractPattern(lines[i + 2]) === pattern) {
        devices.parallelism.push({
          startIndex: i,
          endIndex: i + 2,
          lines: [lines[i], lines[i + 1], lines[i + 2]]
        });
      }
    }

    return devices;
  }

  extractPattern(line) {
    // 提取句子的结构模式
    if (line.startsWith('为什么')) return '为什么';
    if (line.startsWith('如果')) return '如果';
    if (line.startsWith('当')) return '当';
    if (line.includes('就')) return '就';
    return null;
  }

  /**
   * 与参考文稿对比
   */
  compareWithReferences(draftAnalysis) {
    const refAnalyses = this.activeReferences.map(ref => ref.analysis);

    // 计算参考文稿的平均特征
    const avgFeatures = this.calculateAverageFeatures(refAnalyses);

    // 对比当前草稿与参考标准
    const comparison = {
      lineLength: {
        draft: draftAnalysis.avgLineLength,
        reference: avgFeatures.avgLineLength,
        diff: draftAnalysis.avgLineLength - avgFeatures.avgLineLength,
        suggestion: this.compareLin eLengthSuggestion(
          draftAnalysis.avgLineLength,
          avgFeatures.avgLineLength
        )
      },
      questionDensity: {
        draft: draftAnalysis.expressions.questions.length / draftAnalysis.lineCount,
        reference: avgFeatures.questionDensity,
        suggestion: this.compareQuestionDensitySuggestion(
          draftAnalysis.expressions.questions.length / draftAnalysis.lineCount,
          avgFeatures.questionDensity
        )
      },
      narrativeStructure: {
        draft: draftAnalysis.structure,
        reference: avgFeatures.narrativeStructure,
        suggestion: this.compareStructureSuggestion(
          draftAnalysis.structure,
          avgFeatures.narrativeStructure
        )
      },
      tone: {
        draft: draftAnalysis.tone,
        reference: avgFeatures.tone,
        suggestion: this.compareToneSuggestion(
          draftAnalysis.tone,
          avgFeatures.tone
        )
      },
      hooks: {
        draft: draftAnalysis.hooks.length,
        reference: avgFeatures.avgHooks,
        suggestion: this.compareHooksSuggestion(
          draftAnalysis.hooks.length,
          avgFeatures.avgHooks
        )
      }
    };

    return comparison;
  }

  /**
   * 计算参考文稿的平均特征
   */
  calculateAverageFeatures(refAnalyses) {
    const n = refAnalyses.length;

    if (n === 0) {
      return this.getDefaultFeatures();
    }

    return {
      avgLineLength: refAnalyses.reduce((sum, a) => sum + a.avgLineLength, 0) / n,
      questionDensity: refAnalyses.reduce((sum, a) => sum + a.questionCount / a.totalLines, 0) / n,
      narrativeStructure: this.mergeNarrativeStructures(refAnalyses),
      tone: this.mergeTones(refAnalyses),
      avgHooks: refAnalyses.reduce((sum, a) => sum + (a.metaphorIndicators?.length || 0) + (a.contrastPatterns?.length || 0), 0) / n
    };
  }

  getDefaultFeatures() {
    return {
      avgLineLength: 20,
      questionDensity: 0.1,
      narrativeStructure: {},
      tone: { dominant: 'informative' },
      avgHooks: 5
    };
  }

  mergeNarrativeStructures(analyses) {
    const merged = {
      hasIntroQuestion: 0,
      hasStorytelling: 0,
      hasDataEvidence: 0,
      hasConclusion: 0
    };

    analyses.forEach(a => {
      if (a.narrativeStructure) {
        Object.keys(merged).forEach(key => {
          if (a.narrativeStructure[key]) merged[key]++;
        });
      }
    });

    // 转换为百分比
    const n = analyses.length;
    Object.keys(merged).forEach(key => {
      merged[key] = merged[key] / n;
    });

    return merged;
  }

  mergeTones(analyses) {
    const toneCount = {};

    analyses.forEach(a => {
      if (a.openingStyle?.type) {
        toneCount[a.openingStyle.type] = (toneCount[a.openingStyle.type] || 0) + 1;
      }
    });

    const dominant = Object.entries(toneCount)
      .sort((a, b) => b[1] - a[1])[0]?.[0] || 'informative';

    return { dominant, distribution: toneCount };
  }

  compareLineLengthSuggestion(draft, reference) {
    const diff = draft - reference;

    if (Math.abs(diff) < 5) {
      return '句子长度适中,符合参考文稿风格';
    } else if (diff > 0) {
      return `句子偏长(平均${draft.toFixed(1)}字),参考文稿平均${reference.toFixed(1)}字。建议适当拆分长句,增强节奏感。`;
    } else {
      return `句子偏短(平均${draft.toFixed(1)}字),参考文稿平均${reference.toFixed(1)}字。可以适当合并或扩展,增加信息密度。`;
    }
  }

  compareQuestionDensitySuggestion(draft, reference) {
    const diff = draft - reference;

    if (Math.abs(diff) < 0.05) {
      return '提问频率恰当,能有效引导读者思考';
    } else if (diff < 0) {
      return `提问较少(${(draft * 100).toFixed(1)}%),参考文稿约${(reference * 100).toFixed(1)}%。增加互动性提问可以提升参与感。`;
    } else {
      return `提问较多(${(draft * 100).toFixed(1)}%),可能显得过于破碎。参考文稿约${(reference * 100).toFixed(1)}%。`;
    }
  }

  compareStructureSuggestion(draft, reference) {
    const suggestions = [];

    if (!draft.hasOpening && reference.hasIntroQuestion > 0.5) {
      suggestions.push('建议添加开篇提问,快速抓住读者注意力');
    }

    if (!draft.hasClosing && reference.hasConclusion > 0.5) {
      suggestions.push('建议添加总结段落,让文章更完整');
    }

    return suggestions.length > 0 ? suggestions.join('; ') : '结构完整,符合参考风格';
  }

  compareToneSuggestion(draft, reference) {
    if (draft.dominant === reference.dominant) {
      return `语气风格匹配,都是${draft.dominant}型`;
    }

    return `当前${draft.dominant}型,参考文稿${reference.dominant}型。可以考虑调整语气以匹配目标风格。`;
  }

  compareHooksSuggestion(draft, reference) {
    if (draft < reference * 0.5) {
      return `吸引力元素较少(${draft}个),参考文稿平均${reference.toFixed(1)}个。建议增加提问、对比、数据等亮点。`;
    }

    return `吸引力元素充足(${draft}个)`;
  }

  /**
   * 生成润色建议
   */
  generateSuggestions(draftAnalysis, styleComparison) {
    const suggestions = {
      overall: [],      // 整体建议
      bySection: [],    // 分段建议
      expressions: [],  // 表达方式建议
      structure: []     // 结构建议
    };

    // 整体建议
    Object.entries(styleComparison).forEach(([aspect, data]) => {
      if (data.suggestion && data.suggestion !== '符合参考风格') {
        suggestions.overall.push({
          aspect,
          priority: this.calculatePriority(aspect, data),
          suggestion: data.suggestion,
          data
        });
      }
    });

    // 分段建议
    draftAnalysis.paragraphs.forEach((para, index) => {
      const paraText = para.lines.map(l => l.line).join('\n');
      const paraSuggestions = this.analyzeParagraph(paraText, index);

      if (paraSuggestions.length > 0) {
        suggestions.bySection.push({
          paragraphIndex: index,
          startLine: para.startIndex,
          endLine: para.endIndex,
          suggestions: paraSuggestions
        });
      }
    });

    // 表达方式建议
    suggestions.expressions = this.generateExpressionSuggestions(draftAnalysis);

    // 结构建议
    suggestions.structure = this.generateStructureSuggestions(
      draftAnalysis,
      styleComparison
    );

    return suggestions;
  }

  calculatePriority(aspect, data) {
    // 根据差异大小和重要性计算优先级
    const weights = {
      lineLength: 2,
      questionDensity: 3,
      narrativeStructure: 5,
      tone: 4,
      hooks: 4
    };

    return weights[aspect] || 1;
  }

  /**
   * 分析单个段落
   */
  analyzeParagraph(text, index) {
    const suggestions = [];

    // 开头段落的特殊建议
    if (index === 0) {
      if (!text.includes('?') && !text.includes('吗')) {
        suggestions.push({
          type: '开篇优化',
          content: '考虑用问题开场,快速吸引注意力',
          example: '例如:"你是否想过..."、"为什么会..."'
        });
      }
    }

    // 段落过长
    if (text.length > 200) {
      suggestions.push({
        type: '段落长度',
        content: '段落较长,建议拆分为2-3个小段',
        reason: '短段落更易阅读,节奏更明快'
      });
    }

    // 缺少过渡
    if (index > 0 && !this.hasTransition(text)) {
      suggestions.push({
        type: '逻辑衔接',
        content: '建议添加过渡词,使段落间衔接更自然',
        examples: ['那么', '接下来', '但是', '因此']
      });
    }

    return suggestions;
  }

  hasTransition(text) {
    const transitions = ['那么', '所以', '因此', '接下来', '但是', '不过', '然而', '同时'];
    return transitions.some(t => text.includes(t));
  }

  /**
   * 生成表达方式建议
   */
  generateExpressionSuggestions(draftAnalysis) {
    const suggestions = [];

    // 参考文稿的常用表达
    const refExpressions = this.extractReferenceExpressions();

    // 比喻太少
    if (draftAnalysis.expressions.metaphors.length < 2) {
      suggestions.push({
        type: '修辞手法',
        content: '增加比喻可以让抽象概念更易理解',
        referenceExamples: refExpressions.metaphors.slice(0, 3)
      });
    }

    // 对比太少
    if (draftAnalysis.expressions.contrasts.length < 3) {
      suggestions.push({
        type: '对比手法',
        content: '对比能突出重点,增强说服力',
        referenceExamples: refExpressions.contrasts.slice(0, 3)
      });
    }

    return suggestions;
  }

  extractReferenceExpressions() {
    const expressions = {
      metaphors: [],
      contrasts: [],
      questions: []
    };

    this.activeReferences.forEach(ref => {
      if (ref.analysis.metaphorIndicators) {
        expressions.metaphors.push(...ref.analysis.metaphorIndicators);
      }
      if (ref.analysis.contrastPatterns) {
        expressions.contrasts.push(...ref.analysis.contrastPatterns);
      }
    });

    return expressions;
  }

  /**
   * 生成结构建议
   */
  generateStructureSuggestions(draftAnalysis, styleComparison) {
    const suggestions = [];

    // 开头建议
    if (draftAnalysis.structure.openingType === '陈述式') {
      suggestions.push({
        type: '开头优化',
        priority: 'high',
        content: '当前开头较为平淡,建议参考以下方式:',
        options: [
          { type: '提问式', example: '你有没有想过,为什么...?' },
          { type: '故事式', example: '有一次,我遇到了...' },
          { type: '数据式', example: '调查显示,90%的人都...' }
        ],
        referenceStyle: styleComparison.tone.reference.dominant
      });
    }

    // 主体建议
    if (!draftAnalysis.structure.hasBody) {
      suggestions.push({
        type: '主体扩展',
        priority: 'high',
        content: '文章主体较薄弱,建议补充:',
        elements: [
          '具体案例或数据支撑',
          '多角度分析',
          '对比论证',
          '引用权威观点'
        ]
      });
    }

    // 结尾建议
    if (!draftAnalysis.structure.hasClosing) {
      suggestions.push({
        type: '结尾优化',
        priority: 'medium',
        content: '建议添加结尾段落:',
        options: [
          { type: '总结式', example: '综上所述,...' },
          { type: '引导式', example: '如果觉得有用,欢迎...' },
          { type: '展望式', example: '下次我们来聊聊...' }
        ]
      });
    }

    return suggestions;
  }

  /**
   * 建议下一章节
   */
  suggestNextSections(draftAnalysis, styleComparison) {
    const suggestions = [];

    // 分析当前写到哪里了
    const currentStage = this.identifyCurrentStage(draftAnalysis);

    // 基于参考文稿的典型结构,建议接下来的章节
    const nextStages = this.getNextStages(currentStage);

    nextStages.forEach(stage => {
      const examples = this.findReferenceExamples(stage);

      suggestions.push({
        stage: stage.name,
        description: stage.description,
        writingApproach: stage.approach,
        referenceExamples: examples,
        keyPoints: stage.keyPoints,
        transitions: stage.transitions
      });
    });

    return suggestions;
  }

  identifyCurrentStage(draftAnalysis) {
    const { structure, paragraphs } = draftAnalysis;

    if (paragraphs.length <= 2) return 'opening';
    if (!structure.hasBody) return 'early-body';
    if (!structure.hasClosing) return 'mid-body';
    return 'closing';
  }

  getNextStages(currentStage) {
    const stageMap = {
      'opening': [
        {
          name: '问题展开',
          description: '深入阐述开头提出的问题',
          approach: '用具体案例或数据说明问题的普遍性和重要性',
          keyPoints: ['举出1-2个生动案例', '用数据佐证', '引起共鸣'],
          transitions: ['那么', '究竟是怎么回事呢', '让我们来看看']
        },
        {
          name: '背景铺垫',
          description: '提供必要的背景知识',
          approach: '简明扼要地介绍相关背景,为后续展开做准备',
          keyPoints: ['只讲必要信息', '避免过度学术', '保持趣味性'],
          transitions: ['首先', '在讲这个之前', '我们需要知道']
        }
      ],
      'early-body': [
        {
          name: '核心内容展开',
          description: '深入讲解核心观点或机制',
          approach: '层层递进,用类比、图解等方式帮助理解',
          keyPoints: ['逻辑清晰', '每段一个要点', '多用比喻'],
          transitions: ['接下来', '那么', '这是因为']
        },
        {
          name: '对比论证',
          description: '通过对比强化观点',
          approach: '对比常见误解vs真相,或旧方法vs新方法',
          keyPoints: ['对比鲜明', '突出差异', '加深印象'],
          transitions: ['但是', '相反', '实际上']
        }
      ],
      'mid-body': [
        {
          name: '深度分析',
          description: '进一步挖掘深层原因或影响',
          approach: '提供更多维度的思考,增加内容深度',
          keyPoints: ['多角度分析', '引用权威', '数据支撑'],
          transitions: ['更重要的是', '不仅如此', '深入来看']
        },
        {
          name: '总结过渡',
          description: '为结尾做准备,开始收束',
          approach: '简要回顾要点,引出结论',
          keyPoints: ['承上启下', '简洁有力', '引向结尾'],
          transitions: ['所以', '因此', '综合来看']
        }
      ],
      'closing': [
        {
          name: '总结升华',
          description: '提炼核心观点,升华主题',
          approach: '用一两句话概括全文精髓',
          keyPoints: ['简洁有力', '点题', '留下印象'],
          transitions: ['总之', '归根结底', '说到底']
        },
        {
          name: '行动号召',
          description: '引导读者互动或采取行动',
          approach: '鼓励点赞、关注、评论或实践',
          keyPoints: ['自然过渡', '不要生硬', '真诚邀请'],
          transitions: ['如果觉得有用', '最后', '期待']
        }
      ]
    };

    return stageMap[currentStage] || [];
  }

  findReferenceExamples(stage) {
    const examples = [];

    // 从参考文稿中找到相应阶段的示例
    this.activeReferences.forEach(ref => {
      const lines = ref.content.split('\n').filter(l => l.trim());

      // 根据stage类型匹配相应的段落
      // 这里简化处理,实际可以更精准
      if (stage.name.includes('问题')) {
        const questions = lines.filter(l => l.includes('?') || l.includes('吗'));
        if (questions.length > 0) {
          examples.push({
            source: ref.title,
            example: questions[0]
          });
        }
      }
    });

    return examples.slice(0, 2); // 最多返回2个例子
  }

  /**
   * 生成润色后的版本
   */
  async generatePolishedVersion(original, suggestions) {
    // 这里需要接入AI来生成润色版本
    // 暂时返回原文,实际应该调用AI服务

    return {
      content: original,
      changes: [],
      note: '润色版本需要AI服务支持,当前返回原文'
    };
  }
}

const writingPolishEngine = new WritingPolishEngine();

module.exports = { writingPolishEngine, WritingPolishEngine };
