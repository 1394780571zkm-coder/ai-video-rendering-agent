/**
 * 参考文稿管理界面
 * 用于管理、查看和选择参考文稿
 */

class ReferenceArticleManager {
  constructor() {
    this.articles = [];
    this.selectedArticles = new Set();
    this.currentArticle = null;
    this.containerElement = null;
  }

  /**
   * 初始化管理器
   */
  async initialize(containerSelector) {
    this.containerElement = document.querySelector(containerSelector);

    if (!this.containerElement) {
      console.error(`找不到容器: ${containerSelector}`);
      return;
    }

    // 创建UI结构
    this.render();

    // 加载参考文稿列表
    await this.loadArticles();

    // 绑定事件
    this.bindEvents();
  }

  /**
   * 渲染UI结构
   */
  render() {
    this.containerElement.innerHTML = `
      <div class="reference-manager">
        <!-- 工具栏 -->
        <div class="reference-toolbar">
          <div class="toolbar-left">
            <button class="btn-icon" id="btn-add-reference" title="添加参考文稿">
              <span>+</span>
            </button>
            <button class="btn-icon" id="btn-import-file" title="从文件导入">
              <span>📁</span>
            </button>
            <button class="btn-icon" id="btn-batch-import" title="批量导入">
              <span>📦</span>
            </button>
          </div>

          <div class="toolbar-center">
            <input
              type="text"
              id="search-references"
              placeholder="搜索参考文稿..."
              class="search-input"
            />
          </div>

          <div class="toolbar-right">
            <span id="selected-count" class="selected-count">
              已选择: <strong>0</strong> 篇
            </span>
            <button
              class="btn-primary"
              id="btn-apply-references"
              disabled
            >
              应用选中文稿
            </button>
          </div>
        </div>

        <!-- 主体区域 -->
        <div class="reference-main">
          <!-- 左侧:文稿列表 -->
          <div class="reference-list-panel">
            <div class="panel-header">
              <h3>参考文稿库</h3>
              <span class="article-count" id="article-count">0 篇</span>
            </div>

            <div class="article-list" id="article-list">
              <!-- 文稿卡片将在这里动态生成 -->
            </div>
          </div>

          <!-- 右侧:文稿预览 -->
          <div class="reference-preview-panel">
            <div class="panel-header">
              <h3>文稿预览</h3>
              <button class="btn-icon" id="btn-close-preview" title="关闭预览">
                <span>×</span>
              </button>
            </div>

            <div class="preview-content" id="preview-content">
              <div class="preview-empty">
                <p>点击左侧文稿查看内容</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 添加文稿对话框 -->
      <div class="modal" id="add-article-modal">
        <div class="modal-content">
          <div class="modal-header">
            <h2>添加参考文稿</h2>
            <button class="btn-close" id="close-add-modal">×</button>
          </div>

          <div class="modal-body">
            <div class="form-group">
              <label for="article-title">标题</label>
              <input
                type="text"
                id="article-title"
                placeholder="例如:E=mc²的故事"
                required
              />
            </div>

            <div class="form-group">
              <label for="article-content">内容</label>
              <textarea
                id="article-content"
                rows="15"
                placeholder="粘贴文稿内容..."
                required
              ></textarea>
            </div>

            <div class="form-row">
              <div class="form-group">
                <label for="article-author">作者</label>
                <input
                  type="text"
                  id="article-author"
                  placeholder="作者名称"
                />
              </div>

              <div class="form-group">
                <label for="article-views">播放量</label>
                <input
                  type="number"
                  id="article-views"
                  placeholder="例如:1000000"
                />
              </div>
            </div>

            <div class="form-group">
              <label for="article-tags">标签(用逗号分隔)</label>
              <input
                type="text"
                id="article-tags"
                placeholder="例如:科普,物理,相对论"
              />
            </div>
          </div>

          <div class="modal-footer">
            <button class="btn-secondary" id="cancel-add-article">取消</button>
            <button class="btn-primary" id="confirm-add-article">添加</button>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // 添加文稿按钮
    document.getElementById('btn-add-reference')?.addEventListener('click', () => {
      this.showAddArticleModal();
    });

    // 从文件导入
    document.getElementById('btn-import-file')?.addEventListener('click', () => {
      this.importFromFile();
    });

    // 批量导入
    document.getElementById('btn-batch-import')?.addEventListener('click', () => {
      this.showBatchImportDialog();
    });

    // 搜索
    const searchInput = document.getElementById('search-references');
    let searchTimeout;
    searchInput?.addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        this.handleSearch(e.target.value);
      }, 300);
    });

    // 应用选中文稿
    document.getElementById('btn-apply-references')?.addEventListener('click', () => {
      this.applySelectedReferences();
    });

    // 关闭预览
    document.getElementById('btn-close-preview')?.addEventListener('click', () => {
      this.closePreview();
    });

    // 模态框事件
    document.getElementById('close-add-modal')?.addEventListener('click', () => {
      this.hideAddArticleModal();
    });

    document.getElementById('cancel-add-article')?.addEventListener('click', () => {
      this.hideAddArticleModal();
    });

    document.getElementById('confirm-add-article')?.addEventListener('click', () => {
      this.handleAddArticle();
    });

    // 点击模态框外部关闭
    document.getElementById('add-article-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'add-article-modal') {
        this.hideAddArticleModal();
      }
    });
  }

  /**
   * 加载文稿列表
   */
  async loadArticles() {
    try {
      const result = await window.electronAPI.invoke('polish:list-references');

      if (result.success) {
        this.articles = result.articles;
        this.renderArticleList();
        this.updateArticleCount();
      } else {
        console.error('加载文稿列表失败:', result.error);
        this.showNotification('加载失败', 'error');
      }
    } catch (error) {
      console.error('加载文稿列表出错:', error);
      this.showNotification('加载出错', 'error');
    }
  }

  /**
   * 渲染文稿列表
   */
  renderArticleList() {
    const listContainer = document.getElementById('article-list');

    if (!listContainer) return;

    if (this.articles.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          <p>还没有参考文稿</p>
          <p class="hint">点击上方"+"按钮添加</p>
        </div>
      `;
      return;
    }

    listContainer.innerHTML = this.articles.map(article => this.renderArticleCard(article)).join('');

    // 绑定卡片事件
    listContainer.querySelectorAll('.article-card').forEach(card => {
      const id = card.dataset.id;

      // 点击卡片预览
      card.addEventListener('click', (e) => {
        if (e.target.type === 'checkbox') return;
        this.previewArticle(id);
      });

      // 选择框
      const checkbox = card.querySelector('.article-checkbox');
      checkbox?.addEventListener('change', (e) => {
        e.stopPropagation();
        this.toggleArticleSelection(id, e.target.checked);
      });

      // 删除按钮
      card.querySelector('.btn-delete-article')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.confirmDeleteArticle(id);
      });
    });
  }

  /**
   * 渲染单个文稿卡片
   */
  renderArticleCard(article) {
    const isSelected = this.selectedArticles.has(article.id);
    const viewsText = article.meta.views >= 10000
      ? `${(article.meta.views / 10000).toFixed(1)}万`
      : article.meta.views;

    return `
      <div
        class="article-card ${isSelected ? 'selected' : ''}"
        data-id="${article.id}"
      >
        <div class="card-header">
          <input
            type="checkbox"
            class="article-checkbox"
            ${isSelected ? 'checked' : ''}
          />
          <h4 class="article-title">${this.escapeHtml(article.title)}</h4>
        </div>

        <div class="card-meta">
          <span class="meta-item">
            <span class="meta-label">作者:</span>
            ${this.escapeHtml(article.meta.author || '未知')}
          </span>
          <span class="meta-item">
            <span class="meta-label">播放:</span>
            ${viewsText}
          </span>
        </div>

        <div class="card-analysis">
          <div class="analysis-item">
            <span class="label">字数:</span>
            <span class="value">${article.wordCount}</span>
          </div>
          <div class="analysis-item">
            <span class="label">开头:</span>
            <span class="value">${article.analysis?.openingStyle?.type || '未知'}</span>
          </div>
          <div class="analysis-item">
            <span class="label">结尾:</span>
            <span class="value">${article.analysis?.closingStyle?.type || '未知'}</span>
          </div>
        </div>

        ${article.meta.tags && article.meta.tags.length > 0 ? `
          <div class="card-tags">
            ${article.meta.tags.map(tag => `
              <span class="tag">${this.escapeHtml(tag)}</span>
            `).join('')}
          </div>
        ` : ''}

        <div class="card-actions">
          <button class="btn-icon btn-delete-article" title="删除">
            <span>🗑️</span>
          </button>
        </div>
      </div>
    `;
  }

  /**
   * 切换文稿选择状态
   */
  toggleArticleSelection(id, selected) {
    if (selected) {
      this.selectedArticles.add(id);
    } else {
      this.selectedArticles.delete(id);
    }

    this.updateSelectedCount();

    // 更新卡片样式
    const card = document.querySelector(`.article-card[data-id="${id}"]`);
    if (card) {
      card.classList.toggle('selected', selected);
    }
  }

  /**
   * 更新选中数量显示
   */
  updateSelectedCount() {
    const countElement = document.querySelector('#selected-count strong');
    const applyButton = document.getElementById('btn-apply-references');

    if (countElement) {
      countElement.textContent = this.selectedArticles.size;
    }

    if (applyButton) {
      applyButton.disabled = this.selectedArticles.size === 0;
    }
  }

  /**
   * 更新文稿总数显示
   */
  updateArticleCount() {
    const countElement = document.getElementById('article-count');
    if (countElement) {
      countElement.textContent = `${this.articles.length} 篇`;
    }
  }

  /**
   * 预览文稿
   */
  async previewArticle(id) {
    try {
      const result = await window.electronAPI.invoke('polish:get-reference', { id });

      if (result.success) {
        this.currentArticle = result.article;
        this.renderPreview();
      } else {
        console.error('获取文稿详情失败:', result.error);
        this.showNotification('加载失败', 'error');
      }
    } catch (error) {
      console.error('预览文稿出错:', error);
      this.showNotification('加载出错', 'error');
    }
  }

  /**
   * 渲染预览
   */
  renderPreview() {
    const previewContainer = document.getElementById('preview-content');

    if (!previewContainer || !this.currentArticle) return;

    const article = this.currentArticle;
    const lines = article.content.split('\n');

    previewContainer.innerHTML = `
      <div class="preview-header">
        <h2>${this.escapeHtml(article.title)}</h2>

        <div class="preview-meta">
          <span>作者: ${this.escapeHtml(article.meta.author || '未知')}</span>
          <span>字数: ${article.wordCount}</span>
          <span>播放量: ${article.meta.views?.toLocaleString() || '未知'}</span>
        </div>

        ${article.meta.tags && article.meta.tags.length > 0 ? `
          <div class="preview-tags">
            ${article.meta.tags.map(tag => `
              <span class="tag">${this.escapeHtml(tag)}</span>
            `).join('')}
          </div>
        ` : ''}
      </div>

      <div class="preview-analysis">
        <h3>文稿分析</h3>

        <div class="analysis-grid">
          <div class="analysis-box">
            <div class="box-label">开头风格</div>
            <div class="box-value">${article.analysis?.openingStyle?.type || '未知'}</div>
          </div>

          <div class="analysis-box">
            <div class="box-label">结尾风格</div>
            <div class="box-value">${article.analysis?.closingStyle?.type || '未知'}</div>
          </div>

          <div class="analysis-box">
            <div class="box-label">平均行长</div>
            <div class="box-value">${article.analysis?.avgLineLength?.toFixed(1) || '未知'} 字</div>
          </div>

          <div class="analysis-box">
            <div class="box-label">节奏</div>
            <div class="box-value">${article.analysis?.rhythm?.pattern || '未知'}</div>
          </div>
        </div>

        ${article.analysis?.frequentWords && article.analysis.frequentWords.length > 0 ? `
          <div class="frequent-words">
            <h4>高频词汇</h4>
            <div class="word-cloud">
              ${article.analysis.frequentWords.slice(0, 10).map(({ word, count }) => `
                <span class="word-item" style="font-size: ${12 + count * 2}px">
                  ${this.escapeHtml(word)} (${count})
                </span>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>

      <div class="preview-body">
        <h3>内容</h3>
        <div class="content-lines">
          ${lines.map((line, index) => `
            <div class="content-line">
              <span class="line-number">${index + 1}</span>
              <span class="line-text">${this.escapeHtml(line)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  /**
   * 关闭预览
   */
  closePreview() {
    const previewContainer = document.getElementById('preview-content');
    if (previewContainer) {
      previewContainer.innerHTML = `
        <div class="preview-empty">
          <p>点击左侧文稿查看内容</p>
        </div>
      `;
    }
    this.currentArticle = null;
  }

  /**
   * 显示添加文稿模态框
   */
  showAddArticleModal() {
    const modal = document.getElementById('add-article-modal');
    if (modal) {
      modal.classList.add('show');

      // 清空表单
      document.getElementById('article-title').value = '';
      document.getElementById('article-content').value = '';
      document.getElementById('article-author').value = '';
      document.getElementById('article-views').value = '';
      document.getElementById('article-tags').value = '';
    }
  }

  /**
   * 隐藏添加文稿模态框
   */
  hideAddArticleModal() {
    const modal = document.getElementById('add-article-modal');
    if (modal) {
      modal.classList.remove('show');
    }
  }

  /**
   * 处理添加文稿
   */
  async handleAddArticle() {
    const title = document.getElementById('article-title').value.trim();
    const content = document.getElementById('article-content').value.trim();
    const author = document.getElementById('article-author').value.trim();
    const views = parseInt(document.getElementById('article-views').value) || 0;
    const tagsText = document.getElementById('article-tags').value.trim();

    if (!title || !content) {
      this.showNotification('请填写标题和内容', 'warning');
      return;
    }

    const tags = tagsText ? tagsText.split(',').map(t => t.trim()).filter(t => t) : [];

    try {
      const result = await window.electronAPI.invoke('polish:add-reference', {
        title,
        content,
        meta: { author, views, tags }
      });

      if (result.success) {
        this.showNotification('添加成功', 'success');
        this.hideAddArticleModal();
        await this.loadArticles();
      } else {
        this.showNotification('添加失败: ' + result.error, 'error');
      }
    } catch (error) {
      console.error('添加文稿出错:', error);
      this.showNotification('添加出错', 'error');
    }
  }

  /**
   * 从文件导入
   */
  async importFromFile() {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.md,.txt';

      input.onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();

        reader.onload = async (e) => {
          const content = e.target.result;
          const title = file.name.replace(/\.(md|txt)$/, '');

          const result = await window.electronAPI.invoke('polish:add-reference', {
            title,
            content,
            meta: {
              importedFrom: file.name,
              importedAt: new Date().toISOString()
            }
          });

          if (result.success) {
            this.showNotification('导入成功', 'success');
            await this.loadArticles();
          } else {
            this.showNotification('导入失败: ' + result.error, 'error');
          }
        };

        reader.readAsText(file);
      };

      input.click();
    } catch (error) {
      console.error('导入文件出错:', error);
      this.showNotification('导入出错', 'error');
    }
  }

  /**
   * 批量导入对话框
   */
  showBatchImportDialog() {
    // 这里可以实现一个批量导入的界面
    // 暂时简化为提示用户使用单个导入
    this.showNotification('请使用"从文件导入"功能逐个添加', 'info');
  }

  /**
   * 确认删除文稿
   */
  confirmDeleteArticle(id) {
    const article = this.articles.find(a => a.id === id);
    if (!article) return;

    if (confirm(`确定要删除"${article.title}"吗?`)) {
      this.deleteArticle(id);
    }
  }

  /**
   * 删除文稿
   */
  async deleteArticle(id) {
    try {
      const result = await window.electronAPI.invoke('polish:delete-reference', { id });

      if (result.success) {
        this.showNotification('删除成功', 'success');
        this.selectedArticles.delete(id);

        if (this.currentArticle && this.currentArticle.id === id) {
          this.closePreview();
        }

        await this.loadArticles();
      } else {
        this.showNotification('删除失败', 'error');
      }
    } catch (error) {
      console.error('删除文稿出错:', error);
      this.showNotification('删除出错', 'error');
    }
  }

  /**
   * 搜索处理
   */
  async handleSearch(query) {
    try {
      const result = await window.electronAPI.invoke('polish:search-references', { query });

      if (result.success) {
        this.articles = result.articles;
        this.renderArticleList();
        this.updateArticleCount();
      } else {
        console.error('搜索失败:', result.error);
      }
    } catch (error) {
      console.error('搜索出错:', error);
    }
  }

  /**
   * 应用选中的参考文稿
   */
  async applySelectedReferences() {
    if (this.selectedArticles.size === 0) {
      this.showNotification('请先选择参考文稿', 'warning');
      return;
    }

    try {
      const referenceIds = Array.from(this.selectedArticles);

      const result = await window.electronAPI.invoke('polish:set-active-references', {
        referenceIds
      });

      if (result.success) {
        this.showNotification(`已应用 ${result.count} 篇参考文稿`, 'success');

        // 触发自定义事件,通知其他组件
        window.dispatchEvent(new CustomEvent('references-applied', {
          detail: { count: result.count, ids: referenceIds }
        }));
      } else {
        this.showNotification('应用失败: ' + result.error, 'error');
      }
    } catch (error) {
      console.error('应用参考文稿出错:', error);
      this.showNotification('应用出错', 'error');
    }
  }

  /**
   * HTML转义
   */
  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  /**
   * 显示通知
   */
  showNotification(message, type = 'info') {
    // 这里可以集成你现有的通知系统
    // 暂时使用简单的alert
    console.log(`[${type}] ${message}`);

    // 如果有全局通知函数,可以调用
    if (typeof window.showNotification === 'function') {
      window.showNotification(message, type);
    }
  }
}

// 导出供其他模块使用
window.ReferenceArticleManager = ReferenceArticleManager;
