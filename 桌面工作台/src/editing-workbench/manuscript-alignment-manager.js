/**
 * 文稿对照管理器 - 左右对照内容承载系统
 *
 * 功能：
 * 1. 左侧显示原始文稿（文稿写作助手的内容）
 * 2. 右侧显示实际口播识别的文稿
 * 3. AI自动匹配内容承载关系
 * 4. 用户手动调整承载目标
 * 5. 处理多念/少念/自由发挥的情况
 */

class ManuscriptAlignmentManager {
  constructor(editingWorkbench) {
    this.workbench = editingWorkbench;
    this.originalManuscript = null; // 原始文稿（文稿写作助手）
    this.spokenManuscript = null; // 实际口播文稿
    this.alignmentMap = []; // 承载映射关系
    this.unmatchedOriginal = []; // 未匹配的原始内容
    this.unmatchedSpoken = []; // 未匹配的口播内容

    this.initializeUI();
  }

  /**
   * 初始化对照界面
   */
  initializeUI() {
    const alignmentPanel = document.createElement('div');
    alignmentPanel.className = 'manuscript-alignment-panel hidden';
    alignmentPanel.id = 'manuscriptAlignmentPanel';

    alignmentPanel.innerHTML = `
      <div class="alignment-header">
        <h2>📋 文稿对照与内容承载</h2>
        <button class="btn-icon" id="btnCloseAlignment">
          <span>✖</span>
        </button>
      </div>

      <div class="alignment-toolbar">
        <button class="btn-primary" id="btnAutoAlign">
          <span>🤖</span>
          <span>AI自动匹配</span>
        </button>
        <button class="btn-secondary" id="btnManualAlign">
          <span>✏️</span>
          <span>手动调整</span>
        </button>
        <button class="btn-primary" id="btnConfirmAlignment">
          <span>✅</span>
          <span>确认并应用</span>
        </button>
        <div class="alignment-stats">
          <span>匹配: <strong id="matchedCount">0</strong></span>
          <span>未匹配: <strong id="unmatchedCount">0</strong></span>
          <span>置信度: <strong id="avgConfidence">0%</strong></span>
        </div>
      </div>

      <div class="alignment-content">
        <!-- 左侧：原始文稿 -->
        <div class="alignment-column original-column">
          <div class="column-header">
            <h3>原始文稿（文稿写作助手）</h3>
            <button class="btn-icon" id="btnLoadOriginal">
              <span>📂</span>
            </button>
          </div>
          <div class="manuscript-units" id="originalUnits">
            <div class="empty-state">
              <span class="icon">📄</span>
              <p>点击上方按钮加载原始文稿</p>
            </div>
          </div>
        </div>

        <!-- 中间：映射指示器 -->
        <div class="alignment-indicators" id="alignmentIndicators">
          <svg class="mapping-svg" id="mappingSvg"></svg>
        </div>

        <!-- 右侧：口播文稿 -->
        <div class="alignment-column spoken-column">
          <div class="column-header">
            <h3>实际口播文稿（识别结果）</h3>
            <button class="btn-icon" id="btnRegenerate">
              <span>🔄</span>
            </button>
          </div>
          <div class="manuscript-units" id="spokenUnits">
            <div class="empty-state">
              <span class="icon">🎙️</span>
              <p>等待语音识别...</p>
            </div>
          </div>
        </div>
      </div>

      <div class="alignment-footer">
        <div class="unmatch ed-sections">
          <details>
            <summary>未匹配的原始内容 (<span id="unmatchedOriginalCount">0</span>)</summary>
            <div id="unmatchedOriginalList" class="unmatched-list"></div>
          </details>
          <details>
            <summary>未匹配的口播内容 (<span id="unmatchedSpokenCount">0</span>)</summary>
            <div id="unmatchedSpokenList" class="unmatched-list"></div>
          </details>
        </div>
      </div>
    `;

    document.body.appendChild(alignmentPanel);

    this.bindEvents();
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // 关闭面板
    document.getElementById('btnCloseAlignment').addEventListener('click', () => {
      this.closePanel();
    });

    // 加载原始文稿
    document.getElementById('btnLoadOriginal').addEventListener('click', () => {
      this.loadOriginalManuscript();
    });

    // AI自动匹配
    document.getElementById('btnAutoAlign').addEventListener('click', () => {
      this.performAutoAlignment();
    });

    // 确认并应用
    document.getElementById('btnConfirmAlignment').addEventListener('click', () => {
      this.confirmAlignment();
    });
  }

  /**
   * 打开对照面板
   */
  async openPanel() {
    const panel = document.getElementById('manuscriptAlignmentPanel');
    panel.classList.remove('hidden');

    // 自动生成口播文稿（基于FunASR识别）
    await this.generateSpokenManuscript();
  }

  /**
   * 关闭面板
   */
  closePanel() {
    const panel = document.getElementById('manuscriptAlignmentPanel');
    panel.classList.add('hidden');
  }

  /**
   * 加载原始文稿（从文稿写作助手）
   */
  async loadOriginalManuscript() {
    try {
      // 尝试从文稿写作助手加载
      const response = await window.electronAPI.loadManuscript();

      if (response.success && response.data) {
        this.originalManuscript = response.data;
        this.renderOriginalUnits();
        this.workbench.updateStatus('原始文稿已加载');
      } else {
        // 演示模式：使用模拟数据
        this.loadDemoOriginalManuscript();
      }
    } catch (error) {
      console.error('加载原始文稿失败:', error);
      this.loadDemoOriginalManuscript();
    }
  }

  /**
   * 加载演示用的原始文稿
   */
  loadDemoOriginalManuscript() {
    this.originalManuscript = {
      units: [
        {
          id: 'unit_1',
          text: 'QQ微信什么时候会被取代吗？',
          content: {
            thoughts: ['这是一个值得深思的问题'],
            resources: [],
            images: [],
          },
          matched: false,
        },
        {
          id: 'unit_2',
          text: '这个男人叫做马化腾，他曾经是我的偶像。',
          content: {
            thoughts: ['马化腾创建了腾讯帝国', '但现在对他有了新的认识'],
            resources: [
              { title: '马化腾简介', url: 'https://example.com/ma' }
            ],
            images: ['image_ma_huateng.jpg'],
          },
          matched: false,
        },
        {
          id: 'unit_3',
          text: '他创建的产品改变了中国人的沟通方式。',
          content: {
            thoughts: ['QQ和微信的影响力'],
            resources: [],
            images: [],
          },
          matched: false,
        },
      ],
    };

    this.renderOriginalUnits();
    this.workbench.updateStatus('已加载演示文稿');
  }

  /**
   * 渲染原始文稿单元
   */
  renderOriginalUnits() {
    const container = document.getElementById('originalUnits');
    container.innerHTML = '';

    this.originalManuscript.units.forEach(unit => {
      const unitElement = this.createUnitElement(unit, 'original');
      container.appendChild(unitElement);
    });
  }

  /**
   * 生成口播文稿（基于FunASR识别结果）
   */
  async generateSpokenManuscript() {
    if (!this.workbench.project.asrResult) {
      alert('请先进行语音识别');
      return;
    }

    const asrResult = this.workbench.project.asrResult;

    // 将ASR结果转换为单元
    this.spokenManuscript = {
      units: this.segmentSpokenText(asrResult.text, asrResult.timestamps),
    };

    this.renderSpokenUnits();
  }

  /**
   * 分割口播文本为单元
   */
  segmentSpokenText(text, timestamps) {
    const units = [];

    // 按句子分割
    const sentences = text.split(/([。！？\.!\?])/);
    let currentTime = 0;

    sentences.forEach((sentence, index) => {
      if (sentence.trim().length > 0 && !/^[。！？\.!\?]$/.test(sentence)) {
        units.push({
          id: `spoken_${index}`,
          text: sentence.trim(),
          startTime: currentTime,
          endTime: currentTime + 3, // 估算
          matched: false,
          targetUnit: null, // 映射到的原始单元ID
        });
        currentTime += 3;
      }
    });

    return units;
  }

  /**
   * 渲染口播文稿单元
   */
  renderSpokenUnits() {
    const container = document.getElementById('spokenUnits');
    container.innerHTML = '';

    this.spokenManuscript.units.forEach(unit => {
      const unitElement = this.createUnitElement(unit, 'spoken');
      container.appendChild(unitElement);
    });
  }

  /**
   * 创建单元元素
   */
  createUnitElement(unit, type) {
    const div = document.createElement('div');
    div.className = `manuscript-unit ${type}-unit`;
    div.dataset.unitId = unit.id;
    div.dataset.unitType = type;

    // 匹配状态
    if (unit.matched) {
      div.classList.add('matched');
    }

    const hasContent = type === 'original' && unit.content && (
      unit.content.thoughts.length > 0 ||
      unit.content.resources.length > 0 ||
      unit.content.images.length > 0
    );

    div.innerHTML = `
      <div class="unit-header">
        <span class="unit-id">#${unit.id}</span>
        ${hasContent ? '<span class="content-indicator" title="包含附加内容">📎</span>' : ''}
        ${unit.matched ? '<span class="match-indicator">✅</span>' : ''}
      </div>
      <div class="unit-text">${unit.text}</div>
      ${hasContent ? this.renderUnitContent(unit.content) : ''}
      ${type === 'spoken' && unit.startTime !== undefined ? `
        <div class="unit-time">
          ${this.formatTime(unit.startTime)} - ${this.formatTime(unit.endTime)}
        </div>
      ` : ''}
    `;

    // 点击选择
    div.addEventListener('click', () => {
      this.selectUnit(unit, type);
    });

    return div;
  }

  /**
   * 渲染单元附加内容
   */
  renderUnitContent(content) {
    let html = '<div class="unit-content">';

    if (content.thoughts && content.thoughts.length > 0) {
      html += '<div class="content-section"><strong>💭 想法:</strong><ul>';
      content.thoughts.forEach(thought => {
        html += `<li>${thought}</li>`;
      });
      html += '</ul></div>';
    }

    if (content.resources && content.resources.length > 0) {
      html += '<div class="content-section"><strong>🔗 资料:</strong><ul>';
      content.resources.forEach(res => {
        html += `<li><a href="${res.url}" target="_blank">${res.title}</a></li>`;
      });
      html += '</ul></div>';
    }

    if (content.images && content.images.length > 0) {
      html += '<div class="content-section"><strong>🖼️ 图片:</strong><ul>';
      content.images.forEach(img => {
        html += `<li>${img}</li>`;
      });
      html += '</ul></div>';
    }

    html += '</div>';
    return html;
  }

  /**
   * 执行AI自动对齐匹配
   */
  async performAutoAlignment() {
    if (!this.originalManuscript || !this.spokenManuscript) {
      alert('请先加载原始文稿和生成口播文稿');
      return;
    }

    this.workbench.updateStatus('AI正在分析文稿差异...');

    try {
      // 调用AI进行文本匹配
      const alignmentResult = await this.callAIForAlignment();

      // 应用匹配结果
      this.applyAlignmentResult(alignmentResult);

      // 更新UI
      this.renderMappingLines();
      this.updateStatistics();

      this.workbench.updateStatus('AI匹配完成');
    } catch (error) {
      console.error('AI匹配失败:', error);
      alert('AI匹配失败: ' + error.message);
    }
  }

  /**
   * 调用AI进行对齐分析
   */
  async callAIForAlignment() {
    const config = this.workbench.aiProcessor.config;

    const prompt = `
你是一个文稿对照分析助手。用户录制口播时，可能会：
1. 完全按照文稿念
2. 多念或少念几个字
3. 完全自由发挥一段

请分析原始文稿和实际口播的对应关系，找出哪些口播内容应该承载哪些原始文稿的附加信息（想法、资料、图片）。

原始文稿:
${JSON.stringify(this.originalManuscript.units.map(u => ({ id: u.id, text: u.text })), null, 2)}

实际口播:
${JSON.stringify(this.spokenManuscript.units.map(u => ({ id: u.id, text: u.text })), null, 2)}

请返回JSON格式的匹配结果:
{
  "mappings": [
    {
      "originalId": "原始单元ID",
      "spokenId": "口播单元ID",
      "confidence": 0.95,
      "reason": "匹配原因"
    }
  ],
  "unmatchedOriginal": ["未匹配的原始单元ID"],
  "unmatchedSpoken": ["未匹配的口播单元ID", "可能是自由发挥"],
  "suggestions": [
    {
      "type": "merge|split|manual",
      "message": "建议信息"
    }
  ]
}
`;

    const response = await fetch(config.apiEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 4000,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`AI API错误: ${response.statusText}`);
    }

    const data = await response.json();
    const resultText = data.content[0].text;

    // 提取JSON
    const jsonMatch = resultText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('AI返回格式错误');
    }

    return JSON.parse(jsonMatch[0]);
  }

  /**
   * 应用对齐结果
   */
  applyAlignmentResult(result) {
    this.alignmentMap = result.mappings || [];
    this.unmatchedOriginal = result.unmatchedOriginal || [];
    this.unmatchedSpoken = result.unmatchedSpoken || [];

    // 标记已匹配的单元
    this.alignmentMap.forEach(mapping => {
      const origUnit = this.originalManuscript.units.find(u => u.id === mapping.originalId);
      const spokenUnit = this.spokenManuscript.units.find(u => u.id === mapping.spokenId);

      if (origUnit) origUnit.matched = true;
      if (spokenUnit) {
        spokenUnit.matched = true;
        spokenUnit.targetUnit = mapping.originalId;
      }
    });

    // 重新渲染
    this.renderOriginalUnits();
    this.renderSpokenUnits();
  }

  /**
   * 绘制映射连线
   */
  renderMappingLines() {
    const svg = document.getElementById('mappingSvg');
    svg.innerHTML = '';

    this.alignmentMap.forEach(mapping => {
      const origElement = document.querySelector(
        `.original-unit[data-unit-id="${mapping.originalId}"]`
      );
      const spokenElement = document.querySelector(
        `.spoken-unit[data-unit-id="${mapping.spokenId}"]`
      );

      if (origElement && spokenElement) {
        this.drawConnectingLine(svg, origElement, spokenElement, mapping.confidence);
      }
    });
  }

  /**
   * 绘制连接线
   */
  drawConnectingLine(svg, fromElement, toElement, confidence) {
    const svgRect = svg.getBoundingClientRect();
    const fromRect = fromElement.getBoundingClientRect();
    const toRect = toElement.getBoundingClientRect();

    const x1 = fromRect.right - svgRect.left;
    const y1 = fromRect.top + fromRect.height / 2 - svgRect.top;
    const x2 = toRect.left - svgRect.left;
    const y2 = toRect.top + toRect.height / 2 - svgRect.top;

    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    line.setAttribute('stroke', this.getConfidenceColor(confidence));
    line.setAttribute('stroke-width', '2');
    line.setAttribute('opacity', confidence);

    svg.appendChild(line);
  }

  /**
   * 根据置信度获取颜色
   */
  getConfidenceColor(confidence) {
    if (confidence >= 0.9) return '#4CAF50'; // 绿色
    if (confidence >= 0.7) return '#FFC107'; // 黄色
    return '#FF5722'; // 红色
  }

  /**
   * 更新统计信息
   */
  updateStatistics() {
    const matched = this.alignmentMap.length;
    const unmatched = this.unmatchedOriginal.length + this.unmatchedSpoken.length;
    const avgConf = this.alignmentMap.reduce((sum, m) => sum + m.confidence, 0) / matched || 0;

    document.getElementById('matchedCount').textContent = matched;
    document.getElementById('unmatchedCount').textContent = unmatched;
    document.getElementById('avgConfidence').textContent = `${(avgConf * 100).toFixed(0)}%`;

    document.getElementById('unmatchedOriginalCount').textContent = this.unmatchedOriginal.length;
    document.getElementById('unmatchedSpokenCount').textContent = this.unmatchedSpoken.length;
  }

  /**
   * 确认并应用对齐
   */
  async confirmAlignment() {
    if (this.unmatchedOriginal.length > 0 || this.unmatchedSpoken.length > 0) {
      const message = `
        还有未匹配的内容：
        - 原始文稿: ${this.unmatchedOriginal.length} 个
        - 口播文稿: ${this.unmatchedSpoken.length} 个

        是否仍要继续？未匹配的内容将丢失。
      `;

      if (!confirm(message)) {
        return;
      }
    }

    // 生成新的文稿（承载了原始内容）
    const newManuscript = this.generateAlignedManuscript();

    // 保存到项目
    this.workbench.project.alignedManuscript = newManuscript;

    // 更新文稿写作助手（如果可用）
    try {
      await window.electronAPI.updateManuscript(newManuscript);
    } catch (error) {
      console.error('更新文稿失败:', error);
    }

    // 完全解锁剪辑台功能
    this.workbench.unlockFullFeatures();

    this.workbench.updateStatus('文稿对齐完成！所有功能已解锁');
    this.closePanel();

    alert('✅ 文稿对齐完成！\n\n现在可以使用完整的剪辑功能：\n- 单元管理\n- 原子化技能\n- 动画渲染');
  }

  /**
   * 生成对齐后的文稿
   */
  generateAlignedManuscript() {
    const alignedUnits = [];

    this.spokenManuscript.units.forEach(spokenUnit => {
      const mapping = this.alignmentMap.find(m => m.spokenId === spokenUnit.id);

      if (mapping) {
        // 找到原始单元，承载其内容
        const origUnit = this.originalManuscript.units.find(
          u => u.id === mapping.originalId
        );

        alignedUnits.push({
          id: spokenUnit.id,
          text: spokenUnit.text,
          startTime: spokenUnit.startTime,
          endTime: spokenUnit.endTime,
          content: origUnit ? origUnit.content : {},
          inheritedFrom: mapping.originalId,
        });
      } else {
        // 未匹配的口播内容（可能是自由发挥）
        alignedUnits.push({
          id: spokenUnit.id,
          text: spokenUnit.text,
          startTime: spokenUnit.startTime,
          endTime: spokenUnit.endTime,
          content: {},
          isFreeForm: true,
        });
      }
    });

    return {
      units: alignedUnits,
      alignedAt: Date.now(),
      originalUnitsCount: this.originalManuscript.units.length,
      spokenUnitsCount: this.spokenManuscript.units.length,
      matchedCount: this.alignmentMap.length,
    };
  }

  /**
   * 选择单元（用于手动匹配）
   */
  selectUnit(unit, type) {
    // TODO: 实现手动匹配功能
    console.log('选择单元:', unit, type);
  }

  /**
   * 格式化时间
   */
  formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = (seconds % 60).toFixed(1);
    return `${mins}:${secs.padStart(4, '0')}`;
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ManuscriptAlignmentManager;
}
