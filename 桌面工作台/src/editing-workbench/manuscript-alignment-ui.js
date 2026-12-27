/**
 * 文稿对照UI组件
 * 负责渲染对照界面和交互
 */

class ManuscriptAlignmentUI {
  constructor(container) {
    this.container = container;
    this.leftColumn = null;
    this.middleColumn = null;
    this.rightColumn = null;
    this.svg = null;

    this.data = null;
    this.hoveredMapping = null;
  }

  /**
   * 渲染界面
   */
  render(data) {
    this.data = data;

    // 清空容器
    this.container.innerHTML = '';

    // 创建三栏布局
    this.createLayout();

    // 渲染左栏（原始文稿）
    this.renderLeftColumn(data.originalUnits);

    // 渲染右栏（识别结果）
    this.renderRightColumn(data.spokenUnits);

    // 渲染连线
    this.renderMappingLines(data.mappings);

    // 更新统计
    this.updateStats(data.stats);

    // 绑定交互事件
    this.bindInteractionEvents();
  }

  /**
   * 创建三栏布局
   */
  createLayout() {
    const html = `
      <div class="alignment-layout">
        <div class="alignment-header">
          <h3>📋 文稿对照结果</h3>
          <div class="alignment-stats" id="alignmentStats"></div>
        </div>

        <div class="alignment-columns">
          <!-- 左栏：原始文稿 -->
          <div class="alignment-column left" id="alignmentLeft">
            <div class="column-header">
              <h4>📄 原始文稿</h4>
            </div>
            <div class="column-content" id="leftContent"></div>
          </div>

          <!-- 中栏：连线区域 -->
          <div class="alignment-column middle" id="alignmentMiddle">
            <svg id="mappingSvg" width="100%" height="100%"></svg>
          </div>

          <!-- 右栏：识别结果 -->
          <div class="alignment-column right" id="alignmentRight">
            <div class="column-header">
              <h4>🎤 识别结果</h4>
            </div>
            <div class="column-content" id="rightContent"></div>
          </div>
        </div>

        <div class="alignment-footer">
          <div class="legend">
            <span class="legend-item">
              <span class="legend-color" style="background: #4CAF50"></span>
              精确匹配
            </span>
            <span class="legend-item">
              <span class="legend-color" style="background: #2196F3"></span>
              高相似
            </span>
            <span class="legend-item">
              <span class="legend-color" style="background: #FF9800"></span>
              中等相似
            </span>
            <span class="legend-item">
              <span class="legend-color" style="background: #f44336"></span>
              低相似
            </span>
          </div>
        </div>
      </div>
    `;

    this.container.innerHTML = html;

    // 获取元素引用
    this.leftColumn = document.getElementById('leftContent');
    this.middleColumn = document.getElementById('alignmentMiddle');
    this.rightColumn = document.getElementById('rightContent');
    this.svg = document.getElementById('mappingSvg');
  }

  /**
   * 渲染左栏（原始文稿）
   */
  renderLeftColumn(units) {
    let currentSection = '';
    let html = '';

    units.forEach(unit => {
      // 章节分隔
      if (unit.section !== currentSection) {
        currentSection = unit.section;
        html += `<div class="section-divider">${currentSection}</div>`;
      }

      // 根据类型渲染
      const matched = unit.matchedFrom.length > 0;
      const classes = ['original-unit', matched ? 'matched' : ''];

      if (unit.type === 'header') {
        html += `
          <div class="${classes.join(' ')}" data-id="${unit.id}">
            <h${unit.level + 2}>${unit.text}</h${unit.level + 2}>
          </div>
        `;
      } else if (unit.type === 'list') {
        html += `
          <div class="${classes.join(' ')}" data-id="${unit.id}">
            <li>${unit.text}</li>
          </div>
        `;
      } else {
        html += `
          <div class="${classes.join(' ')}" data-id="${unit.id}">
            <p>${unit.text}</p>
          </div>
        `;
      }
    });

    this.leftColumn.innerHTML = html;
  }

  /**
   * 渲染右栏（识别结果）
   */
  renderRightColumn(units) {
    let html = '';

    units.forEach(unit => {
      const matched = unit.matchedTo !== null;
      const classes = ['spoken-unit', matched ? 'matched' : ''];

      html += `
        <div class="${classes.join(' ')}" data-id="${unit.id}">
          <div class="spoken-text">${unit.text}</div>
          <div class="spoken-meta">
            <span class="time">${this.formatTime(unit.startTime)} - ${this.formatTime(unit.endTime)}</span>
            <span class="confidence">置信度: ${(unit.confidence * 100).toFixed(0)}%</span>
          </div>
        </div>
      `;
    });

    this.rightColumn.innerHTML = html;
  }

  /**
   * 渲染连线
   */
  renderMappingLines(mappings) {
    // 清空SVG
    this.svg.innerHTML = '';

    mappings.forEach(mapping => {
      // 获取起点和终点元素
      const leftEl = this.leftColumn.querySelector(`[data-id="${mapping.originalId}"]`);
      const rightEl = this.rightColumn.querySelector(`[data-id="${mapping.spokenId}"]`);

      if (!leftEl || !rightEl) return;

      // 计算位置
      const leftRect = leftEl.getBoundingClientRect();
      const rightRect = rightEl.getBoundingClientRect();
      const svgRect = this.svg.getBoundingClientRect();

      const x1 = leftRect.right - svgRect.left;
      const y1 = leftRect.top - svgRect.top + leftRect.height / 2;
      const x2 = rightRect.left - svgRect.left;
      const y2 = rightRect.top - svgRect.top + rightRect.height / 2;

      // 创建贝塞尔曲线路径
      const path = this.createBezierPath(x1, y1, x2, y2);

      // 根据分数设置颜色
      const color = this.getColorByScore(mapping.score);

      // 创建SVG路径
      const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      pathEl.setAttribute('d', path);
      pathEl.setAttribute('stroke', color);
      pathEl.setAttribute('stroke-width', '2');
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute('opacity', '0.6');
      pathEl.setAttribute('data-mapping', JSON.stringify(mapping));
      pathEl.classList.add('mapping-line');

      this.svg.appendChild(pathEl);
    });
  }

  /**
   * 创建贝塞尔曲线路径
   */
  createBezierPath(x1, y1, x2, y2) {
    const cx = (x1 + x2) / 2;
    return `M ${x1} ${y1} Q ${cx} ${y1}, ${cx} ${(y1 + y2) / 2} T ${x2} ${y2}`;
  }

  /**
   * 根据分数获取颜色
   */
  getColorByScore(score) {
    if (score >= 0.95) return '#4CAF50'; // 绿色 - 精确
    if (score >= 0.85) return '#2196F3'; // 蓝色 - 高相似
    if (score >= 0.7) return '#FF9800'; // 橙色 - 中等
    return '#f44336'; // 红色 - 低相似
  }

  /**
   * 格式化时间
   */
  formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = (seconds % 60).toFixed(1);
    return `${mins}:${secs.padStart(4, '0')}`;
  }

  /**
   * 更新统计信息
   */
  updateStats(stats) {
    const statsEl = document.getElementById('alignmentStats');
    if (!statsEl) return;

    statsEl.innerHTML = `
      <div class="stat-item">
        <span class="stat-label">识别单元:</span>
        <span class="stat-value">${stats.totalSpoken}</span>
      </div>
      <div class="stat-item">
        <span class="stat-label">原文单元:</span>
        <span class="stat-value">${stats.totalOriginal}</span>
      </div>
      <div class="stat-item">
        <span class="stat-label">匹配率:</span>
        <span class="stat-value">${stats.matchRate}%</span>
      </div>
      <div class="stat-item">
        <span class="stat-label">平均分数:</span>
        <span class="stat-value">${stats.avgScore}</span>
      </div>
    `;
  }

  /**
   * 绑定交互事件
   */
  bindInteractionEvents() {
    // 连线hover效果
    this.svg.querySelectorAll('.mapping-line').forEach(line => {
      line.addEventListener('mouseenter', (e) => {
        const mapping = JSON.parse(e.target.getAttribute('data-mapping'));
        this.highlightMapping(mapping);
      });

      line.addEventListener('mouseleave', () => {
        this.clearHighlight();
      });
    });

    // 单元hover效果
    this.leftColumn.querySelectorAll('.original-unit').forEach(unit => {
      unit.addEventListener('mouseenter', (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        this.highlightOriginalUnit(id);
      });

      unit.addEventListener('mouseleave', () => {
        this.clearHighlight();
      });
    });

    this.rightColumn.querySelectorAll('.spoken-unit').forEach(unit => {
      unit.addEventListener('mouseenter', (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        this.highlightSpokenUnit(id);
      });

      unit.addEventListener('mouseleave', () => {
        this.clearHighlight();
      });
    });

    // 同步滚动更新连线位置
    this.leftColumn.addEventListener('scroll', () => {
      this.updateLinePositions();
    });

    this.rightColumn.addEventListener('scroll', () => {
      this.updateLinePositions();
    });
  }

  /**
   * 高亮显示映射
   */
  highlightMapping(mapping) {
    // 高亮原文单元
    const leftEl = this.leftColumn.querySelector(`[data-id="${mapping.originalId}"]`);
    if (leftEl) leftEl.classList.add('highlighted');

    // 高亮识别单元
    const rightEl = this.rightColumn.querySelector(`[data-id="${mapping.spokenId}"]`);
    if (rightEl) rightEl.classList.add('highlighted');

    // 高亮连线
    this.svg.querySelectorAll('.mapping-line').forEach(line => {
      const lineMapping = JSON.parse(line.getAttribute('data-mapping'));
      if (
        lineMapping.spokenId === mapping.spokenId &&
        lineMapping.originalId === mapping.originalId
      ) {
        line.setAttribute('stroke-width', '4');
        line.setAttribute('opacity', '1');
      } else {
        line.setAttribute('opacity', '0.2');
      }
    });
  }

  /**
   * 高亮显示原文单元
   */
  highlightOriginalUnit(id) {
    // 查找关联的映射
    const relatedMappings = this.data.mappings.filter(m => m.originalId === id);

    relatedMappings.forEach(mapping => {
      this.highlightMapping(mapping);
    });
  }

  /**
   * 高亮显示识别单元
   */
  highlightSpokenUnit(id) {
    // 查找关联的映射
    const relatedMappings = this.data.mappings.filter(m => m.spokenId === id);

    relatedMappings.forEach(mapping => {
      this.highlightMapping(mapping);
    });
  }

  /**
   * 清除高亮
   */
  clearHighlight() {
    // 清除单元高亮
    this.leftColumn.querySelectorAll('.highlighted').forEach(el => {
      el.classList.remove('highlighted');
    });
    this.rightColumn.querySelectorAll('.highlighted').forEach(el => {
      el.classList.remove('highlighted');
    });

    // 恢复连线样式
    this.svg.querySelectorAll('.mapping-line').forEach(line => {
      line.setAttribute('stroke-width', '2');
      line.setAttribute('opacity', '0.6');
    });
  }

  /**
   * 更新连线位置（滚动后）
   */
  updateLinePositions() {
    // 简单实现：重新渲染所有连线
    if (this.data && this.data.mappings) {
      this.renderMappingLines(this.data.mappings);
    }
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ManuscriptAlignmentUI;
}
