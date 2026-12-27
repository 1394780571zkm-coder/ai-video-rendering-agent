/**
 * 粗剪管理器 - 黄色标记区域系统
 *
 * 功能：
 * 1. 标记需要删除的区域为黄色
 * 2. 播放时自动跳过黄色区域
 * 3. 用户可精确调节黄色区域边界
 * 4. 确认后真正执行剪辑
 */

class RoughCutManager {
  constructor(editingWorkbench) {
    this.workbench = editingWorkbench;
    this.markedRegions = []; // 黄色标记区域
    this.isPlaying = false;
    this.playbackCheckInterval = null;

    this.initializeUI();
  }

  /**
   * 初始化UI元素
   */
  initializeUI() {
    // 创建粗剪工具栏
    const roughCutToolbar = document.createElement('div');
    roughCutToolbar.className = 'rough-cut-toolbar';
    roughCutToolbar.innerHTML = `
      <div class="toolbar-section">
        <h3>🎬 粗剪模式</h3>
        <button class="btn-icon" id="btnToggleRoughCut" title="切换粗剪模式">
          <span>✂️</span>
        </button>
      </div>
      <div class="toolbar-section">
        <button class="btn-primary" id="btnAutoMarkRegions" disabled>
          <span>🤖</span>
          <span>AI自动标记</span>
        </button>
        <button class="btn-secondary" id="btnManualMark" disabled>
          <span>✏️</span>
          <span>手动标记</span>
        </button>
      </div>
      <div class="toolbar-section">
        <button class="btn-primary" id="btnConfirmCut" disabled>
          <span>✅</span>
          <span>确认剪辑</span>
        </button>
        <button class="btn-secondary" id="btnClearMarks">
          <span>🗑️</span>
          <span>清除标记</span>
        </button>
      </div>
      <div class="toolbar-info">
        <span>已标记: <strong id="markedCount">0</strong> 个区域</span>
        <span>总时长: <strong id="markedDuration">0.0</strong> 秒</span>
      </div>
    `;

    // 插入到时间轴上方
    const timelineContainer = document.querySelector('.timeline-container');
    timelineContainer.insertBefore(roughCutToolbar, timelineContainer.firstChild);

    this.bindEvents();
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // AI自动标记
    document.getElementById('btnAutoMarkRegions').addEventListener('click', () => {
      this.autoMarkRegions();
    });

    // 手动标记
    document.getElementById('btnManualMark').addEventListener('click', () => {
      this.startManualMarking();
    });

    // 确认剪辑
    document.getElementById('btnConfirmCut').addEventListener('click', () => {
      this.confirmCut();
    });

    // 清除标记
    document.getElementById('btnClearMarks').addEventListener('click', () => {
      this.clearAllMarks();
    });

    // 监听播放状态
    this.workbench.videoPlayer.addEventListener('play', () => {
      this.startPlaybackMonitoring();
    });

    this.workbench.videoPlayer.addEventListener('pause', () => {
      this.stopPlaybackMonitoring();
    });

    this.workbench.videoPlayer.addEventListener('ended', () => {
      this.stopPlaybackMonitoring();
    });
  }

  /**
   * AI自动标记需要删除的区域
   */
  async autoMarkRegions() {
    if (!this.workbench.project.aiAnalysis) {
      alert('请先运行AI分析');
      return;
    }

    this.workbench.updateStatus('AI正在标记需要删除的区域...');

    const analysis = this.workbench.project.aiAnalysis;

    // 根据AI建议标记区域
    if (analysis.suggestions) {
      for (const suggestion of analysis.suggestions) {
        if (suggestion.type === 'cut') {
          this.addMarkedRegion({
            startTime: suggestion.startTime,
            endTime: suggestion.endTime,
            reason: suggestion.reason || '建议删除',
            confidence: suggestion.confidence || 0.8,
          });
        }
      }
    }

    // 标记问题区域
    if (analysis.issues) {
      for (const issue of analysis.issues) {
        if (issue.severity === 'high' && issue.type !== 'noise') {
          this.addMarkedRegion({
            startTime: issue.startTime,
            endTime: issue.endTime,
            reason: issue.description,
            confidence: 0.7,
          });
        }
      }
    }

    this.renderMarkedRegions();
    this.updateStatistics();
    this.workbench.updateStatus(`已标记 ${this.markedRegions.length} 个区域`);

    // 启用确认按钮
    document.getElementById('btnConfirmCut').disabled = false;
  }

  /**
   * 添加标记区域
   */
  addMarkedRegion(region) {
    const newRegion = {
      id: `region_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      startTime: region.startTime,
      endTime: region.endTime,
      reason: region.reason || '待删除区域',
      confidence: region.confidence || 1.0,
      adjustable: true,
    };

    this.markedRegions.push(newRegion);
    this.markedRegions.sort((a, b) => a.startTime - b.startTime);

    return newRegion;
  }

  /**
   * 在时间轴上渲染标记区域
   */
  renderMarkedRegions() {
    // 移除旧的标记
    document.querySelectorAll('.marked-region').forEach(el => el.remove());

    const timelineScale = this.workbench.timelineScale;
    const timelineContainer = document.querySelector('.timeline-tracks');

    this.markedRegions.forEach(region => {
      const marker = document.createElement('div');
      marker.className = 'marked-region';
      marker.dataset.regionId = region.id;
      marker.style.left = `${region.startTime * timelineScale}px`;
      marker.style.width = `${(region.endTime - region.startTime) * timelineScale}px`;

      marker.innerHTML = `
        <div class="region-handles">
          <div class="handle handle-left" data-handle="left"></div>
          <div class="handle handle-right" data-handle="right"></div>
        </div>
        <div class="region-label">
          <span class="icon">⚠️</span>
          <span>${region.reason}</span>
          <button class="btn-remove" data-action="remove">✖</button>
        </div>
        <div class="region-time">
          ${this.formatTime(region.startTime)} - ${this.formatTime(region.endTime)}
        </div>
      `;

      // 点击区域显示详情
      marker.addEventListener('click', (e) => {
        if (!e.target.closest('.handle') && !e.target.closest('.btn-remove')) {
          this.showRegionDetails(region);
        }
      });

      // 删除按钮
      marker.querySelector('.btn-remove').addEventListener('click', (e) => {
        e.stopPropagation();
        this.removeMarkedRegion(region.id);
      });

      // 拖拽调节边界
      this.makeRegionAdjustable(marker, region);

      timelineContainer.appendChild(marker);
    });
  }

  /**
   * 使区域可调节
   */
  makeRegionAdjustable(markerElement, region) {
    const handles = markerElement.querySelectorAll('.handle');

    handles.forEach(handle => {
      const handleType = handle.dataset.handle; // 'left' or 'right'
      let isDragging = false;
      let startX = 0;
      let startTime = 0;

      handle.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        isDragging = true;
        startX = e.clientX;
        startTime = handleType === 'left' ? region.startTime : region.endTime;

        document.body.style.cursor = 'ew-resize';
      });

      document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;

        const deltaX = e.clientX - startX;
        const deltaTime = deltaX / this.workbench.timelineScale;
        const newTime = startTime + deltaTime;

        // 更新区域时间
        if (handleType === 'left') {
          region.startTime = Math.max(0, Math.min(newTime, region.endTime - 0.1));
        } else {
          const maxDuration = this.workbench.videoPlayer.duration || 1000;
          region.endTime = Math.min(maxDuration, Math.max(newTime, region.startTime + 0.1));
        }

        this.renderMarkedRegions();
        this.updateStatistics();
      });

      document.addEventListener('mouseup', () => {
        if (isDragging) {
          isDragging = false;
          document.body.style.cursor = 'default';
          this.workbench.updateStatus('区域边界已调整');
        }
      });
    });
  }

  /**
   * 显示区域详情
   */
  showRegionDetails(region) {
    const details = `
      区域ID: ${region.id}
      开始时间: ${this.formatTime(region.startTime)}
      结束时间: ${this.formatTime(region.endTime)}
      时长: ${(region.endTime - region.startTime).toFixed(2)} 秒
      原因: ${region.reason}
      置信度: ${(region.confidence * 100).toFixed(0)}%
    `;

    alert(details);

    // 跳转到该区域
    this.workbench.videoPlayer.currentTime = region.startTime;
  }

  /**
   * 移除标记区域
   */
  removeMarkedRegion(regionId) {
    this.markedRegions = this.markedRegions.filter(r => r.id !== regionId);
    this.renderMarkedRegions();
    this.updateStatistics();
  }

  /**
   * 清除所有标记
   */
  clearAllMarks() {
    if (this.markedRegions.length === 0) return;

    if (confirm(`确定清除所有 ${this.markedRegions.length} 个标记区域吗？`)) {
      this.markedRegions = [];
      this.renderMarkedRegions();
      this.updateStatistics();
      document.getElementById('btnConfirmCut').disabled = true;
      this.workbench.updateStatus('已清除所有标记');
    }
  }

  /**
   * 更新统计信息
   */
  updateStatistics() {
    const count = this.markedRegions.length;
    const totalDuration = this.markedRegions.reduce((sum, r) => {
      return sum + (r.endTime - r.startTime);
    }, 0);

    document.getElementById('markedCount').textContent = count;
    document.getElementById('markedDuration').textContent = totalDuration.toFixed(1);
  }

  /**
   * 播放监控 - 自动跳过黄色区域
   */
  startPlaybackMonitoring() {
    this.isPlaying = true;

    this.playbackCheckInterval = setInterval(() => {
      const currentTime = this.workbench.videoPlayer.currentTime;

      // 检查是否在黄色区域内
      const inRegion = this.markedRegions.find(region => {
        return currentTime >= region.startTime && currentTime < region.endTime;
      });

      if (inRegion) {
        // 跳到区域结束位置
        console.log(`跳过标记区域: ${this.formatTime(inRegion.startTime)} - ${this.formatTime(inRegion.endTime)}`);
        this.workbench.videoPlayer.currentTime = inRegion.endTime;
      }
    }, 100); // 每100ms检查一次
  }

  /**
   * 停止播放监控
   */
  stopPlaybackMonitoring() {
    this.isPlaying = false;
    if (this.playbackCheckInterval) {
      clearInterval(this.playbackCheckInterval);
      this.playbackCheckInterval = null;
    }
  }

  /**
   * 确认剪辑 - 真正执行剪辑
   */
  async confirmCut() {
    if (this.markedRegions.length === 0) {
      alert('没有标记的区域');
      return;
    }

    const totalDuration = this.markedRegions.reduce((sum, r) => {
      return sum + (r.endTime - r.startTime);
    }, 0);

    const message = `
      确认要剪辑吗？

      将删除 ${this.markedRegions.length} 个区域
      总共 ${totalDuration.toFixed(1)} 秒

      剪辑后无法撤销！
    `;

    if (!confirm(message)) {
      return;
    }

    this.workbench.updateStatus('正在执行剪辑...');

    try {
      // 生成剪辑后的片段列表（蓝色区域）
      const keepRegions = this.generateKeepRegions();

      // 保存到项目
      this.workbench.project.cutRegions = {
        marked: this.markedRegions,
        keep: keepRegions,
        appliedAt: Date.now(),
      };

      // 更新时间轴显示
      this.renderKeepRegions(keepRegions);

      // 解锁后续功能
      this.unlockAdvancedFeatures();

      this.workbench.updateStatus('剪辑完成！现在可以进行文稿校对');

      // 提示用户进行文稿校对
      setTimeout(() => {
        if (confirm('剪辑完成！是否现在进行文稿校对和内容承载？')) {
          this.workbench.startManuscriptAlignment();
        }
      }, 500);

    } catch (error) {
      console.error('剪辑失败:', error);
      alert('剪辑失败: ' + error.message);
      this.workbench.updateStatus('剪辑失败');
    }
  }

  /**
   * 生成保留的区域（蓝色区域）
   */
  generateKeepRegions() {
    const keepRegions = [];
    const videoDuration = this.workbench.videoPlayer.duration;
    let currentTime = 0;

    // 按时间顺序处理
    const sortedMarked = [...this.markedRegions].sort((a, b) => a.startTime - b.startTime);

    sortedMarked.forEach(marked => {
      // 如果有间隙，添加保留区域
      if (currentTime < marked.startTime) {
        keepRegions.push({
          id: `keep_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          startTime: currentTime,
          endTime: marked.startTime,
          duration: marked.startTime - currentTime,
        });
      }
      currentTime = marked.endTime;
    });

    // 最后一段
    if (currentTime < videoDuration) {
      keepRegions.push({
        id: `keep_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        startTime: currentTime,
        endTime: videoDuration,
        duration: videoDuration - currentTime,
      });
    }

    return keepRegions;
  }

  /**
   * 渲染保留区域（蓝色）
   */
  renderKeepRegions(keepRegions) {
    // 移除旧的
    document.querySelectorAll('.keep-region').forEach(el => el.remove());

    const timelineScale = this.workbench.timelineScale;
    const timelineContainer = document.querySelector('.timeline-tracks');

    keepRegions.forEach((region, index) => {
      const keeper = document.createElement('div');
      keeper.className = 'keep-region';
      keeper.style.left = `${region.startTime * timelineScale}px`;
      keeper.style.width = `${region.duration * timelineScale}px`;
      keeper.innerHTML = `
        <div class="region-label">
          <span>片段 ${index + 1}</span>
          <span>${region.duration.toFixed(1)}s</span>
        </div>
      `;

      timelineContainer.appendChild(keeper);
    });

    // 隐藏黄色标记
    document.querySelectorAll('.marked-region').forEach(el => {
      el.style.opacity = '0.3';
    });
  }

  /**
   * 解锁高级功能
   */
  unlockAdvancedFeatures() {
    // 启用文稿校对按钮
    const btnProofread = document.getElementById('btnProofread');
    if (btnProofread) {
      btnProofread.disabled = false;
      btnProofread.classList.add('unlocked');
    }

    // 显示提示
    this.workbench.showNotification('✅ 粗剪完成！文稿校对功能已解锁', 'success');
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
   * 手动标记（待实现）
   */
  startManualMarking() {
    alert('手动标记功能：\n1. 播放到要标记的位置\n2. 按下空格键标记开始\n3. 再次按空格键标记结束');
  }

  /**
   * 启用AI标记按钮（在AI分析完成后调用）
   */
  enableAIMarking() {
    document.getElementById('btnAutoMarkRegions').disabled = false;
    document.getElementById('btnManualMark').disabled = false;
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = RoughCutManager;
}
