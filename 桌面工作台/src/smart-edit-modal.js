// 智能剪辑模态窗口：显示黄色/蓝色区域，支持播放预览和边界调整

(() => {
  'use strict';

  const SmartEditModal = {
    overlay: null,
    videoElement: null,
    canvasElement: null,
    regions: [],
    currentTime: 0,
    isPlaying: false,
    projectRoot: null,
    onComplete: null,

    /**
     * 打开智能剪辑窗口
     * @param {Object} options 选项
     * @param {string} options.projectRoot 项目根目录
     * @param {string} options.videoPath 口播原片路径
     * @param {Array} options.regions 剪辑区域数组
     * @param {Function} options.onComplete 完成回调
     */
    async open(options) {
      this.projectRoot = options.projectRoot;
      this.regions = options.regions || [];
      this.onComplete = options.onComplete;

      this.renderModal(options.videoPath);
      this.bindEvents();
      this.renderTimeline();
    },

    /**
     * 渲染模态窗口HTML
     */
    renderModal(videoPath) {
      if (this.overlay) {
        this.overlay.remove();
      }

      this.overlay = document.createElement('div');
      this.overlay.className = 'smart-edit-modal-overlay';
      this.overlay.innerHTML = `
        <div class="smart-edit-modal">
          <div class="smart-edit-header">
            <h2>🎬 智能剪辑 - 调整删除区域</h2>
            <button class="close-btn" data-action="close" title="关闭">×</button>
          </div>

          <div class="smart-edit-body">
            <!-- 视频预览区 -->
            <div class="video-preview-container">
              <video
                id="smartEditVideo"
                src="codex-media://${videoPath}"
                preload="metadata"
                class="preview-video"
              ></video>
              <div class="video-controls">
                <button class="play-btn" data-action="play">▶ 播放预览</button>
                <span class="time-display">
                  <span id="currentTime">00:00</span> / <span id="totalTime">00:00</span>
                </span>
              </div>
            </div>

            <!-- 时间线区域 -->
            <div class="timeline-container">
              <div class="timeline-header">
                <div class="timeline-legend">
                  <span class="legend-item">
                    <span class="color-box" style="background: #FFC107"></span>
                    黄色 = 建议删除（可调整边界）
                  </span>
                  <span class="legend-item">
                    <span class="color-box" style="background: #2196F3"></span>
                    蓝色 = 保留内容
                  </span>
                </div>
                <button class="zoom-btn" data-action="zoomIn" title="放大">+</button>
                <button class="zoom-btn" data-action="zoomOut" title="缩小">−</button>
              </div>
              <canvas id="regionsCanvas" class="regions-canvas"></canvas>
              <div id="playhead" class="playhead"></div>
              <div id="regionHandles" class="region-handles"></div>
            </div>

            <!-- 区域详情面板 -->
            <div class="region-details" id="regionDetails">
              <p class="hint">💡 点击黄色区域可精确调整其左右边界</p>
            </div>

            <!-- 统计信息 -->
            <div class="edit-stats" id="editStats">
              <div class="stat-item">
                <span class="stat-label">原始时长：</span>
                <span class="stat-value" id="originalDuration">00:00</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">剪辑后：</span>
                <span class="stat-value" id="editedDuration">00:00</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">删除时长：</span>
                <span class="stat-value" id="deletedDuration">00:00</span>
              </div>
            </div>
          </div>

          <div class="smart-edit-footer">
            <button class="btn-secondary" data-action="cancel">取消</button>
            <button class="btn-primary" data-action="confirm">
              ✓ 确认剪辑（黄色区域将被删除）
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(this.overlay);

      // 获取元素引用
      this.videoElement = this.overlay.querySelector('#smartEditVideo');
      this.canvasElement = this.overlay.querySelector('#regionsCanvas');
      this.playheadElement = this.overlay.querySelector('#playhead');
    },

    /**
     * 绑定事件
     */
    bindEvents() {
      // 按钮点击
      this.overlay.addEventListener('click', (e) => {
        const action = e.target.closest('[data-action]')?.dataset.action;

        switch (action) {
          case 'close':
          case 'cancel':
            this.close();
            break;
          case 'play':
            this.togglePlay();
            break;
          case 'confirm':
            this.confirmEdit();
            break;
          case 'zoomIn':
            this.zoom(1.2);
            break;
          case 'zoomOut':
            this.zoom(0.8);
            break;
        }
      });

      // 视频时间更新
      this.videoElement.addEventListener('timeupdate', () => {
        this.currentTime = this.videoElement.currentTime * 1000; // 转为毫秒
        this.updatePlayhead();
        this.checkSkipRegion();
      });

      // 视频加载完成
      this.videoElement.addEventListener('loadedmetadata', () => {
        this.updateStats();
      });

      // Canvas点击事件（选择区域）
      this.canvasElement.addEventListener('click', (e) => {
        const rect = this.canvasElement.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const region = this.findRegionAtX(x);

        if (region && region.type === 'delete') {
          this.selectRegion(region);
        }
      });
    },

    /**
     * 渲染时间线（绘制黄/蓝区域）
     */
    renderTimeline() {
      const canvas = this.canvasElement;
      const ctx = canvas.getContext('2d');

      // 设置canvas尺寸
      const container = canvas.parentElement;
      canvas.width = container.clientWidth;
      canvas.height = 80;

      const width = canvas.width;
      const height = canvas.height;

      // 清空
      ctx.clearRect(0, 0, width, height);

      if (this.regions.length === 0) return;

      // 计算总时长
      const totalDuration = Math.max(...this.regions.map(r => r.endMs));

      // 绘制每个区域
      for (const region of this.regions) {
        const x = (region.startMs / totalDuration) * width;
        const w = ((region.endMs - region.startMs) / totalDuration) * width;

        // 设置颜色
        ctx.fillStyle = region.type === 'delete' ? '#FFC107' : '#2196F3';
        ctx.fillRect(x, 0, w, height);

        // 绘制边框
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, 0, w, height);

        // 黄色区域显示原因文本
        if (region.type === 'delete' && w > 50) {
          ctx.fillStyle = '#333';
          ctx.font = '11px sans-serif';
          ctx.fillText(region.reason || '删除', x + 4, 20);
        }
      }
    },

    /**
     * 更新播放头位置
     */
    updatePlayhead() {
      if (!this.playheadElement || this.regions.length === 0) return;

      const totalDuration = Math.max(...this.regions.map(r => r.endMs));
      const percent = (this.currentTime / totalDuration) * 100;

      this.playheadElement.style.left = `${percent}%`;

      // 更新时间显示
      const currentEl = this.overlay.querySelector('#currentTime');
      if (currentEl) {
        currentEl.textContent = this.formatTime(this.currentTime);
      }
    },

    /**
     * 检查是否需要跳过黄色区域
     */
    checkSkipRegion() {
      if (!this.isPlaying) return;

      const currentRegion = this.regions.find(
        r => this.currentTime >= r.startMs && this.currentTime < r.endMs
      );

      if (currentRegion && currentRegion.type === 'delete') {
        // 跳过黄色区域，跳到该区域的结束时间
        console.log(`跳过黄色区域: ${currentRegion.startMs} -> ${currentRegion.endMs}`);
        this.videoElement.currentTime = currentRegion.endMs / 1000;
      }
    },

    /**
     * 切换播放/暂停
     */
    togglePlay() {
      if (this.isPlaying) {
        this.videoElement.pause();
        this.isPlaying = false;
        this.overlay.querySelector('[data-action="play"]').textContent = '▶ 播放预览';
      } else {
        this.videoElement.play();
        this.isPlaying = true;
        this.overlay.querySelector('[data-action="play"]').textContent = '⏸ 暂停';
      }
    },

    /**
     * 选择一个区域进行编辑
     */
    selectRegion(region) {
      const detailsEl = this.overlay.querySelector('#regionDetails');

      detailsEl.innerHTML = `
        <div class="region-editor">
          <h4>调整删除区域</h4>
          <p class="region-info">原因: ${region.reason || '未知'}</p>

          <div class="boundary-editor">
            <label>
              <span>左边界（开始时间）：</span>
              <input
                type="number"
                data-region-id="${region.id}"
                data-boundary="start"
                value="${region.startMs}"
                step="10"
                min="0"
              />
              <span class="time-hint">${this.formatTime(region.startMs)}</span>
            </label>

            <label>
              <span>右边界（结束时间）：</span>
              <input
                type="number"
                data-region-id="${region.id}"
                data-boundary="end"
                value="${region.endMs}"
                step="10"
                min="${region.startMs}"
              />
              <span class="time-hint">${this.formatTime(region.endMs)}</span>
            </label>
          </div>

          <div class="editor-actions">
            <button class="btn-secondary" data-action="cancelEdit">取消</button>
            <button class="btn-primary" data-action="saveEdit">保存调整</button>
          </div>
        </div>
      `;

      // 绑定保存事件
      detailsEl.querySelector('[data-action="saveEdit"]')?.addEventListener('click', () => {
        this.saveRegionEdit(region.id);
      });

      detailsEl.querySelector('[data-action="cancelEdit"]')?.addEventListener('click', () => {
        detailsEl.innerHTML = '<p class="hint">💡 点击黄色区域可精确调整其左右边界</p>';
      });
    },

    /**
     * 保存区域编辑
     */
    async saveRegionEdit(regionId) {
      const startInput = this.overlay.querySelector(`[data-region-id="${regionId}"][data-boundary="start"]`);
      const endInput = this.overlay.querySelector(`[data-region-id="${regionId}"][data-boundary="end"]`);

      const newStartMs = parseInt(startInput.value, 10);
      const newEndMs = parseInt(endInput.value, 10);

      if (newStartMs >= newEndMs) {
        alert('开始时间必须小于结束时间');
        return;
      }

      try {
        // 调用后端API更新区域
        const updated = await window.desktopApi?.smartEdit?.updateRegionBounds(
          this.projectRoot,
          regionId,
          { startMs: newStartMs, endMs: newEndMs }
        );

        if (updated) {
          this.regions = updated;
          this.renderTimeline();
          this.updateStats();

          // 清除编辑面板
          const detailsEl = this.overlay.querySelector('#regionDetails');
          detailsEl.innerHTML = '<p class="success">✓ 调整已保存</p>';

          setTimeout(() => {
            detailsEl.innerHTML = '<p class="hint">💡 点击黄色区域可精确调整其左右边界</p>';
          }, 2000);
        }
      } catch (err) {
        console.error('保存区域调整失败:', err);
        alert('保存失败: ' + err.message);
      }
    },

    /**
     * 更新统计信息
     */
    updateStats() {
      const originalMs = this.videoElement.duration * 1000;
      const deletedMs = this.regions
        .filter(r => r.type === 'delete')
        .reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
      const editedMs = originalMs - deletedMs;

      this.overlay.querySelector('#originalDuration').textContent = this.formatTime(originalMs);
      this.overlay.querySelector('#editedDuration').textContent = this.formatTime(editedMs);
      this.overlay.querySelector('#deletedDuration').textContent = this.formatTime(deletedMs);
      this.overlay.querySelector('#totalTime').textContent = this.formatTime(originalMs);
    },

    /**
     * 根据X坐标查找区域
     */
    findRegionAtX(x) {
      const canvas = this.canvasElement;
      const totalDuration = Math.max(...this.regions.map(r => r.endMs));
      const clickTimeMs = (x / canvas.width) * totalDuration;

      return this.regions.find(r => clickTimeMs >= r.startMs && clickTimeMs < r.endMs);
    },

    /**
     * 缩放时间线
     */
    zoom(factor) {
      // TODO: 实现时间线缩放
      console.log('Zoom:', factor);
    },

    /**
     * 确认剪辑
     */
    async confirmEdit() {
      if (!confirm('确认剪辑吗？黄色区域将被永久删除。')) {
        return;
      }

      try {
        // 调用后端执行剪辑
        const result = await window.desktopApi?.smartEdit?.executeEdit(this.projectRoot);

        if (result) {
          // 关闭窗口
          this.close();

          // 调用完成回调
          if (this.onComplete) {
            this.onComplete(result);
          }
        }
      } catch (err) {
        console.error('执行剪辑失败:', err);
        alert('剪辑失败: ' + err.message);
      }
    },

    /**
     * 关闭窗口
     */
    close() {
      if (this.videoElement) {
        this.videoElement.pause();
      }
      if (this.overlay) {
        this.overlay.remove();
        this.overlay = null;
      }
    },

    /**
     * 格式化时间显示
     */
    formatTime(ms) {
      if (isNaN(ms) || ms === null) return '00:00';

      const totalSeconds = Math.floor(ms / 1000);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;

      return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    },
  };

  // 导出到全局
  window.SmartEditModal = SmartEditModal;
})();
