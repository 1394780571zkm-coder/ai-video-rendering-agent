/**
 * 内容承载对照UI
 * 可视化展示原始文稿与口播文本的对照和映射关系
 */

class ContentCarryingUI {
  constructor(container, carryingSystem, player) {
    this.container = container;
    this.system = carryingSystem;
    this.player = player;

    this.selectedOriginal = null;
    this.selectedSpoken = null;

    this.init();
  }

  /**
   * 初始化
   */
  init() {
    this.createUI();
    this.bindEvents();
    this.render();
  }

  /**
   * 创建UI
   */
  createUI() {
    const html = `
      <div class="content-carrying-ui">
        <div class="carrying-header">
          <h3>📋 内容承载对照</h3>
          <div class="carrying-stats" id="carryingStats"></div>
          <div class="carrying-actions">
            <button class="btn-primary" id="btnAutoMap">🤖 自动匹配</button>
            <button class="btn-secondary" id="btnConfirmAll">✓ 确认全部</button>
            <button class="btn-secondary" id="btnExportMapping">💾 导出映射</button>
          </div>
        </div>

        <div class="carrying-body">
          <!-- 左侧：原始文稿 -->
          <div class="carrying-column">
            <div class="column-header">
              <h4>原始文稿 (带素材)</h4>
              <span class="column-count" id="originalCount">0</span>
            </div>
            <div class="column-list" id="originalList"></div>
          </div>

          <!-- 中间：映射关系 -->
          <div class="carrying-mappings" id="mappingsArea">
            <div class="mappings-placeholder">
              <p>👈 点击左侧原始文稿单元</p>
              <p>👉 再点击右侧口播文本单元</p>
              <p>建立承载映射关系</p>
            </div>
          </div>

          <!-- 右侧：口播文本 -->
          <div class="carrying-column">
            <div class="column-header">
              <h4>真实口播文本</h4>
              <span class="column-count" id="spokenCount">0</span>
            </div>
            <div class="column-list" id="spokenList"></div>
          </div>
        </div>

        <div class="carrying-footer">
          <div class="unmapped-section">
            <div class="unmapped-list" id="unmappedOriginal">
              <h5>未映射的原始文稿</h5>
              <ul id="unmappedOriginalList"></ul>
            </div>
            <div class="unmapped-list" id="unmappedSpoken">
              <h5>未映射的口播文本</h5>
              <ul id="unmappedSpokenList"></ul>
            </div>
          </div>
        </div>
      </div>
    `;

    this.container.innerHTML = html;
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // 自动匹配
    document.getElementById('btnAutoMap')?.addEventListener('click', async () => {
      await this.performAutoMapping();
    });

    // 确认全部
    document.getElementById('btnConfirmAll')?.addEventListener('click', () => {
      this.system.confirmAllMappings();
      this.render();
      alert('✓ 所有映射已确认！');
    });

    // 导出映射
    document.getElementById('btnExportMapping')?.addEventListener('click', () => {
      this.exportMapping();
    });
  }

  /**
   * 渲染
   */
  render() {
    this.renderStats();
    this.renderOriginalList();
    this.renderSpokenList();
    this.renderMappings();
    this.renderUnmapped();
  }

  /**
   * 渲染统计信息
   */
  renderStats() {
    const stats = this.system.getMatchingStats();
    const statsEl = document.getElementById('carryingStats');

    if (statsEl) {
      statsEl.innerHTML = `
        <span>总单元: ${stats.total}</span> |
        <span>已映射: ${stats.mapped}</span> |
        <span>未映射: ${stats.unmapped}</span> |
        <span>映射率: ${stats.mappingRate}</span>
      `;
    }

    // 更新计数
    document.getElementById('originalCount').textContent =
      this.system.originalManuscript.length;
    document.getElementById('spokenCount').textContent =
      this.system.spokenTranscript.length;
  }

  /**
   * 渲染原始文稿列表
   */
  renderOriginalList() {
    const listEl = document.getElementById('originalList');
    if (!listEl) return;

    const html = this.system.originalManuscript.map(unit => {
      const isSelected = this.selectedOriginal === unit.id;
      const isMapped = unit.mapped;

      const attachmentIcons = unit.attachments.map(att => {
        const icon = att.type === 'image' ? '🖼️' : '📄';
        return `<span class="attachment-icon" title="${att.description}">${icon}</span>`;
      }).join('');

      return `
        <div class="unit-card original-unit ${isSelected ? 'selected' : ''} ${isMapped ? 'mapped' : ''}"
             data-id="${unit.id}">
          <div class="unit-header">
            <span class="unit-id">#${unit.id}</span>
            ${isMapped ? '<span class="mapped-badge">✓ 已映射</span>' : ''}
          </div>
          <div class="unit-text">${unit.text}</div>
          ${unit.attachments.length > 0 ? `
            <div class="unit-attachments">
              ${attachmentIcons}
              <span class="attachment-count">${unit.attachments.length} 个素材</span>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    listEl.innerHTML = html;

    // 绑定点击事件
    listEl.querySelectorAll('.original-unit').forEach(el => {
      el.addEventListener('click', () => {
        this.selectOriginalUnit(el.getAttribute('data-id'));
      });
    });
  }

  /**
   * 渲染口播文本列表
   */
  renderSpokenList() {
    const listEl = document.getElementById('spokenList');
    if (!listEl) return;

    const html = this.system.spokenTranscript.map(unit => {
      const isSelected = this.selectedSpoken === unit.id;
      const isMapped = unit.mapped;

      return `
        <div class="unit-card spoken-unit ${isSelected ? 'selected' : ''} ${isMapped ? 'mapped' : ''}"
             data-id="${unit.id}">
          <div class="unit-header">
            <span class="unit-id">#${unit.id}</span>
            <span class="unit-time">${unit.startTime.toFixed(1)}s - ${unit.endTime.toFixed(1)}s</span>
            ${isMapped ? '<span class="mapped-badge">✓ 已映射</span>' : ''}
          </div>
          <div class="unit-text">${unit.text}</div>
          ${unit.carriedContent.length > 0 ? `
            <div class="unit-carried">
              <span class="carried-badge">📦 承载 ${unit.carriedContent.length} 个素材</span>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    listEl.innerHTML = html;

    // 绑定点击事件
    listEl.querySelectorAll('.spoken-unit').forEach(el => {
      el.addEventListener('click', () => {
        this.selectSpokenUnit(el.getAttribute('data-id'));
      });
    });
  }

  /**
   * 渲染映射关系
   */
  renderMappings() {
    const mappingsEl = document.getElementById('mappingsArea');
    if (!mappingsEl) return;

    if (this.system.carryingMappings.length === 0) {
      mappingsEl.innerHTML = `
        <div class="mappings-placeholder">
          <p>👈 点击左侧原始文稿单元</p>
          <p>👉 再点击右侧口播文本单元</p>
          <p>建立承载映射关系</p>
        </div>
      `;
      return;
    }

    // 显示映射线
    const html = this.system.carryingMappings.map(mapping => {
      const origUnit = this.system.originalManuscript.find(u => u.id === mapping.originalId);
      const spokenUnit = this.system.spokenTranscript.find(u => u.id === mapping.spokenId);

      const strategyIcon = mapping.strategy === 'autoMatch' ? '🤖' : '✋';
      const confirmedIcon = mapping.confirmed ? '✓' : '?';

      return `
        <div class="mapping-item ${mapping.confirmed ? 'confirmed' : ''}">
          <div class="mapping-info">
            <span class="mapping-strategy">${strategyIcon}</span>
            <span class="mapping-score">相似度: ${(mapping.score * 100).toFixed(0)}%</span>
            <span class="mapping-status">${confirmedIcon}</span>
          </div>
          <div class="mapping-details">
            <div class="mapping-from">${origUnit?.text.substring(0, 20)}...</div>
            <div class="mapping-arrow">→</div>
            <div class="mapping-to">${spokenUnit?.text.substring(0, 20)}...</div>
          </div>
          <button class="btn-remove" data-mapping-id="${mapping.originalId}-${mapping.spokenId}">
            ✕ 删除
          </button>
        </div>
      `;
    }).join('');

    mappingsEl.innerHTML = html;

    // 绑定删除事件
    mappingsEl.querySelectorAll('.btn-remove').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const [originalId, spokenId] = e.target.getAttribute('data-mapping-id').split('-');
        const mapping = this.system.carryingMappings.find(
          m => m.originalId === originalId && m.spokenId === spokenId
        );
        if (mapping) {
          this.system.removeMapping(mapping);
          this.render();
        }
      });
    });
  }

  /**
   * 渲染未映射列表
   */
  renderUnmapped() {
    // 未映射的原始文稿
    const unmappedOriginalEl = document.getElementById('unmappedOriginalList');
    if (unmappedOriginalEl) {
      const html = this.system.unmappedOriginal.map(unit =>
        `<li>${unit.id}: ${unit.text.substring(0, 30)}...</li>`
      ).join('');
      unmappedOriginalEl.innerHTML = html || '<li>无</li>';
    }

    // 未映射的口播文本
    const unmappedSpokenEl = document.getElementById('unmappedSpokenList');
    if (unmappedSpokenEl) {
      const html = this.system.unmappedSpoken.map(unit =>
        `<li>${unit.id}: ${unit.text.substring(0, 30)}...</li>`
      ).join('');
      unmappedSpokenEl.innerHTML = html || '<li>无</li>';
    }
  }

  /**
   * 选择原始单元
   */
  selectOriginalUnit(unitId) {
    this.selectedOriginal = unitId;

    // 如果已选择口播单元，创建映射
    if (this.selectedSpoken) {
      this.createMapping(this.selectedOriginal, this.selectedSpoken);
      this.selectedOriginal = null;
      this.selectedSpoken = null;
    }

    this.render();
  }

  /**
   * 选择口播单元
   */
  selectSpokenUnit(unitId) {
    this.selectedSpoken = unitId;

    // 如果已选择原始单元，创建映射
    if (this.selectedOriginal) {
      this.createMapping(this.selectedOriginal, this.selectedSpoken);
      this.selectedOriginal = null;
      this.selectedSpoken = null;
    }

    this.render();
  }

  /**
   * 创建映射
   */
  createMapping(originalId, spokenId) {
    const success = this.system.createManualMapping(originalId, spokenId);

    if (success) {
      console.log(`[UI] 创建映射: ${originalId} -> ${spokenId}`);
    }

    this.render();
  }

  /**
   * 执行自动匹配
   */
  async performAutoMapping() {
    console.log('[UI] 开始自动匹配...');

    const result = await this.system.performAutoMapping();

    this.render();

    alert(`✓ 自动匹配完成！\n\n成功映射: ${result.mappings.length}\n未映射原始文稿: ${result.unmappedOriginal.length}\n未映射口播文本: ${result.unmappedSpoken.length}`);
  }

  /**
   * 导出映射
   */
  exportMapping() {
    const data = this.system.exportData();
    const json = JSON.stringify(data, null, 2);

    // 创建下载链接
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `carrying-mapping-${Date.now()}.json`;
    a.click();

    URL.revokeObjectURL(url);

    console.log('[UI] 映射已导出');
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ContentCarryingUI;
}
