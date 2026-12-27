// 录制口播交互逻辑
(function () {
  'use strict';

  let state = {
    isRecording: false,
    isPaused: false,
    mediaRecorder: null,
    recordedChunks: [],
    startTime: null,
    pausedDuration: 0,
    lastPauseTime: null,
    timerInterval: null,
    stream: null,
    manuscript: null,
    settings: {
      videoQuality: '1080p',
      frameRate: 30,
      audioBitrate: 192,
      enableCountdown: true,
      enableAutoStop: false,
    },
  };

  // 初始化
  async function init() {
    loadSettings();
    setupEventListeners();
    await enumerateDevices();
    await requestPermissions();
  }

  // 设置事件监听
  function setupEventListeners() {
    document.getElementById('btnBack').addEventListener('click', goBackToWorkbench);
    document.getElementById('btnSettings').addEventListener('click', openSettings);
    document.getElementById('btnLoadManuscript').addEventListener('click', loadManuscript);
    document.getElementById('btnRecord').addEventListener('click', startRecording);
    document.getElementById('btnPause').addEventListener('click', pauseRecording);
    document.getElementById('btnStop').addEventListener('click', stopRecording);
    document.getElementById('btnClearHistory').addEventListener('click', clearHistory);
    document.getElementById('cameraSelect').addEventListener('change', switchCamera);
    document.getElementById('microphoneSelect').addEventListener('change', switchMicrophone);

    // 设置模态框
    document.getElementById('btnCloseModal').addEventListener('click', closeSettings);
    document.getElementById('btnResetSettings').addEventListener('click', resetSettings);
    document.getElementById('btnSaveSettings').addEventListener('click', saveSettings);

    // 快捷键
    document.addEventListener('keydown', handleKeydown);

    // 点击模态框外部关闭
    document.getElementById('settingsModal').addEventListener('click', (e) => {
      if (e.target.id === 'settingsModal') {
        closeSettings();
      }
    });
  }

  // 请求权限
  async function requestPermissions() {
    try {
      const constraints = getConstraints();
      state.stream = await navigator.mediaDevices.getUserMedia(constraints);

      const videoPreview = document.getElementById('videoPreview');
      videoPreview.srcObject = state.stream;

      document.getElementById('previewOverlay').classList.add('hidden');
    } catch (err) {
      console.error('请求权限失败:', err);
      alert('无法访问摄像头或麦克风，请检查权限设置');
    }
  }

  // 获取媒体约束
  function getConstraints() {
    const cameraSelect = document.getElementById('cameraSelect');
    const microphoneSelect = document.getElementById('microphoneSelect');

    const videoQualityMap = {
      '720p': { width: 1280, height: 720 },
      '1080p': { width: 1920, height: 1080 },
      '1440p': { width: 2560, height: 1440 },
      '2160p': { width: 3840, height: 2160 },
    };

    const resolution = videoQualityMap[state.settings.videoQuality];

    return {
      video: {
        deviceId: cameraSelect.value ? { exact: cameraSelect.value } : undefined,
        width: { ideal: resolution.width },
        height: { ideal: resolution.height },
        frameRate: { ideal: state.settings.frameRate },
      },
      audio: {
        deviceId: microphoneSelect.value ? { exact: microphoneSelect.value } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        sampleRate: 48000,
      },
    };
  }

  // 枚举设备
  async function enumerateDevices() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();

      const cameras = devices.filter(d => d.kind === 'videoinput');
      const microphones = devices.filter(d => d.kind === 'audioinput');

      populateDeviceSelect('cameraSelect', cameras);
      populateDeviceSelect('microphoneSelect', microphones);
    } catch (err) {
      console.error('枚举设备失败:', err);
    }
  }

  // 填充设备选择器
  function populateDeviceSelect(selectId, devices) {
    const select = document.getElementById(selectId);
    select.innerHTML = '';

    if (devices.length === 0) {
      select.innerHTML = '<option value="">未检测到设备</option>';
      return;
    }

    devices.forEach((device, index) => {
      const option = document.createElement('option');
      option.value = device.deviceId;
      option.textContent = device.label || `设备 ${index + 1}`;
      select.appendChild(option);
    });
  }

  // 切换摄像头
  async function switchCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach(track => track.stop());
    }
    await requestPermissions();
  }

  // 切换麦克风
  async function switchMicrophone() {
    if (state.stream) {
      state.stream.getTracks().forEach(track => track.stop());
    }
    await requestPermissions();
  }

  // 开始录制
  async function startRecording() {
    if (state.isRecording) return;

    if (state.settings.enableCountdown) {
      await performCountdown();
    }

    try {
      const mimeType = getSupportedMimeType();
      state.mediaRecorder = new MediaRecorder(state.stream, {
        mimeType,
        videoBitsPerSecond: 5000000,
        audioBitsPerSecond: state.settings.audioBitrate * 1000,
      });

      state.recordedChunks = [];
      state.startTime = Date.now();
      state.pausedDuration = 0;

      state.mediaRecorder.addEventListener('dataavailable', (e) => {
        if (e.data.size > 0) {
          state.recordedChunks.push(e.data);
        }
      });

      state.mediaRecorder.addEventListener('stop', handleRecordingStopped);

      state.mediaRecorder.start(100);
      state.isRecording = true;
      state.isPaused = false;

      updateUI();
      startTimer();
    } catch (err) {
      console.error('开始录制失败:', err);
      alert('开始录制失败: ' + err.message);
    }
  }

  // 倒计时
  async function performCountdown() {
    const overlay = document.getElementById('previewOverlay');
    overlay.classList.remove('hidden');
    overlay.innerHTML = '<div class="countdown-number" style="font-size: 96px; font-weight: 700; color: #e74c3c;">3</div>';

    for (let i = 3; i > 0; i--) {
      overlay.querySelector('.countdown-number').textContent = i;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    overlay.classList.add('hidden');
    overlay.innerHTML = '<div class="camera-icon">📹</div><p>点击下方开始录制</p>';
  }

  // 获取支持的MIME类型
  function getSupportedMimeType() {
    const types = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];

    for (const type of types) {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }

    return '';
  }

  // 暂停录制
  function pauseRecording() {
    if (!state.isRecording || state.isPaused) return;

    state.mediaRecorder.pause();
    state.isPaused = true;
    state.lastPauseTime = Date.now();

    updateUI();
    stopTimer();
  }

  // 继续录制
  function resumeRecording() {
    if (!state.isRecording || !state.isPaused) return;

    state.mediaRecorder.resume();
    state.isPaused = false;

    if (state.lastPauseTime) {
      state.pausedDuration += Date.now() - state.lastPauseTime;
      state.lastPauseTime = null;
    }

    updateUI();
    startTimer();
  }

  // 停止录制
  function stopRecording() {
    if (!state.isRecording) return;

    state.mediaRecorder.stop();
    state.isRecording = false;
    state.isPaused = false;

    stopTimer();
    updateUI();
  }

  // 处理录制停止
  async function handleRecordingStopped() {
    const blob = new Blob(state.recordedChunks, { type: 'video/webm' });
    const duration = Date.now() - state.startTime - state.pausedDuration;

    try {
      const result = await window.electronAPI.saveRecording({
        blob,
        duration,
        timestamp: Date.now(),
      });

      addToHistory(result);
      alert('录制已保存！');
    } catch (err) {
      console.error('保存录制失败:', err);
      alert('保存录制失败: ' + err.message);
    }

    state.recordedChunks = [];
  }

  // 添加到历史记录
  function addToHistory(recording) {
    const historyList = document.getElementById('historyList');

    // 移除空状态
    const emptyState = historyList.querySelector('.empty-state-small');
    if (emptyState) {
      emptyState.remove();
    }

    const item = document.createElement('div');
    item.className = 'history-item';
    item.dataset.recordingId = recording.id;

    const duration = formatDuration(recording.duration);
    const timestamp = new Date(recording.timestamp).toLocaleString('zh-CN');

    item.innerHTML = `
      <div class="history-info">
        <div class="history-name">录制 ${timestamp}</div>
        <div class="history-meta">时长: ${duration}</div>
      </div>
      <div class="history-actions">
        <button class="btn-history-action" data-action="use">使用</button>
        <button class="btn-history-action delete" data-action="delete">删除</button>
      </div>
    `;

    // 绑定事件
    item.querySelector('[data-action="use"]').addEventListener('click', () => useRecording(recording.id));
    item.querySelector('[data-action="delete"]').addEventListener('click', () => deleteRecording(recording.id));

    historyList.insertBefore(item, historyList.firstChild);
  }

  // 使用录制
  async function useRecording(recordingId) {
    if (confirm('确定使用此录制开始剪辑吗？')) {
      try {
        await window.electronAPI.useRecording(recordingId);
        // 返回剪辑台
        goBackToWorkbench();
      } catch (err) {
        console.error('使用录制失败:', err);
        alert('使用录制失败: ' + err.message);
      }
    }
  }

  // 删除录制
  async function deleteRecording(recordingId) {
    if (confirm('确定删除此录制吗？')) {
      try {
        await window.electronAPI.deleteRecording(recordingId);
        const item = document.querySelector(`[data-recording-id="${recordingId}"]`);
        if (item) {
          item.remove();
        }

        // 如果列表为空，显示空状态
        const historyList = document.getElementById('historyList');
        if (historyList.children.length === 0) {
          historyList.innerHTML = '<div class="empty-state-small"><p>暂无录制记录</p></div>';
        }
      } catch (err) {
        console.error('删除录制失败:', err);
        alert('删除录制失败: ' + err.message);
      }
    }
  }

  // 清空历史
  async function clearHistory() {
    if (confirm('确定清空所有录制历史吗？')) {
      try {
        await window.electronAPI.clearRecordingHistory();
        const historyList = document.getElementById('historyList');
        historyList.innerHTML = '<div class="empty-state-small"><p>暂无录制记录</p></div>';
      } catch (err) {
        console.error('清空历史失败:', err);
        alert('清空历史失败: ' + err.message);
      }
    }
  }

  // 启动计时器
  function startTimer() {
    state.timerInterval = setInterval(updateTimer, 100);
  }

  // 停止计时器
  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  // 更新计时器
  function updateTimer() {
    if (!state.startTime) return;

    const elapsed = Date.now() - state.startTime - state.pausedDuration;
    const formatted = formatDuration(elapsed);

    document.querySelector('.timer-display').textContent = formatted;
  }

  // 格式化时长
  function formatDuration(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }

  function pad(num) {
    return num.toString().padStart(2, '0');
  }

  // 更新UI
  function updateUI() {
    const btnRecord = document.getElementById('btnRecord');
    const btnPause = document.getElementById('btnPause');
    const btnStop = document.getElementById('btnStop');
    const indicator = document.getElementById('recordingIndicator');

    if (state.isRecording) {
      btnRecord.style.display = 'none';
      btnPause.style.display = 'flex';
      btnStop.style.display = 'flex';
      indicator.style.display = 'flex';

      if (state.isPaused) {
        btnPause.querySelector('.text').textContent = '继续';
        indicator.textContent = '⏸ 已暂停';
        indicator.style.color = '#f39c12';
      } else {
        btnPause.querySelector('.text').textContent = '暂停';
        indicator.textContent = '● 录制中';
        indicator.style.color = '#e74c3c';
      }
    } else {
      btnRecord.style.display = 'flex';
      btnPause.style.display = 'none';
      btnStop.style.display = 'none';
      indicator.style.display = 'none';
      document.querySelector('.timer-display').textContent = '00:00:00';
    }
  }

  // 加载文稿
  async function loadManuscript() {
    try {
      const manuscript = await window.electronAPI.loadManuscript();

      if (!manuscript || !manuscript.units || manuscript.units.length === 0) {
        alert('未找到文稿或文稿为空');
        return;
      }

      state.manuscript = manuscript;
      renderManuscript();
    } catch (err) {
      console.error('加载文稿失败:', err);
      alert('加载文稿失败: ' + err.message);
    }
  }

  // 渲染文稿
  function renderManuscript() {
    const container = document.getElementById('manuscriptContent');
    container.innerHTML = '';

    for (const unit of state.manuscript.units) {
      const el = document.createElement('div');
      el.className = 'manuscript-unit';
      el.textContent = unit.text;
      container.appendChild(el);
    }

    // 更新统计
    const totalChars = state.manuscript.units.reduce((sum, u) => sum + u.text.length, 0);
    const estimatedMinutes = Math.ceil(totalChars / 200);  // 假设每分钟200字

    document.getElementById('totalChars').textContent = totalChars;
    document.getElementById('estimatedTime').textContent = `${estimatedMinutes}:00`;
    document.getElementById('manuscriptStats').style.display = 'flex';
  }

  // 快捷键处理
  function handleKeydown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (!state.isRecording) {
        startRecording();
      } else if (state.isPaused) {
        resumeRecording();
      } else {
        pauseRecording();
      }
    } else if (e.code === 'Escape') {
      e.preventDefault();
      if (state.isRecording) {
        stopRecording();
      }
    }
  }

  // 打开设置
  function openSettings() {
    document.getElementById('videoQuality').value = state.settings.videoQuality;
    document.getElementById('frameRate').value = state.settings.frameRate;
    document.getElementById('audioBitrate').value = state.settings.audioBitrate;
    document.getElementById('enableCountdown').checked = state.settings.enableCountdown;
    document.getElementById('enableAutoStop').checked = state.settings.enableAutoStop;

    document.getElementById('settingsModal').style.display = 'flex';
  }

  // 关闭设置
  function closeSettings() {
    document.getElementById('settingsModal').style.display = 'none';
  }

  // 保存设置
  function saveSettings() {
    state.settings.videoQuality = document.getElementById('videoQuality').value;
    state.settings.frameRate = parseInt(document.getElementById('frameRate').value);
    state.settings.audioBitrate = parseInt(document.getElementById('audioBitrate').value);
    state.settings.enableCountdown = document.getElementById('enableCountdown').checked;
    state.settings.enableAutoStop = document.getElementById('enableAutoStop').checked;

    localStorage.setItem('recorderSettings', JSON.stringify(state.settings));
    closeSettings();
    alert('设置已保存！');
  }

  // 重置设置
  function resetSettings() {
    if (confirm('确定恢复默认设置吗？')) {
      state.settings = {
        videoQuality: '1080p',
        frameRate: 30,
        audioBitrate: 192,
        enableCountdown: true,
        enableAutoStop: false,
      };
      localStorage.removeItem('recorderSettings');
      closeSettings();
      alert('已恢复默认设置！');
    }
  }

  // 加载设置
  function loadSettings() {
    const saved = localStorage.getItem('recorderSettings');
    if (saved) {
      try {
        state.settings = JSON.parse(saved);
      } catch (err) {
        console.error('加载设置失败:', err);
      }
    }
  }

  // 返回剪辑台
  function goBackToWorkbench() {
    if (state.isRecording) {
      if (!confirm('正在录制中，确定要返回吗？录制将被停止。')) {
        return;
      }
      stopRecording();
    }

    window.electronAPI.navigateTo('editing-workbench');
  }

  // 清理
  window.addEventListener('beforeunload', () => {
    if (state.stream) {
      state.stream.getTracks().forEach(track => track.stop());
    }
    stopTimer();
  });

  // 启动
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
