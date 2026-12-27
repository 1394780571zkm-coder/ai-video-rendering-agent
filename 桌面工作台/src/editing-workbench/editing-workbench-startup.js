// 剪辑工作台启动向导
class EditingWorkbenchStartup {
  constructor() {
    this.currentStep = 1;
    this.totalSteps = 3;

    this.state = {
      manuscript: null,
      manualScript: '',  // 手动输入的台词
      audio: null,
      clipSettings: {
        mode: 'extend',
        headExtend: 20,
        tailExtend: 20
      }
    };

    this.initializeElements();
    this.bindEvents();
    this.loadManuscripts();
  }

  initializeElements() {
    this.overlay = document.getElementById('startupOverlay');
    this.manuscriptSelect = document.getElementById('manuscriptSelect');
    this.manuscriptInfo = document.getElementById('manuscriptInfo');
    this.manualScriptInput = document.getElementById('manualScriptInput');

    this.audioImportArea = document.getElementById('audioImportArea');
    this.audioFileInput = document.getElementById('audioFileInput');
    this.audioInfo = document.getElementById('audioInfo');

    this.clipPointMode = document.getElementById('clipPointMode');
    this.headExtend = document.getElementById('headExtend');
    this.tailExtend = document.getElementById('tailExtend');

    this.btnPrev = document.getElementById('btnPrev');
    this.btnNext = document.getElementById('btnNext');
    this.btnSkip = document.getElementById('btnSkip');
  }

  bindEvents() {
    // 音频导入（步骤1）
    this.audioImportArea.addEventListener('click', () => {
      this.audioFileInput.click();
    });

    this.audioFileInput.addEventListener('change', (e) => {
      if (e.target.files.length > 0) {
        this.onAudioSelected(e.target.files[0]);
      }
    });

    // 拖拽支持
    this.audioImportArea.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audioImportArea.style.borderColor = '#ff6b35';
    });

    this.audioImportArea.addEventListener('dragleave', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audioImportArea.style.borderColor = '#666';
    });

    this.audioImportArea.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audioImportArea.style.borderColor = '#666';

      if (e.dataTransfer.files.length > 0) {
        this.onAudioSelected(e.dataTransfer.files[0]);
      }
    });

    // 文稿选择（步骤2）
    this.manuscriptSelect.addEventListener('change', (e) => {
      this.onManuscriptSelected(e.target.value);
    });

    // 手动输入台词
    this.manualScriptInput.addEventListener('input', (e) => {
      this.state.manualScript = e.target.value.trim();
      console.log(`[Startup] 手动输入台词: ${this.state.manualScript.length} 字`);
    });

    // 剪辑设置
    this.clipPointMode.addEventListener('change', (e) => {
      this.state.clipSettings.mode = e.target.value;
      this.updateExtendInputs();
    });

    this.headExtend.addEventListener('input', (e) => {
      this.state.clipSettings.headExtend = parseInt(e.target.value);
    });

    this.tailExtend.addEventListener('input', (e) => {
      this.state.clipSettings.tailExtend = parseInt(e.target.value);
    });

    // 预设按钮
    document.querySelectorAll('.preset-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const value = parseInt(e.target.dataset.preset);
        this.headExtend.value = value;
        this.tailExtend.value = value;
        this.state.clipSettings.headExtend = value;
        this.state.clipSettings.tailExtend = value;
      });
    });

    // 导航按钮
    this.btnPrev.addEventListener('click', () => this.prevStep());
    this.btnNext.addEventListener('click', () => this.nextStep());
    this.btnSkip.addEventListener('click', () => this.skipWizard());
  }

  loadManuscripts() {
    // 从 localStorage 加载已保存的文稿列表
    const manuscripts = JSON.parse(localStorage.getItem('manuscripts') || '[]');

    // 清空现有选项（保留第一个默认选项）
    while (this.manuscriptSelect.options.length > 1) {
      this.manuscriptSelect.remove(1);
    }

    // 添加文稿选项
    manuscripts.forEach(manuscript => {
      const option = document.createElement('option');
      option.value = manuscript.id;
      option.textContent = manuscript.title;
      this.manuscriptSelect.appendChild(option);
    });

    console.log(`[Startup] 加载了 ${manuscripts.length} 篇文稿`);
  }

  onManuscriptSelected(manuscriptId) {
    if (!manuscriptId) {
      this.manuscriptInfo.classList.remove('show');
      this.btnNext.disabled = true;
      return;
    }

    // 从 localStorage 加载文稿详情
    const manuscripts = JSON.parse(localStorage.getItem('manuscripts') || '[]');
    const manuscript = manuscripts.find(m => m.id === manuscriptId);

    if (!manuscript) {
      console.error('[Startup] 文稿未找到');
      return;
    }

    this.state.manuscript = manuscript;

    // 显示文稿信息
    document.getElementById('infoTitle').textContent = manuscript.title;
    document.getElementById('infoUnits').textContent = `${manuscript.units.length} 个`;

    const totalChars = manuscript.units.reduce((sum, u) => sum + u.text.length, 0);
    document.getElementById('infoChars').textContent = `${totalChars} 字`;

    const mediaCount = manuscript.units.reduce((sum, u) => {
      return sum + (u.attachments ? u.attachments.length : 0);
    }, 0);
    document.getElementById('infoMedia').textContent = `${mediaCount} 处`;

    this.manuscriptInfo.classList.add('show');
    this.btnNext.disabled = false;

    console.log(`[Startup] 选择文稿: ${manuscript.title}`);
  }

  onAudioSelected(file) {
    console.log(`[Startup] 选择音频文件: ${file.name}`);

    // 验证文件类型
    const supportedFormats = ['audio/', 'video/'];
    const isSupported = supportedFormats.some(format => file.type.startsWith(format));

    if (!isSupported) {
      alert('⚠️ 不支持的文件格式！\n\n支持格式：MP4, MOV, MKV, AVI, WEBM, M4V, MP3, WAV, M4A');
      return;
    }

    this.state.audio = file;

    // 显示文件信息
    document.getElementById('audioName').textContent = file.name;
    document.getElementById('audioSize').textContent = this.formatFileSize(file.size);
    document.getElementById('audioFormat').textContent = file.type.split('/')[1].toUpperCase();

    // 读取音频时长
    this.getAudioDuration(file).then(duration => {
      document.getElementById('audioDuration').textContent = this.formatTime(duration);
    });

    this.audioInfo.classList.add('show');
    this.btnNext.disabled = false;
  }

  getAudioDuration(file) {
    return new Promise((resolve) => {
      const audio = document.createElement('audio');
      audio.preload = 'metadata';

      audio.onloadedmetadata = () => {
        window.URL.revokeObjectURL(audio.src);
        resolve(audio.duration);
      };

      audio.onerror = () => {
        resolve(0);
      };

      audio.src = URL.createObjectURL(file);
    });
  }

  formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(2) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return '00:00';

    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);

    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  updateExtendInputs() {
    const extendMode = this.state.clipSettings.mode === 'extend';
    document.getElementById('headExtendRow').style.opacity = extendMode ? '1' : '0.5';
    document.getElementById('tailExtendRow').style.opacity = extendMode ? '1' : '0.5';
    this.headExtend.disabled = !extendMode;
    this.tailExtend.disabled = !extendMode;
  }

  prevStep() {
    if (this.currentStep > 1) {
      this.currentStep--;
      this.updateUI();
    }
  }

  nextStep() {
    if (this.currentStep < this.totalSteps) {
      this.currentStep++;
      this.updateUI();
    } else {
      // 完成向导
      this.startEditing();
    }
  }

  updateUI() {
    // 更新步骤指示器
    document.querySelectorAll('.step-indicator').forEach((el, index) => {
      if (index + 1 === this.currentStep) {
        el.classList.add('active');
      } else {
        el.classList.remove('active');
      }
    });

    // 更新内容区域
    document.querySelectorAll('.content-section').forEach((el, index) => {
      if (index + 1 === this.currentStep) {
        el.classList.add('active');
      } else {
        el.classList.remove('active');
      }
    });

    // 更新按钮状态
    this.btnPrev.disabled = this.currentStep === 1;

    // 步骤1：必须导入音频才能继续
    if (this.currentStep === 1) {
      this.btnNext.disabled = !this.state.audio;
    }
    // 步骤2：文稿是可选的，可以直接跳过
    else if (this.currentStep === 2) {
      // 允许跳过文稿步骤
      this.btnNext.disabled = false;
      // 提示用户
      if (!this.state.manuscript && !this.state.manualScript) {
        this.btnNext.textContent = '跳过（稍后补充）→';
      } else {
        this.btnNext.textContent = '下一步';
      }
    }
    // 步骤3：设置完成，准备开始
    else if (this.currentStep === 3) {
      this.btnNext.textContent = '开始剪辑 →';
      this.btnNext.disabled = false;
    }
    else {
      this.btnNext.textContent = '下一步';
    }

    console.log(`[Startup] 当前步骤: ${this.currentStep}`);
  }

  skipWizard() {
    if (confirm('确定要跳过向导吗？\n\n跳过后将以空白项目进入工作台，需要手动导入文件和设置。')) {
      this.overlay.style.display = 'none';
      console.log('[Startup] 跳过向导');
    }
  }

  startEditing() {
    console.log('[Startup] 启动剪辑工作台');
    console.log('音频:', this.state.audio);
    console.log('文稿:', this.state.manuscript);
    console.log('手动输入台词:', this.state.manualScript);
    console.log('剪辑设置:', this.state.clipSettings);

    // 准备配置数据
    const config = {
      audioFile: {
        name: this.state.audio.name,
        size: this.state.audio.size,
        type: this.state.audio.type,
      },
      clipSettings: this.state.clipSettings,
      startTime: Date.now()
    };

    // 如果有选择文稿，添加文稿信息
    if (this.state.manuscript) {
      config.manuscript = this.state.manuscript;
    }
    // 如果有手动输入台词，添加台词信息
    else if (this.state.manualScript) {
      config.manualScript = this.state.manualScript;
    }
    // 如果两者都没有，标记为无稿模式
    else {
      config.noScript = true;
      console.log('[Startup] 无稿模式启动');
    }

    // 保存配置到 sessionStorage
    sessionStorage.setItem('editing-workbench-config', JSON.stringify(config));

    // 创建 FileReader 读取音频文件为 data URL
    const reader = new FileReader();
    reader.onload = (e) => {
      sessionStorage.setItem('editing-workbench-audio-data', e.target.result);

      // 隐藏向导
      this.overlay.style.display = 'none';

      // 通知主工作台加载配置
      if (window.workbench) {
        window.workbench.loadFromStartup();
      } else {
        console.log('[Startup] 等待工作台加载...');
        window.addEventListener('workbench-ready', () => {
          window.workbench.loadFromStartup();
        });
      }
    };

    reader.readAsDataURL(this.state.audio);
  }
}

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  window.startupWizard = new EditingWorkbenchStartup();
});
