// 口播导入提示UI组件
// 当从"作"页面进入剪辑台但尚未导入口播时显示
// 作为浮层覆盖，不影响现有DOM结构

(() => {
  'use strict';

  const NarrationImportPrompt = {
    overlay: null,
    state: null,

    /**
     * 初始化并检查是否需要显示提示
     */
    async init(projectRoot) {
      if (!projectRoot) return;

      try {
        // 获取工作流状态
        this.state = await window.desktopApi?.narrationWorkflow?.getState(projectRoot);

        if (!this.state) {
          console.log('无法获取口播工作流状态');
          return;
        }

        // 如果需要显示提示
        if (this.state.showImportPrompt && this.state.fromWriterWorkspace) {
          this.show();
        } else {
          this.hide();
        }
      } catch (err) {
        console.error('初始化口播导入提示失败:', err);
      }
    },

    /**
     * 显示导入提示浮层
     */
    show() {
      if (this.overlay) {
        this.overlay.style.display = 'flex';
        return;
      }

      this.overlay = document.createElement('div');
      this.overlay.className = 'narration-import-overlay';
      this.overlay.innerHTML = this.renderPromptCard();

      // 添加到body
      document.body.appendChild(this.overlay);

      // 绑定事件
      this.bindEvents();
    },

    /**
     * 隐藏导入提示
     */
    hide() {
      if (this.overlay) {
        this.overlay.style.display = 'none';
      }
    },

    /**
     * 移除导入提示
     */
    remove() {
      if (this.overlay) {
        this.overlay.remove();
        this.overlay = null;
      }
    },

    /**
     * 渲染提示卡片HTML
     */
    renderPromptCard() {
      const progress = this.state?.progress || {};
      const progressText = this.getProgressSteps(progress);

      return `
        <div class="import-prompt-backdrop" data-action="close"></div>
        <div class="import-prompt-card">
          <button class="import-prompt-close" data-action="close" title="关闭">×</button>

          <div class="import-prompt-header">
            <div class="import-prompt-icon">🎬</div>
            <h3>剪辑工作台尚未解锁</h3>
          </div>

          <div class="import-prompt-body">
            <p class="import-prompt-desc">
              您已在<strong>「作」</strong>页面编写了文稿。<br/>
              完成以下步骤后，可以使用完整的剪辑和动画功能。
            </p>

            <div class="import-prompt-progress">
              <div class="progress-bar">
                <div class="progress-fill" style="width: ${progress.percent}%"></div>
              </div>
              <span class="progress-text">${progress.percent}%</span>
            </div>

            <ul class="import-prompt-steps">
              ${progressText}
            </ul>

            <div class="import-prompt-hint">
              💡 提示：完成这些步骤后，您的文稿素材和想法会自动关联到口播内容
            </div>
          </div>

          <div class="import-prompt-actions">
            <button class="btn-primary" data-action="import">
              <span class="btn-icon">📁</span>
              ${progress.imported ? '继续完成剩余步骤' : '开始导入口播原片'}
            </button>

            <button class="btn-secondary" data-action="independent">
              或使用独立剪辑页面
            </button>

            <button class="btn-text" data-action="later">
              稍后再说
            </button>
          </div>
        </div>
      `;
    },

    /**
     * 获取进度步骤HTML
     */
    getProgressSteps(progress) {
      const steps = [
        { key: 'imported', label: '导入口播原片', desc: '上传录制好的视频或音频' },
        { key: 'edited', label: '完成智能剪辑', desc: 'AI识别并标记需要删除的部分' },
        { key: 'proofread', label: '校对文本内容', desc: 'AI参考原文稿校正识别错误' },
        { key: 'matched', label: '匹配原文稿素材', desc: '将文稿中的素材关联到口播内容' },
      ];

      return steps.map(step => {
        const completed = progress[step.key];
        const icon = completed ? '✓' : '☐';
        const className = completed ? 'step-completed' : 'step-pending';

        return `
          <li class="import-step ${className}">
            <span class="step-icon">${icon}</span>
            <div class="step-content">
              <div class="step-label">${step.label}</div>
              <div class="step-desc">${step.desc}</div>
            </div>
          </li>
        `;
      }).join('');
    },

    /**
     * 绑定事件处理
     */
    bindEvents() {
      if (!this.overlay) return;

      this.overlay.addEventListener('click', (e) => {
        const action = e.target.closest('[data-action]')?.dataset.action;

        switch (action) {
          case 'close':
          case 'later':
            this.hide();
            break;

          case 'import':
            this.handleImport();
            break;

          case 'independent':
            this.handleIndependentEdit();
            break;
        }
      });
    },

    /**
     * 处理导入操作
     */
    async handleImport() {
      try {
        // 如果已经导入，根据进度打开对应的窗口
        if (this.state.progress.imported) {
          if (!this.state.progress.edited) {
            // 打开智能剪辑窗口
            await this.openSmartEditModal();
          } else if (!this.state.progress.proofread) {
            // 打开文本校对窗口
            await this.openProofreadModal();
          } else if (!this.state.progress.matched) {
            // 打开内容匹配窗口
            await this.openMatchingModal();
          }
        } else {
          // 打开导入对话框
          await this.openImportDialog();
        }

        this.hide();
      } catch (err) {
        console.error('打开导入界面失败:', err);
        alert('打开失败: ' + err.message);
      }
    },

    /**
     * 打开导入对话框
     */
    async openImportDialog() {
      // TODO: 实现导入对话框
      console.log('打开导入对话框');

      // 临时实现：调用API
      if (window.desktopApi?.narrationWorkflow?.openImportDialog) {
        await window.desktopApi.narrationWorkflow.openImportDialog();
      } else {
        alert('导入功能开发中...');
      }
    },

    /**
     * 打开智能剪辑窗口
     */
    async openSmartEditModal() {
      console.log('打开智能剪辑窗口');
      // TODO: 实现智能剪辑窗口
      alert('智能剪辑功能开发中...');
    },

    /**
     * 打开文本校对窗口
     */
    async openProofreadModal() {
      console.log('打开文本校对窗口');
      // TODO: 实现文本校对窗口
      alert('文本校对功能开发中...');
    },

    /**
     * 打开内容匹配窗口
     */
    async openMatchingModal() {
      console.log('打开内容匹配窗口');
      // TODO: 实现内容匹配窗口
      alert('内容匹配功能开发中...');
    },

    /**
     * 处理跳转到独立剪辑
     */
    handleIndependentEdit() {
      console.log('跳转到独立剪辑页面');

      // 尝试点击现有的"剪"按钮
      const editTabButton = document.querySelector('[data-workspace="edit"]')
        || document.querySelector('[data-tab="edit"]');

      if (editTabButton) {
        editTabButton.click();
        this.hide();
      } else {
        // 或者通过IPC消息切换
        if (window.desktopApi?.switchWorkspace) {
          window.desktopApi.switchWorkspace('edit');
          this.hide();
        } else {
          alert('无法跳转到独立剪辑页面，请手动点击左侧"剪"按钮');
        }
      }
    },

    /**
     * 刷新状态并更新UI
     */
    async refresh(projectRoot) {
      await this.init(projectRoot);
    },
  };

  // 导出到全局
  window.NarrationImportPrompt = NarrationImportPrompt;

  // 自动初始化（如果有当前项目）
  if (typeof currentProject === 'function') {
    const project = currentProject();
    if (project?.projectRoot) {
      NarrationImportPrompt.init(project.projectRoot);
    }
  }
})();
