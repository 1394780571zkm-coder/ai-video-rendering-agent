// 剪辑工作台主逻辑
// 注意：需要先加载 ai-processor.js
class EditingWorkbench {
  constructor() {
    // 初始化AI处理器（使用FunASR进行语音识别）
    this.aiProcessor = new AIProcessor();

    // 内容承载对照系统
    this.carryingSystem = null;
    this.carryingUI = null;

    this.project = {
      name: '未命名项目',
      recordings: [],
      timeline: {
        tracks: [],
        duration: 0,
      },
      aiAnalysis: null,
      manuscript: [], // 原始文稿
    };

    this.selectedClip = null;
    this.timelineScale = 100; // 像素/秒
    this.currentTime = 0;
    this.isPlaying = false;

    this.initializeElements();
    this.bindEvents();
    this.loadStoredConfig();
  }

  /**
   * 初始化DOM元素引用
   */
  initializeElements() {
    // 视频播放器
    this.videoPlayer = document.getElementById('videoPlayer');
    this.previewOverlay = document.getElementById('previewOverlay');

    // 按钮
    this.btnPlayPause = document.getElementById('btnPlayPause');
    this.btnStop = document.getElementById('btnStop');
    this.btnMute = document.getElementById('btnMute');
    this.btnAIProcess = document.getElementById('btnAIProcess');
    this.btnExport = document.getElementById('btnExport');
    this.btnSaveProject = document.getElementById('btnSaveProject');

    // 时间轴
    this.timelineTracks = document.getElementById('timelineTracks');
    this.timelinePlayhead = document.getElementById('timelinePlayhead');
    this.timelineRuler = document.getElementById('timelineRuler');

    // AI面板
    this.aiSuggestionsPanel = document.getElementById('aiSuggestionsPanel');
    this.suggestionsList = document.getElementById('suggestionsList');

    // 模态框
    this.aiProcessModal = document.getElementById('aiProcessModal');
    this.exportModal = document.getElementById('exportModal');

    // 状态
    this.statusMessage = document.getElementById('statusMessage');
    this.currentTimeDisplay = document.getElementById('currentTime');
    this.totalTimeDisplay = document.getElementById('totalTime');
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // 播放控制
    this.btnPlayPause.addEventListener('click', () => this.togglePlayPause());
    this.btnStop.addEventListener('click', () => this.stop());
    this.btnMute.addEventListener('click', () => this.toggleMute());

    // 导入媒体
    document.getElementById('btnImportMedia').addEventListener('click', () => {
      this.importMedia();
    });

    // AI处理
    this.btnAIProcess.addEventListener('click', () => {
      this.startAIProcessing();
    });

    // 导出
    this.btnExport.addEventListener('click', () => {
      this.showExportDialog();
    });

    document.getElementById('btnStartExport').addEventListener('click', () => {
      this.startExport();
    });

    document.getElementById('btnCloseExport').addEventListener('click', () => {
      this.exportModal.style.display = 'none';
    });

    // 保存项目
    this.btnSaveProject.addEventListener('click', () => {
      this.saveProject();
    });

    // 内容承载对照按钮
    const btnCarrying = document.getElementById('btnCarrying');
    if (btnCarrying) {
      btnCarrying.addEventListener('click', () => {
        this.openCarryingSystem();
      });
    }

    // 视频播放器事件
    this.videoPlayer.addEventListener('timeupdate', () => {
      this.updatePlayheadPosition();
    });

    this.videoPlayer.addEventListener('loadedmetadata', () => {
      this.updateTotalTime();
      this.generateTimelineRuler();
    });

    // 时间轴缩放
    document.getElementById('btnTimelineZoomIn').addEventListener('click', () => {
      this.zoomTimeline(1.2);
    });

    document.getElementById('btnTimelineZoomOut').addEventListener('click', () => {
      this.zoomTimeline(0.8);
    });

    // 面板切换
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        this.switchTab(e.target.dataset.tab);
      });
    });

    // 时间轴点击
    this.timelineRuler.addEventListener('click', (e) => {
      this.seekToPosition(e);
    });

    // 剪辑片段拖拽（简化版）
    this.timelineTracks.addEventListener('mousedown', (e) => {
      if (e.target.classList.contains('timeline-clip')) {
        this.startDraggingClip(e);
      }
    });

    // AI建议按钮
    document.getElementById('btnApplyAll').addEventListener('click', () => {
      this.applyAllHighPrioritySuggestions();
    });

    document.getElementById('btnCloseAI').addEventListener('click', () => {
      this.aiSuggestionsPanel.style.display = 'none';
    });

    // 快捷键
    document.addEventListener('keydown', (e) => {
      this.handleKeyPress(e);
    });

    // 导航按钮
    document.getElementById('btnManuscript').addEventListener('click', () => {
      window.location.href = '../manuscript-assistant/manuscript-assistant.html';
    });

    document.getElementById('btnRecorder').addEventListener('click', () => {
      window.location.href = '../recording-studio/recording-studio.html';
    });
  }

  /**
   * 加载存储的配置
   */
  loadStoredConfig() {
    const config = localStorage.getItem('ai_config');
    if (config) {
      try {
        const parsed = JSON.parse(config);
        this.aiProcessor.initialize(parsed);
      } catch (error) {
        console.error('加载AI配置失败:', error);
      }
    }

    // 尝试加载最近的录制
    const lastRecording = localStorage.getItem('last_recording');
    if (lastRecording) {
      try {
        const recording = JSON.parse(lastRecording);
        this.loadRecording(recording);
      } catch (error) {
        console.error('加载录制失败:', error);
      }
    }
  }

  /**
   * 导入媒体文件
   */
  async importMedia() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/*,audio/*';
    input.multiple = true;

    input.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files);

      for (const file of files) {
        await this.addMediaToProject(file);
      }

      this.updateMediaList();
      this.updateStatus(`导入了 ${files.length} 个文件`);
    });

    input.click();
  }

  /**
   * 添加媒体到项目
   */
  async addMediaToProject(file) {
    const url = URL.createObjectURL(file);

    const media = {
      id: `media_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      name: file.name,
      type: file.type.startsWith('video') ? 'video' : 'audio',
      url: url,
      file: file,
      duration: 0,
    };

    // 获取时长
    if (media.type === 'video') {
      media.duration = await this.getVideoDuration(url);

      // 自动加载第一个视频到播放器
      if (!this.videoPlayer.src) {
        this.loadVideoToPlayer(media);
      }
    }

    this.project.recordings.push(media);
  }

  /**
   * 获取视频时长
   */
  getVideoDuration(url) {
    return new Promise((resolve) => {
      const video = document.createElement('video');
      video.src = url;
      video.addEventListener('loadedmetadata', () => {
        resolve(video.duration);
      });
    });
  }

  /**
   * 加载视频到播放器
   */
  loadVideoToPlayer(media) {
    this.videoPlayer.src = media.url;
    this.previewOverlay.style.display = 'none';
    this.videoPlayer.style.display = 'block';

    // 添加到时间轴
    this.addClipToTimeline(media, 'video-1', 0);
  }

  /**
   * 添加片段到时间轴
   */
  addClipToTimeline(media, trackId, startTime) {
    const track = document.querySelector(`[data-track-id="${trackId}"]`);
    if (!track) return;

    const clip = document.createElement('div');
    clip.className = 'timeline-clip';
    clip.dataset.clipId = media.id;
    clip.dataset.startTime = startTime;
    clip.dataset.duration = media.duration;
    clip.textContent = media.name;

    // 定位
    clip.style.left = `${startTime * this.timelineScale}px`;
    clip.style.width = `${media.duration * this.timelineScale}px`;

    clip.addEventListener('click', (e) => {
      e.stopPropagation();
      this.selectClip(clip);
    });

    track.appendChild(clip);
  }

  /**
   * 选择片段
   */
  selectClip(clip) {
    // 取消之前的选择
    document.querySelectorAll('.timeline-clip.selected').forEach(c => {
      c.classList.remove('selected');
    });

    clip.classList.add('selected');
    this.selectedClip = clip;

    // 显示属性面板
    this.showClipProperties(clip);
  }

  /**
   * 显示片段属性
   */
  showClipProperties(clip) {
    const propertiesContent = document.getElementById('propertiesContent');

    const clipId = clip.dataset.clipId;
    const media = this.project.recordings.find(r => r.id === clipId);

    if (!media) return;

    propertiesContent.innerHTML = `
      <div class="property-group">
        <label>名称</label>
        <input type="text" value="${media.name}" class="property-input" readonly />
      </div>

      <div class="property-group">
        <label>类型</label>
        <input type="text" value="${media.type}" class="property-input" readonly />
      </div>

      <div class="property-group">
        <label>时长</label>
        <input type="text" value="${this.formatTime(media.duration)}" class="property-input" readonly />
      </div>

      <div class="property-group">
        <label>开始时间</label>
        <input type="number" value="${clip.dataset.startTime}" class="property-input" step="0.1" />
      </div>

      <div class="property-group">
        <label>持续时间</label>
        <input type="number" value="${clip.dataset.duration}" class="property-input" step="0.1" />
      </div>
    `;
  }

  /**
   * 更新媒体列表
   */
  updateMediaList() {
    const mediaList = document.getElementById('mediaList');

    if (this.project.recordings.length === 0) {
      mediaList.innerHTML = `
        <div class="empty-state">
          <p>📦 暂无媒体文件</p>
          <p class="hint">点击上方 ➕ 导入</p>
        </div>
      `;
      return;
    }

    mediaList.innerHTML = '';

    this.project.recordings.forEach(media => {
      const item = document.createElement('div');
      item.className = 'media-item';
      item.innerHTML = `
        <div class="media-thumbnail">
          ${media.type === 'video' ? '🎬' : '🎵'}
        </div>
        <div class="media-info">
          <div class="media-name" title="${media.name}">${media.name}</div>
          <div class="media-duration">${this.formatTime(media.duration)}</div>
        </div>
      `;

      item.addEventListener('click', () => {
        if (media.type === 'video') {
          this.loadVideoToPlayer(media);
        }
      });

      mediaList.appendChild(item);
    });
  }

  /**
   * 播放/暂停
   */
  togglePlayPause() {
    if (this.videoPlayer.paused) {
      this.videoPlayer.play();
      this.btnPlayPause.querySelector('.icon').textContent = '⏸️';
      this.isPlaying = true;
    } else {
      this.videoPlayer.pause();
      this.btnPlayPause.querySelector('.icon').textContent = '▶️';
      this.isPlaying = false;
    }
  }

  /**
   * 停止
   */
  stop() {
    this.videoPlayer.pause();
    this.videoPlayer.currentTime = 0;
    this.btnPlayPause.querySelector('.icon').textContent = '▶️';
    this.isPlaying = false;
  }

  /**
   * 静音/取消静音
   */
  toggleMute() {
    this.videoPlayer.muted = !this.videoPlayer.muted;
    this.btnMute.querySelector('span').textContent = this.videoPlayer.muted ? '🔇' : '🔊';
  }

  /**
   * 更新播放头位置
   */
  updatePlayheadPosition() {
    const currentTime = this.videoPlayer.currentTime;
    this.currentTime = currentTime;

    // 更新时间显示
    this.currentTimeDisplay.textContent = this.formatTime(currentTime);

    // 更新播放头位置
    const position = 200 + currentTime * this.timelineScale;
    this.timelinePlayhead.style.left = `${position}px`;
  }

  /**
   * 更新总时长
   */
  updateTotalTime() {
    this.totalTimeDisplay.textContent = this.formatTime(this.videoPlayer.duration);
  }

  /**
   * 生成时间轴标尺
   */
  generateTimelineRuler() {
    const duration = this.videoPlayer.duration || 60;
    const interval = 5; // 每5秒一个刻度

    this.timelineRuler.innerHTML = '';

    for (let time = 0; time <= duration; time += interval) {
      const tick = document.createElement('div');
      tick.style.position = 'absolute';
      tick.style.left = `${time * this.timelineScale}px`;
      tick.style.height = '100%';
      tick.style.borderLeft = '1px solid #444';
      tick.style.paddingLeft = '4px';
      tick.style.fontSize = '11px';
      tick.style.color = '#999';
      tick.textContent = this.formatTime(time);

      this.timelineRuler.appendChild(tick);
    }
  }

  /**
   * 跳转到指定位置
   */
  seekToPosition(e) {
    const rect = this.timelineRuler.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const time = x / this.timelineScale;

    this.videoPlayer.currentTime = time;
  }

  /**
   * 缩放时间轴
   */
  zoomTimeline(factor) {
    this.timelineScale *= factor;
    this.timelineScale = Math.max(10, Math.min(500, this.timelineScale));

    // 重新渲染时间轴
    this.generateTimelineRuler();
    this.updateClipPositions();
  }

  /**
   * 更新所有片段位置
   */
  updateClipPositions() {
    document.querySelectorAll('.timeline-clip').forEach(clip => {
      const startTime = parseFloat(clip.dataset.startTime);
      const duration = parseFloat(clip.dataset.duration);

      clip.style.left = `${startTime * this.timelineScale}px`;
      clip.style.width = `${duration * this.timelineScale}px`;
    });
  }

  /**
   * 切换标签页
   */
  switchTab(tabName) {
    // 切换按钮状态
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    // 切换内容
    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.toggle('active', content.id === `${tabName}Tab`);
    });
  }

  /**
   * 开始AI处理
   */
  async startAIProcessing() {
    if (this.project.recordings.length === 0) {
      alert('请先导入录制的视频');
      return;
    }

    if (!this.aiProcessor.apiKey) {
      alert('请先在设置中配置AI API密钥');
      return;
    }

    // 显示进度模态框
    this.aiProcessModal.style.display = 'flex';
    this.updateAIProgress(0, '正在提取音频...');

    try {
      const recording = this.project.recordings[0];

      // 获取文稿
      const manuscriptData = localStorage.getItem('current_manuscript');
      const manuscript = manuscriptData ? JSON.parse(manuscriptData) : { units: [] };

      // 更新进度
      this.updateAIProgress(20, '正在转录音频...');

      // 调用AI处理
      const analysis = await this.aiProcessor.analyzeRecording(recording.url, manuscript);

      this.updateAIProgress(80, '正在生成剪辑建议...');

      // 保存分析结果
      this.project.aiAnalysis = analysis;

      this.updateAIProgress(100, '分析完成！');

      // 延迟关闭并显示结果
      setTimeout(() => {
        this.aiProcessModal.style.display = 'none';
        this.showAISuggestions(analysis);
      }, 1000);

    } catch (error) {
      console.error('AI处理失败:', error);
      this.aiProcessModal.style.display = 'none';
      alert(`AI处理失败: ${error.message}`);
    }
  }

  /**
   * 更新AI处理进度
   */
  updateAIProgress(percentage, text) {
    document.getElementById('aiProgressFill').style.width = `${percentage}%`;
    document.getElementById('aiProgressText').textContent = text;
  }

  /**
   * 显示AI建议
   */
  showAISuggestions(analysis) {
    this.aiSuggestionsPanel.style.display = 'flex';

    // 更新统计
    document.getElementById('issueCount').textContent = analysis.analysis.issues.length;
    document.getElementById('suggestCount').textContent = analysis.editSuggestions.length;
    document.getElementById('qualityScore').textContent = analysis.analysis.overallQuality.score;

    // 显示建议列表
    this.suggestionsList.innerHTML = '';

    analysis.editSuggestions.forEach((suggestion, index) => {
      const item = document.createElement('div');
      item.className = `suggestion-item ${suggestion.priority === 3 ? 'high' : suggestion.priority === 2 ? 'medium' : 'low'}`;

      const severityMap = {
        3: '高优先级',
        2: '中优先级',
        1: '低优先级',
      };

      item.innerHTML = `
        <div class="suggestion-header">
          <span class="suggestion-type">${severityMap[suggestion.priority]} - ${suggestion.type}</span>
          <span class="suggestion-time">${this.formatTime(suggestion.startTime)} - ${this.formatTime(suggestion.endTime)}</span>
        </div>
        <div class="suggestion-description">${suggestion.reason}</div>
        <div class="suggestion-actions">
          <button class="btn-suggestion btn-apply" data-index="${index}">应用</button>
          <button class="btn-suggestion btn-skip">忽略</button>
        </div>
      `;

      // 绑定应用按钮
      item.querySelector('.btn-apply').addEventListener('click', () => {
        this.applySuggestion(suggestion);
      });

      item.querySelector('.btn-skip').addEventListener('click', () => {
        item.remove();
      });

      this.suggestionsList.appendChild(item);
    });

    // 在时间轴上标记
    this.markSuggestionsOnTimeline(analysis.editSuggestions);
  }

  /**
   * 在时间轴上标记建议
   */
  markSuggestionsOnTimeline(suggestions) {
    const track = document.querySelector('[data-track-id="video-1"]');
    if (!track) return;

    // 清除旧标记
    track.querySelectorAll('.cut-suggestion, .highlight').forEach(el => el.remove());

    // 添加新标记
    suggestions.forEach(suggestion => {
      const marker = document.createElement('div');
      marker.className = `timeline-clip ${suggestion.type === 'cut' ? 'cut-suggestion' : 'highlight'}`;
      marker.style.left = `${suggestion.startTime * this.timelineScale}px`;
      marker.style.width = `${(suggestion.endTime - suggestion.startTime) * this.timelineScale}px`;
      marker.textContent = suggestion.type === 'cut' ? '✂️ 建议删除' : '⭐ 优秀';

      track.appendChild(marker);
    });
  }

  /**
   * 应用建议
   */
  async applySuggestion(suggestion) {
    if (suggestion.type === 'cut') {
      // 在时间轴上执行剪切
      // 简化版：标记为已应用
      this.updateStatus(`已标记删除 ${this.formatTime(suggestion.startTime)} - ${this.formatTime(suggestion.endTime)}`);
    } else if (suggestion.type === 'highlight') {
      this.updateStatus(`已标记优秀片段 ${this.formatTime(suggestion.startTime)} - ${this.formatTime(suggestion.endTime)}`);
    }

    // 实际应用需要调用视频处理服务
  }

  /**
   * 应用所有高优先级建议
   */
  async applyAllHighPrioritySuggestions() {
    if (!this.project.aiAnalysis) return;

    const highPrioritySuggestions = this.project.aiAnalysis.editSuggestions.filter(s => s.priority === 3);

    if (highPrioritySuggestions.length === 0) {
      alert('没有高优先级建议');
      return;
    }

    if (!confirm(`确定要应用 ${highPrioritySuggestions.length} 个高优先级建议吗？`)) {
      return;
    }

    try {
      // 调用AI处理器应用建议
      const result = await this.aiProcessor.applyEditSuggestions(
        this.project.recordings[0].url,
        highPrioritySuggestions,
        { autoApplyAll: true }
      );

      this.updateStatus('已应用所有高优先级建议');
      alert('剪辑建议已应用！');
    } catch (error) {
      console.error('应用建议失败:', error);
      alert('应用建议失败: ' + error.message);
    }
  }

  /**
   * 显示导出对话框
   */
  showExportDialog() {
    if (this.project.recordings.length === 0) {
      alert('没有可导出的内容');
      return;
    }

    this.exportModal.style.display = 'flex';
  }

  /**
   * 开始导出
   */
  async startExport() {
    const format = document.getElementById('exportFormat').value;
    const resolution = document.getElementById('exportResolution').value;
    const frameRate = document.getElementById('exportFrameRate').value;
    const quality = document.getElementById('exportQuality').value;
    const embedSubtitles = document.getElementById('exportSubtitles').checked;

    this.exportModal.style.display = 'none';

    this.updateStatus('正在导出视频...');

    // 实际导出应调用后端FFmpeg服务
    // 简化版：直接下载原视频
    setTimeout(() => {
      this.updateStatus('导出完成！');
      alert('导出完成！（简化版：实际需要后端处理）');
    }, 2000);
  }

  /**
   * 保存项目
   */
  saveProject() {
    const projectData = JSON.stringify(this.project);
    localStorage.setItem('current_project', projectData);

    document.getElementById('projectStatus').textContent = '已保存';
    this.updateStatus('项目已保存');

    setTimeout(() => {
      document.getElementById('projectStatus').textContent = '未保存';
    }, 2000);
  }

  /**
   * 加载录制
   */
  async loadRecording(recording) {
    const media = {
      id: `media_${Date.now()}`,
      name: recording.fileName,
      type: 'video',
      url: recording.url,
      duration: recording.duration,
    };

    this.project.recordings.push(media);
    this.updateMediaList();
    this.loadVideoToPlayer(media);
  }

  /**
   * 快捷键处理
   */
  handleKeyPress(e) {
    // Space: 播放/暂停
    if (e.code === 'Space' && !e.target.matches('input, textarea')) {
      e.preventDefault();
      this.togglePlayPause();
    }

    // Left/Right: 前进/后退
    if (e.code === 'ArrowLeft') {
      this.videoPlayer.currentTime = Math.max(0, this.videoPlayer.currentTime - 5);
    }
    if (e.code === 'ArrowRight') {
      this.videoPlayer.currentTime = Math.min(this.videoPlayer.duration, this.videoPlayer.currentTime + 5);
    }

    // Ctrl+S: 保存
    if (e.ctrlKey && e.code === 'KeyS') {
      e.preventDefault();
      this.saveProject();
    }
  }

  /**
   * 更新状态消息
   */
  updateStatus(message) {
    this.statusMessage.textContent = message;
  }

  /**
   * 格式化时间
   */
  formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return '00:00:00';

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    return `${this.pad(hours)}:${this.pad(minutes)}:${this.pad(secs)}`;
  }

  pad(num) {
    return num.toString().padStart(2, '0');
  }

  /**
   * 开始拖拽片段（简化版）
   */
  startDraggingClip(e) {
    // 简化版：不实现拖拽逻辑
    console.log('开始拖拽片段');
  }

  /**
   * 打开内容承载对照系统
   */
  openCarryingSystem() {
    console.log('[Workbench] 打开内容承载对照系统');

    // 检查是否有AI分析结果
    if (!this.project.aiAnalysis || !this.project.aiAnalysis.transcript) {
      alert('⚠️ 请先进行AI分析，识别口播文本！');
      return;
    }

    // 创建模态窗口
    const modal = document.createElement('div');
    modal.className = 'modal-overlay active';
    modal.id = 'carryingModal';
    modal.innerHTML = `
      <div class="modal-container" style="width: 90%; height: 90%; max-width: none;">
        <div class="modal-header">
          <h3>📋 内容承载对照系统</h3>
          <button class="modal-close" id="btnCloseCarrying">×</button>
        </div>
        <div class="modal-body" style="padding: 0; height: calc(100% - 120px);">
          <div id="carryingContainer" style="height: 100%;"></div>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="btnCancelCarrying">关闭</button>
          <button class="btn-primary" id="btnApplyCarrying">应用到时间轴</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // 初始化内容承载系统
    if (!this.carryingSystem) {
      this.carryingSystem = new ContentCarryingSystem();
    }

    // 加载原始文稿
    if (this.project.manuscript && this.project.manuscript.length > 0) {
      this.carryingSystem.loadOriginalManuscript(this.project.manuscript);
    } else {
      // 如果没有原始文稿，提示用户
      console.warn('[Workbench] 没有原始文稿数据');
      this.carryingSystem.loadOriginalManuscript([]);
    }

    // 加载口播识别文本
    const transcript = this.project.aiAnalysis.transcript.map(seg => ({
      text: seg.text,
      startTime: seg.startTime,
      endTime: seg.endTime
    }));
    this.carryingSystem.loadSpokenTranscript(transcript);

    // 初始化UI
    const container = document.getElementById('carryingContainer');
    this.carryingUI = new ContentCarryingUI(
      container,
      this.carryingSystem,
      this.videoPlayer
    );

    // 绑定关闭事件
    document.getElementById('btnCloseCarrying').addEventListener('click', () => {
      this.closeCarryingSystem();
    });

    document.getElementById('btnCancelCarrying').addEventListener('click', () => {
      this.closeCarryingSystem();
    });

    document.getElementById('btnApplyCarrying').addEventListener('click', () => {
      this.applyCarryingResult();
    });
  }

  /**
   * 关闭内容承载对照系统
   */
  closeCarryingSystem() {
    const modal = document.getElementById('carryingModal');
    if (modal) {
      modal.remove();
    }
  }

  /**
   * 应用承载结果到时间轴
   */
  applyCarryingResult() {
    console.log('[Workbench] 应用承载结果到时间轴');

    // 获取承载后的文稿
    const carriedManuscript = this.carryingSystem.getCarriedManuscript();

    // 更新项目数据
    this.project.carriedManuscript = carriedManuscript;

    // 在时间轴上标记带附件的片段
    this.markCarriedSegments(carriedManuscript);

    alert(`✓ 承载结果已应用到时间轴！\n共有 ${carriedManuscript.filter(u => u.hasAttachments).length} 个片段带有素材标记。`);

    this.closeCarryingSystem();
  }

  /**
   * 在时间轴上标记带附件的片段
   */
  markCarriedSegments(carriedManuscript) {
    // 遍历承载结果，在时间轴上添加标记
    carriedManuscript.forEach(unit => {
      if (unit.hasAttachments) {
        // 在时间轴对应位置添加视觉标记
        this.addTimelineMarker(unit);
      }
    });

    console.log('[Workbench] 时间轴标记完成');
  }

  /**
   * 添加时间轴标记
   */
  addTimelineMarker(unit) {
    // 简化版：只打印日志
    console.log(`[Marker] ${unit.startTime.toFixed(1)}s: ${unit.carriedContent.length} 个素材`);
  }

  /**
   * 加载原始文稿（用于文稿写作功能）
   */
  loadManuscript(manuscript) {
    this.project.manuscript = manuscript;
    console.log(`[Workbench] 加载文稿: ${manuscript.length} 个单元`);
  }
}

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  window.workbench = new EditingWorkbench();
});
