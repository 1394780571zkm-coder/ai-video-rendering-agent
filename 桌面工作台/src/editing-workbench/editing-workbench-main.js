/**
 * 剪辑工作台 - 主入口文件
 * 集成所有模块，提供统一的工作流程
 */

class EditingWorkbench {
  constructor() {
    this.project = {
      name: '未命名项目',
      videoFile: null,
      asrResult: null, // FunASR识别结果
      alignedManuscript: null, // 对齐后的文稿
      roughCutMarks: [], // 粗剪标记
      timeline: {
        tracks: [],
        duration: 0,
      },
    };

    this.currentTime = 0;
    this.isPlaying = false;
    this.featureUnlocked = false;

    // 模块引用（稍后初始化）
    this.aiProcessor = null;
    this.manuscriptAlignment = null;
    this.roughCutManager = null;
    this.timelineManager = null;

    this.initializeUI();
    this.initialize();
  }

  /**
   * 初始化UI
   */
  initializeUI() {
    const workbenchContainer = document.createElement('div');
    workbenchContainer.className = 'editing-workbench';
    workbenchContainer.id = 'editingWorkbench';

    workbenchContainer.innerHTML = `
      <!-- 顶部工具栏 -->
      <div class="toolbar">
        <div class="toolbar-section">
          <h3>📂 项目</h3>
          <button class="btn-primary" id="btnImportVideo">
            <span>📹</span>
            <span>导入视频</span>
          </button>
          <button class="btn-secondary" id="btnSaveProject">
            <span>💾</span>
            <span>保存项目</span>
          </button>
        </div>

        <div class="toolbar-section">
          <h3>🎤 语音识别</h3>
          <button class="btn-primary" id="btnStartASR">
            <span>🎙️</span>
            <span>开始识别</span>
          </button>
          <button class="btn-primary" id="btnManuscriptAlign">
            <span>📋</span>
            <span>文稿对照</span>
          </button>
        </div>

        <div class="toolbar-section">
          <h3>✂️ 剪辑</h3>
          <button class="btn-primary" id="btnRoughCut">
            <span>🎬</span>
            <span>粗剪模式</span>
          </button>
          <button class="btn-primary" id="btnUnitManagement" disabled>
            <span>🧩</span>
            <span>单元管理</span>
          </button>
        </div>

        <div class="toolbar-section">
          <h3>🤖 AI</h3>
          <button class="btn-primary" id="btnAtomicSkills" disabled>
            <span>⚛️</span>
            <span>原子化技能</span>
          </button>
          <button class="btn-primary" id="btnAnimationEngine" disabled>
            <span>🎨</span>
            <span>动画渲染</span>
          </button>
        </div>

        <div class="toolbar-section">
          <h3>📤 导出</h3>
          <button class="btn-primary" id="btnExport">
            <span>🎬</span>
            <span>导出成片</span>
          </button>
        </div>
      </div>

      <!-- 预览区域 -->
      <div class="preview-container">
        <video id="videoPlayer" controls></video>
        <div class="preview-overlay" id="previewOverlay"></div>
      </div>

      <!-- 时间轴区域 -->
      <div class="timeline-container" id="timelineContainer">
        <div class="timeline-toolbar">
          <button class="btn-icon" id="btnZoomIn">🔍+</button>
          <button class="btn-icon" id="btnZoomOut">🔍-</button>
          <button class="btn-icon" id="btnPlayPause">▶️</button>
          <button class="btn-icon" id="btnStop">⏹️</button>
          <span id="currentTime">00:00.00</span>
          <span>/</span>
          <span id="totalTime">00:00.00</span>
        </div>
        <div class="timeline-tracks" id="timelineTracks">
          <div class="empty-state">
            <span class="icon">🎬</span>
            <p>导入视频开始编辑</p>
          </div>
        </div>
      </div>

      <!-- 状态栏 -->
      <div class="status-bar">
        <span id="statusMessage">就绪</span>
        <span id="projectName">未命名项目</span>
      </div>
    `;

    document.body.appendChild(workbenchContainer);
  }

  /**
   * 初始化工作台
   */
  async initialize() {
    console.log('初始化剪辑工作台...');

    // 初始化AI处理器
    this.aiProcessor = new AIProcessor();

    // 初始化文稿对照系统
    this.manuscriptAlignment = new ManuscriptAlignmentManager(this);

    // TODO: 初始化其他模块
    // - 时间轴管理器
    // - 粗剪模式
    // - 原子化技能系统
    // - 动画渲染引擎

    this.setupFeatureGates();
    this.bindEvents();
    this.updateStatus('剪辑工作台初始化完成');
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // 导入视频
    document.getElementById('btnImportVideo').addEventListener('click', () => {
      this.importVideo();
    });

    // 开始ASR识别
    document.getElementById('btnStartASR').addEventListener('click', () => {
      this.startASR();
    });

    // 文稿对照
    document.getElementById('btnManuscriptAlign').addEventListener('click', () => {
      if (!this.project.asrResult) {
        alert('请先进行语音识别');
        return;
      }
      this.manuscriptAlignment.openPanel();
    });

    // 粗剪模式
    document.getElementById('btnRoughCut').addEventListener('click', () => {
      this.enterRoughCutMode();
    });

    // 导出
    document.getElementById('btnExport').addEventListener('click', () => {
      this.exportVideo();
    });
  }

  /**
   * 设置功能门控（在完成文稿对照前锁定高级功能）
   */
  setupFeatureGates() {
    const advancedFeatures = [
      'btnUnitManagement',
      'btnAtomicSkills',
      'btnAnimationEngine',
    ];

    advancedFeatures.forEach(btnId => {
      const btn = document.getElementById(btnId);
      if (btn && !this.project.alignedManuscript) {
        btn.disabled = true;
        btn.title = '请先完成文稿对照以解锁此功能';
      }
    });
  }

  /**
   * 解锁所有功能
   */
  unlockFullFeatures() {
    const advancedFeatures = [
      'btnUnitManagement',
      'btnAtomicSkills',
      'btnAnimationEngine',
    ];

    advancedFeatures.forEach(btnId => {
      const btn = document.getElementById(btnId);
      if (btn) {
        btn.disabled = false;
        btn.classList.add('unlocked');
        btn.title = '';

        // 2秒后移除动画效果
        setTimeout(() => {
          btn.classList.remove('unlocked');
        }, 2000);
      }
    });

    this.featureUnlocked = true;
  }

  /**
   * 导入视频
   */
  async importVideo() {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'video/*';

      input.onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        this.project.videoFile = file;
        this.project.name = file.name.replace(/\.[^/.]+$/, '');

        // 加载到视频播放器
        const videoPlayer = document.getElementById('videoPlayer');
        const url = URL.createObjectURL(file);
        videoPlayer.src = url;

        // 更新项目名称
        document.getElementById('projectName').textContent = this.project.name;

        this.updateStatus(`已导入: ${file.name}`);
      };

      input.click();
    } catch (error) {
      console.error('导入视频失败:', error);
      alert('导入视频失败: ' + error.message);
    }
  }

  /**
   * 开始ASR识别
   */
  async startASR() {
    if (!this.project.videoFile) {
      alert('请先导入视频');
      return;
    }

    this.updateStatus('正在进行语音识别...');

    try {
      // 调用FunASR识别
      const result = await this.aiProcessor.recognizeSpeech(this.project.videoFile);

      if (result.success) {
        this.project.asrResult = result.data;
        this.updateStatus('语音识别完成');
        alert('✅ 语音识别完成！\n\n现在可以进行文稿对照。');
      } else {
        throw new Error(result.error || '识别失败');
      }
    } catch (error) {
      console.error('ASR识别失败:', error);
      alert('语音识别失败: ' + error.message);
      this.updateStatus('识别失败');
    }
  }

  /**
   * 进入粗剪模式
   */
  enterRoughCutMode() {
    alert('粗剪模式功能开发中...\n\n将支持：\n- 快速标记保留/删除区域\n- 键盘快捷键操作\n- 实时预览');
  }

  /**
   * 导出视频
   */
  async exportVideo() {
    if (!this.project.alignedManuscript) {
      alert('请先完成文稿对照');
      return;
    }

    alert('导出功能开发中...\n\n将支持：\n- 多种格式导出\n- 分辨率选择\n- 质量预设');
  }

  /**
   * 更新状态消息
   */
  updateStatus(message) {
    const statusEl = document.getElementById('statusMessage');
    if (statusEl) {
      statusEl.textContent = message;
    }
    console.log('[状态]', message);
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = EditingWorkbench;
}

// 自动初始化（如果在浏览器环境）
if (typeof window !== 'undefined') {
  window.EditingWorkbench = EditingWorkbench;

  // 等待DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      window.workbench = new EditingWorkbench();
    });
  } else {
    window.workbench = new EditingWorkbench();
  }
}
