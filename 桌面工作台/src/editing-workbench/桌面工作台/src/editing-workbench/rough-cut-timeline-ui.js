/**
 * 粗剪时间线UI
 * 显示和操作黄色区域
 */

class RoughCutTimelineUI {
  constructor(container, player) {
    this.container = container;
    this.player = player;

    this.canvas = null;
    this.ctx = null;
    this.width = 0;
    this.height = 80;

    this.selectedRegion = null;
    this.hoveredRegion = null;
    this.draggingBoundary = null; // { regionId, side: 'left'|'right' }

    this.init();
  }

  /**
   * 初始化
   */
  init() {
    this.createCanvas();
    this.bindEvents();
    this.render();
  }

  /**
   * 创建Canvas
   */
  createCanvas() {
    const html = `
      <div class="rough-cut-timeline">
        <div class="timeline-header">
          <span class="timeline-title">⏱️ 剪辑时间线</span>
          <span class="timeline-stats" id="timelineStats"></span>
        </div>
        <canvas id="timelineCanvas"></canvas>
        <div class="timeline-controls">
          <button class="btn-secondary" id="btnZoomIn">🔍+ 放大</button>
          <button class="btn-secondary" id="btnZoomOut">🔍- 缩小</button>
          <button class="btn-secondary" id="btnFitView">📐 适应视图</button>
        </div>
        <div class="region-adjuster" id="regionAdjuster" style="display: none;">
          <div class="adjuster-header">
            <span class="adjuster-title">调整区域边界</span>
            <button class="btn-close" id="btnCloseAdjuster">✕</button>
          </div>
          <div class="adjuster-content">
            <div class="adjuster-row">
              <label>左边界:</label>
              <button class="btn-adjust" data-side="left" data-delta="-100">-100ms</button>
              <button class="btn-adjust" data-side="left" data-delta="-10">-10ms</button>
              <span class="time-display" id="leftBoundaryTime">0.000s</span>
              <button class="btn-adjust" data-side="left" data-delta="10">+10ms</button>
              <button class="btn-adjust" data-side="left" data-delta="100">+100ms</button>
            </div>
            <div class="adjuster-row">
              <label>右边界:</label>
              <button class="btn-adjust" data-side="right" data-delta="-100">-100ms</button>
              <button class="btn-adjust" data-side="right" data-delta="-10">-10ms</button>
              <span class="time-display" id="rightBoundaryTime">0.000s</span>
              <button class="btn-adjust" data-side="right" data-delta="10">+10ms</button>
              <button class="btn-adjust" data-side="right" data-delta="100">+100ms</button>
            </div>
            <div class="adjuster-row">
              <button class="btn-danger" id="btnDeleteRegion">🗑️ 删除此区域</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.container.innerHTML = html;

    this.canvas = document.getElementById('timelineCanvas');
    this.ctx = this.canvas.getContext('2d');

    this.resizeCanvas();
  }

  /**
   * 调整Canvas大小
   */
  resizeCanvas() {
    const rect = this.container.getBoundingClientRect();
    this.width = rect.width - 40; // 左右padding
    this.canvas.width = this.width;
    this.canvas.height = this.height;
  }

  /**
   * 绑定事件
   */
  bindEvents() {
    // Canvas点击
    this.canvas.addEventListener('click', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      this.handleCanvasClick(x, y);
    });

    // Canvas悬停
    this.canvas.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;

      this.handleCanvasHover(x);
    });

    // 调整按钮
    document.querySelectorAll('.btn-adjust').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const side = e.target.getAttribute('data-side');
        const delta = parseInt(e.target.getAttribute('data-delta'));
        this.adjustSelectedRegion(side, delta);
      });
    });

    // 删除区域按钮
    const btnDelete = document.getElementById('btnDeleteRegion');
    if (btnDelete) {
      btnDelete.addEventListener('click', () => {
        this.deleteSelectedRegion();
      });
    }

    // 关闭调整器
    const btnClose = document.getElementById('btnCloseAdjuster');
    if (btnClose) {
      btnClose.addEventListener('click', () => {
        this.closeAdjuster();
      });
    }

    // 缩放按钮
    document.getElementById('btnZoomIn')?.addEventListener('click', () => {
      console.log('[Timeline] 放大 (功能待实现)');
    });

    document.getElementById('btnZoomOut')?.addEventListener('click', () => {
      console.log('[Timeline] 缩小 (功能待实现)');
    });

    document.getElementById('btnFitView')?.addEventListener('click', () => {
      console.log('[Timeline] 适应视图');
      this.render();
    });

    // 播放器时间更新
    this.player.onTimeUpdate((time) => {
      this.render();
    });

    // 窗口resize
    window.addEventListener('resize', () => {
      this.resizeCanvas();
      this.render();
    });
  }

  /**
   * 处理Canvas点击
   */
  handleCanvasClick(x, y) {
    const time = this.xToTime(x);

    // 查找点击的黄色区域
    const clickedRegion = this.player.yellowRegions.find(region => {
      const rx = this.timeToX(region.start);
      const rw = this.timeToX(region.end) - rx;
      return x >= rx && x <= rx + rw && y >= 20 && y <= 60;
    });

    if (clickedRegion) {
      this.selectRegion(clickedRegion);
    } else {
      // 点击空白处，跳转播放
      this.player.seekTo(time);
    }
  }

  /**
   * 处理Canvas悬停
   */
  handleCanvasHover(x) {
    const hoveredRegion = this.player.yellowRegions.find(region => {
      const rx = this.timeToX(region.start);
      const rw = this.timeToX(region.end) - rx;
      return x >= rx && x <= rx + rw;
    });

    if (hoveredRegion !== this.hoveredRegion) {
      this.hoveredRegion = hoveredRegion;
      this.render();
    }

    // 改变鼠标样式
    if (hoveredRegion) {
      this.canvas.style.cursor = 'pointer';
    } else {
      this.canvas.style.cursor = 'default';
    }
  }

  /**
   * 选择区域
   */
  selectRegion(region) {
    this.selectedRegion = region;
    this.showAdjuster(region);
    this.render();
  }

  /**
   * 显示调整器
   */
  showAdjuster(region) {
    const adjuster = document.getElementById('regionAdjuster');
    if (!adjuster) return;

    adjuster.style.display = 'block';

    // 更新时间显示
    this.updateAdjusterDisplay();
  }

  /**
   * 更新调整器显示
   */
  updateAdjusterDisplay() {
    if (!this.selectedRegion) return;

    const leftDisplay = document.getElementById('leftBoundaryTime');
    const rightDisplay = document.getElementById('rightBoundaryTime');

    if (leftDisplay) {
      leftDisplay.textContent = this.selectedRegion.start.toFixed(3) + 's';
    }

    if (rightDisplay) {
      rightDisplay.textContent = this.selectedRegion.end.toFixed(3) + 's';
    }
  }

  /**
   * 调整选中区域
   */
  adjustSelectedRegion(side, deltaMs) {
    if (!this.selectedRegion) return;

    const success = side === 'left'
      ? this.player.adjustLeftBoundary(this.selectedRegion.id, deltaMs)
      : this.player.adjustRightBoundary(this.selectedRegion.id, deltaMs);

    if (success) {
      this.updateAdjusterDisplay();
      this.render();
      this.updateStats();
    }
  }

  /**
   * 删除选中区域
   */
  deleteSelectedRegion() {
    if (!this.selectedRegion) return;

    if (confirm('确定要删除这个黄色区域吗？删除后该片段将被保留。')) {
      this.player.removeYellowRegion(this.selectedRegion.id);
      this.closeAdjuster();
      this.render();
      this.updateStats();
    }
  }

  /**
   * 关闭调整器
   */
  closeAdjuster() {
    this.selectedRegion = null;

    const adjuster = document.getElementById('regionAdjuster');
    if (adjuster) {
      adjuster.style.display = 'none';
    }

    this.render();
  }

  /**
   * 时间转X坐标
   */
  timeToX(time) {
    return (time / this.player.duration) * this.width;
  }

  /**
   * X坐标转时间
   */
  xToTime(x) {
    return (x / this.width) * this.player.duration;
  }

  /**
   * 渲染时间线
   */
  render() {
    const ctx = this.ctx;

    // 清空
    ctx.clearRect(0, 0, this.width, this.height);

    // 背景
    ctx.fillStyle = '#f5f5f5';
    ctx.fillRect(0, 0, this.width, this.height);

    // 绘制蓝色区域（保留）
    ctx.fillStyle = '#2196F3';
    for (const blue of this.player.blueRegions) {
      const x = this.timeToX(blue.start);
      const w = this.timeToX(blue.end) - x;
      ctx.fillRect(x, 20, w, 40);
    }

    // 绘制黄色区域（删除）
    for (const yellow of this.player.yellowRegions) {
      const x = this.timeToX(yellow.start);
      const w = this.timeToX(yellow.end) - x;

      // 填充黄色
      if (this.selectedRegion === yellow) {
        ctx.fillStyle = 'rgba(255, 193, 7, 0.9)'; // 选中：深黄色
      } else if (this.hoveredRegion === yellow) {
        ctx.fillStyle = 'rgba(255, 235, 59, 0.8)'; // 悬停：浅黄色
      } else {
        ctx.fillStyle = 'rgba(255, 235, 59, 0.6)'; // 正常：半透明黄色
      }
      ctx.fillRect(x, 20, w, 40);

      // 边框
      ctx.strokeStyle = '#FFC107';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, 20, w, 40);
    }

    // 绘制当前播放位置
    const currentX = this.timeToX(this.player.currentTime);
    ctx.strokeStyle = '#f44336';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(currentX, 0);
    ctx.lineTo(currentX, this.height);
    ctx.stroke();

    // 绘制时间刻度
    this.drawTimeMarks();

    // 更新统计
    this.updateStats();
  }

  /**
   * 绘制时间刻度
   */
  drawTimeMarks() {
    const ctx = this.ctx;
    const duration = this.player.duration;

    // 计算合适的间隔
    const intervals = [1, 5, 10, 30, 60];
    let interval = intervals.find(i => duration / i < 20) || 60;

    ctx.fillStyle = '#666';
    ctx.font = '10px Arial';
    ctx.textAlign = 'center';

    for (let t = 0; t <= duration; t += interval) {
      const x = this.timeToX(t);

      // 刻度线
      ctx.strokeStyle = '#ccc';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 60);
      ctx.lineTo(x, 70);
      ctx.stroke();

      // 时间文本
      const mins = Math.floor(t / 60);
      const secs = (t % 60).toFixed(0);
      ctx.fillText(`${mins}:${secs.padStart(2, '0')}`, x, 78);
    }
  }

  /**
   * 更新统计信息
   */
  updateStats() {
    const stats = this.player.getStats();
    const statsEl = document.getElementById('timelineStats');

    if (statsEl) {
      statsEl.innerHTML = `
        <span>总时长: ${this.formatTime(stats.totalDuration)}</span> |
        <span>删除: ${this.formatTime(stats.deletedDuration)}</span> |
        <span>保留: ${this.formatTime(stats.effectiveDuration)}</span> |
        <span>删除率: ${stats.deletionRate}</span>
      `;
    }
  }

  /**
   * 格式化时间
   */
  formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = (seconds % 60).toFixed(1);
    return `${mins}:${secs.padStart(4, '0')}`;
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = RoughCutTimelineUI;
}
