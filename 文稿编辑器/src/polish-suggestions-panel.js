/**
 * 润色建议面板
 * 显示实时的润色建议和改进方向
 */

class PolishSuggestionsPanel {
  constructor() {
    this.containerElement = null;
    this.currentSuggestions = null;
    this.draftContent = '';
    this.autoUpdateTimer = null;
  }

  /**
   * 初始化面板
   */
  initialize(containerSelector) {
    this.containerElement = document.querySelector(containerSelector);

    if (!this.containerElement) {
      console.error(`找不到容器: ${containerSelector}`);
      return;
    }

    this.render();
    this.bindEvents();

    // 监听参考文稿应用事件
    window.addEventListener('references-applied', () => {
      this.onReferencesApplied();
    });
  }

  /**
   * 渲染面板
   */
  render() {
    this.containerElement.innerHTML = `
      <div class="polish-panel">
        <!-- 头部 -->
        <div class="panel-header">
          <h3>润色与检查</h3>
          <div class="header-actions">
            <button class="btn-icon" id="btn-refresh-suggestions" title="刷新建议">
              <span>🔄</span>
            </button>
            <button class="btn-toggle" id="btn-toggle-auto-update">
              <span>自动更新</span>
              <input type="checkbox" id="auto-update-checkbox" checked />
            </button>
          </div>
        </div>

        <!-- 状态栏 -->
        <div class="status-bar" id="polish-status">
          <div class="status-item">
            <span class="label">参考文稿:</span>
            <span class="value" id="ref-count">未选择</span>
          </div>
          <div class="status-item">
            <span class="label">当前字数:</span>
            <span class="value" id="draft-word-count">0</span>
          </div>
          <div class="status-item">
            <span class="label">状态:</span>
            <span class="value" id="analysis-status">待分析</span>
          </div>
        </div>

        <!-- 主体内容 -->
        <div class="panel-body" id="suggestions-container">
          <div class="empty-state">
            <p>选择参考文稿并开始写作</p>
            <p class="hint">系统将实时提供润色建议</p>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // 刷新建议
    document.getElementById('btn-refresh-suggestions')?.addEventListener('click', () => {
      this.refreshSuggestions();
    });

    // 自动更新开关
    document.getElementById('auto-update-checkbox')?.addEventListener('change', (e) => {
      this.toggleAutoUpdate(e.target.checked);
    });
  }

  /**
   * 当参考文稿被应用时
   */
  onReferencesApplied() {
    this.updateReferenceCount();
    this.refreshSuggestions();
  }

  /**
   * 更新参考文稿数量显示
   */
  async updateReferenceCount() {
    // 这里可以查询当前应用了多少篇参考文稿
    // 暂时显示为"已应用"
    const countElement = document.getElementById('ref-count');
    if (countElement) {
      countElement.textContent = '已应用';
      countElement.style.color = 'var(--success-color, #4caf50)';
    }
  }

  /**
   * 更新草稿内容
   */
  updateDraft(content) {
    this.draftContent = content;

    // 更新字数显示
    const wordCountElement = document.getElementById('draft-word-count');
    if (wordCountElement) {
      wordCountElement.textContent = content.length;
    }

    // 如果开启了自动更新,触发分析
    const autoUpdate = document.getElementById('auto-update-checkbox')?.checked;
    if (autoUpdate) {
      this.scheduleAutoUpdate();
    }
  }

  /**
   * 计划自动更新(防抖)
   */
  scheduleAutoUpdate() {
    clearTimeout(this.autoUpdateTimer);

    this.autoUpdateTimer = setTimeout(() => {
      this.refreshSuggestions();
    }, 2000); // 2秒无输入后触发
  }

  /**
   * 切换自动更新
   */
  toggleAutoUpdate(enabled) {
    if (enabled) {
      this.scheduleAutoUpdate();
    } else {
      clearTimeout(this.autoUpdateTimer);
    }
  }

  /**
   * 刷新建议
   */
  async refreshSuggestions() {
    if (!this.draftContent || !this.draftContent.trim()) {
      this.showEmptyState('草稿为空');
      return;
    }

    this.showLoading();

    try {
      // 更新草稿到后端
      await window.electronAPI.invoke('polish:update-draft', {
        content: this.draftContent
      });

      // 生成建议
      const result = await window.electronAPI.invoke('polish:generate-suggestions');

      if (result.success) {
        this.currentSuggestions = result;
        this.renderSuggestions();
      } else {
        this.showError(result.message || '生成建议失败');
      }
    } catch (error) {
      console.error('刷新建议出错:', error);
      this.showError('生成建议出错');
    }
  }

  /**
   * 显示加载状态
   */
  showLoading() {
    const statusElement = document.getElementById('analysis-status');
    if (statusElement) {
      statusElement.textContent = '分析中...';
      statusElement.style.color = 'var(--primary-color, #2196f3)';
    }

    const container = document.getElementById('suggestions-container');
    if (container) {
      container.innerHTML = `
        <div class="loading-state">
          <div class="spinner"></div>
          <p>正在分析文稿...</p>
        </div>
      `;
    }
  }

  /**
   * 显示空状态
   */
  showEmptyState(message) {
    const statusElement = document.getElementById('analysis-status');
    if (statusElement) {
      statusElement.textContent = '待分析';
      statusElement.style.color = '';
    }

    const container = document.getElementById('suggestions-container');
    if (container) {
      container.innerHTML = `
        <div class="empty-state">
          <p>${this.escapeHtml(message)}</p>
        </div>
      `;
    }
  }

  /**
   * 显示错误
   */
  showError(message) {
    const statusElement = document.getElementById('analysis-status');
    if (statusElement) {
      statusElement.textContent = '分析失败';
      statusElement.style.color = 'var(--error-color, #f44336)';
    }

    const container = document.getElementById('suggestions-container');
    if (container) {
      container.innerHTML = `
        <div class="error-state">
          <p>❌ ${this.escapeHtml(message)}</p>
          <button class="btn-secondary" onclick="polishPanel.refreshSuggestions()">
            重试
          </button>
        </div>
      `;
    }
  }

  /**
   * 渲染建议
   */
  renderSuggestions() {
    const statusElement = document.getElementById('analysis-status');
    if (statusElement) {
      statusElement.textContent = '已分析';
      statusElement.style.color = 'var(--success-color, #4caf50)';
    }

    const container = document.getElementById('suggestions-container');
    if (!container || !this.currentSuggestions) return;

    const { suggestions, styleComparison, nextSections, draftAnalysis } = this.currentSuggestions;

    container.innerHTML = `
      <!-- Tab导航 -->
      <div class="suggestions-tabs">
        <button class="tab-btn active" data-tab="overall">整体建议</button>
        <button class="tab-btn" data-tab="sections">分段建议</button>
        <button class="tab-btn" data-tab="next">续写方向</button>
        <button class="tab-btn" data-tab="analysis">风格对比</button>
      </div>

      <!-- Tab内容 -->
      <div class="suggestions-content">
        <!-- 整体建议 -->
        <div class="tab-pane active" data-tab-pane="overall">
          ${this.renderOverallSuggestions(suggestions.overall)}
        </div>

        <!-- 分段建议 -->
        <div class="tab-pane" data-tab-pane="sections">
          ${this.renderSectionSuggestions(suggestions.bySection)}
        </div>

        <!-- 续写方向 -->
        <div class="tab-pane" data-tab-pane="next">
          ${this.renderNextSections(nextSections)}
        </div>

        <!-- 风格对比 -->
        <div class="tab-pane" data-tab-pane="analysis">
          ${this.renderStyleComparison(styleComparison, draftAnalysis)}
        </div>
      </div>
    `;

    // 绑定tab切换
    container.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        this.switchTab(e.target.dataset.tab);
      });
    });
  }

  /**
   * 切换Tab
   */
  switchTab(tabName) {
    // 切换按钮状态
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    // 切换面板
    document.querySelectorAll('.tab-pane').forEach(pane => {
      pane.classList.toggle('active', pane.dataset.tabPane === tabName);
    });
  }

  /**
   * 渲染整体建议
   */
  renderOverallSuggestions(suggestions) {
    if (!suggestions || suggestions.length === 0) {
      return `
        <div class="suggestion-empty">
          <p>✅ 当前文稿整体不错,继续保持!</p>
        </div>
      `;
    }

    // 按优先级排序
    const sorted = [...suggestions].sort((a, b) => (b.priority || 0) - (a.priority || 0));

    return `
      <div class="overall-suggestions">
        ${sorted.map((suggestion, index) => `
          <div class="suggestion-card priority-${this.getPriorityClass(suggestion.priority)}">
            <div class="card-header">
              <span class="priority-badge">${this.getPriorityLabel(suggestion.priority)}</span>
              <h4>${this.getAspectLabel(suggestion.aspect)}</h4>
            </div>
            <div class="card-body">
              <p class="suggestion-text">${this.escapeHtml(suggestion.suggestion)}</p>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  /**
   * 渲染分段建议
   */
  renderSectionSuggestions(sections) {
    if (!sections || sections.length === 0) {
      return `
        <div class="suggestion-empty">
          <p>各段落暂无特别建议</p>
        </div>
      `;
    }

    return `
      <div class="section-suggestions">
        ${sections.map(section => `
          <div class="section-card">
            <div class="section-header">
              <h4>第 ${section.paragraphIndex + 1} 段</h4>
              <span class="line-range">行 ${section.startLine}-${section.endLine}</span>
            </div>

            <div class="section-suggestions-list">
              ${section.suggestions.map(sug => `
                <div class="suggestion-item">
                  <div class="item-type">${this.escapeHtml(sug.type)}</div>
                  <div class="item-content">${this.escapeHtml(sug.content)}</div>

                  ${sug.example ? `
                    <div class="item-example">
                      <span class="example-label">示例:</span>
                      ${this.escapeHtml(sug.example)}
                    </div>
                  ` : ''}

                  ${sug.examples && sug.examples.length > 0 ? `
                    <div class="item-examples">
                      <span class="example-label">可选:</span>
                      ${sug.examples.map(ex => `
                        <span class="example-chip">${this.escapeHtml(ex)}</span>
                      `).join('')}
                    </div>
                  ` : ''}
                </div>
              `).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  /**
   * 渲染续写方向
   */
  renderNextSections(nextSections) {
    if (!nextSections || nextSections.length === 0) {
      return `
        <div class="suggestion-empty">
          <p>暂无续写建议</p>
          <p class="hint">继续写作后刷新获取建议</p>
        </div>
      `;
    }

    return `
      <div class="next-sections">
        <div class="next-intro">
          <p>根据参考文稿的写作风格,建议接下来可以这样继续:</p>
        </div>

        ${nextSections.map((section, index) => `
          <div class="next-section-card">
            <div class="section-number">${index + 1}</div>

            <div class="section-content">
              <h4>${this.escapeHtml(section.stage)}</h4>
              <p class="section-desc">${this.escapeHtml(section.description)}</p>

              <div class="writing-approach">
                <strong>写作方法:</strong>
                <p>${this.escapeHtml(section.writingApproach)}</p>
              </div>

              ${section.keyPoints && section.keyPoints.length > 0 ? `
                <div class="key-points">
                  <strong>要点:</strong>
                  <ul>
                    ${section.keyPoints.map(point => `
                      <li>${this.escapeHtml(point)}</li>
                    `).join('')}
                  </ul>
                </div>
              ` : ''}

              ${section.transitions && section.transitions.length > 0 ? `
                <div class="transitions">
                  <strong>过渡词:</strong>
                  ${section.transitions.map(word => `
                    <span class="transition-chip">${this.escapeHtml(word)}</span>
                  `).join('')}
                </div>
              ` : ''}

              ${section.referenceExamples && section.referenceExamples.length > 0 ? `
                <div class="ref-examples">
                  <strong>参考示例:</strong>
                  ${section.referenceExamples.map(ex => `
                    <div class="example-quote">
                      <div class="quote-source">${this.escapeHtml(ex.source)}</div>
                      <div class="quote-text">"${this.escapeHtml(ex.example)}"</div>
                    </div>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  /**
   * 渲染风格对比
   */
  renderStyleComparison(comparison, analysis) {
    if (!comparison) {
      return `<div class="suggestion-empty"><p>暂无对比数据</p></div>`;
    }

    return `
      <div class="style-comparison">
        <div class="comparison-intro">
          <p>你的文稿 vs 参考文稿风格对比:</p>
        </div>

        <!-- 句子长度 -->
        ${comparison.lineLength ? `
          <div class="comparison-item">
            <h4>句子长度</h4>
            <div class="comparison-bars">
              <div class="bar-group">
                <span class="bar-label">你的文稿</span>
                <div class="bar">
                  <div
                    class="bar-fill"
                    style="width: ${Math.min(100, (comparison.lineLength.draft / 50) * 100)}%"
                  ></div>
                  <span class="bar-value">${comparison.lineLength.draft.toFixed(1)} 字</span>
                </div>
              </div>

              <div class="bar-group">
                <span class="bar-label">参考文稿</span>
                <div class="bar">
                  <div
                    class="bar-fill"
                    style="width: ${Math.min(100, (comparison.lineLength.reference / 50) * 100)}%"
                  ></div>
                  <span class="bar-value">${comparison.lineLength.reference.toFixed(1)} 字</span>
                </div>
              </div>
            </div>

            <p class="comparison-suggestion">
              ${this.escapeHtml(comparison.lineLength.suggestion)}
            </p>
          </div>
        ` : ''}

        <!-- 提问频率 -->
        ${comparison.questionDensity ? `
          <div class="comparison-item">
            <h4>提问频率</h4>
            <div class="comparison-bars">
              <div class="bar-group">
                <span class="bar-label">你的文稿</span>
                <div class="bar">
                  <div
                    class="bar-fill"
                    style="width: ${comparison.questionDensity.draft * 100}%"
                  ></div>
                  <span class="bar-value">${(comparison.questionDensity.draft * 100).toFixed(1)}%</span>
                </div>
              </div>

              <div class="bar-group">
                <span class="bar-label">参考文稿</span>
                <div class="bar">
                  <div
                    class="bar-fill"
                    style="width: ${comparison.questionDensity.reference * 100}%"
                  ></div>
                  <span class="bar-value">${(comparison.questionDensity.reference * 100).toFixed(1)}%</span>
                </div>
              </div>
            </div>

            <p class="comparison-suggestion">
              ${this.escapeHtml(comparison.questionDensity.suggestion)}
            </p>
          </div>
        ` : ''}

        <!-- 语气风格 -->
        ${comparison.tone ? `
          <div class="comparison-item">
            <h4>语气风格</h4>
            <div class="tone-badges">
              <div class="badge-group">
                <span class="badge-label">你的文稿:</span>
                <span class="tone-badge">${this.escapeHtml(comparison.tone.draft?.dominant || '未知')}</span>
              </div>

              <div class="badge-group">
                <span class="badge-label">参考文稿:</span>
                <span class="tone-badge">${this.escapeHtml(comparison.tone.reference?.dominant || '未知')}</span>
              </div>
            </div>

            <p class="comparison-suggestion">
              ${this.escapeHtml(comparison.tone.suggestion)}
            </p>
          </div>
        ` : ''}
      </div>
    `;
  }

  /**
   * 获取优先级类名
   */
  getPriorityClass(priority) {
    if (priority >= 4) return 'high';
    if (priority >= 2) return 'medium';
    return 'low';
  }

  /**
   * 获取优先级标签
   */
  getPriorityLabel(priority) {
    if (priority >= 4) return '重要';
    if (priority >= 2) return '中等';
    return '建议';
  }

  /**
   * 获取方面标签
   */
  getAspectLabel(aspect) {
    const labels = {
      lineLength: '句子长度',
      questionDensity: '提问频率',
      narrativeStructure: '叙事结构',
      tone: '语气风格',
      hooks: '吸引力'
    };

    return labels[aspect] || aspect;
  }

  /**
   * HTML转义
   */
  escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}

// 全局实例
window.polishPanel = new PolishSuggestionsPanel();
