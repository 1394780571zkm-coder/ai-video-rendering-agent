// 文稿智能对齐交互逻辑
(function () {
  'use strict';

  let state = {
    leftPanel: [],
    rightPanel: [],
    selectedLeft: null,
    selectedRight: null,
    alignmentResult: null,
  };

  // 初始化
  function init() {
    setupEventListeners();
    loadAlignmentData();
  }

  // 绑定事件
  function setupEventListeners() {
    document.getElementById('btnHelp').addEventListener('click', showHelp);
    document.getElementById('btnCloseHelp').addEventListener('click', hideHelp);
    document.getElementById('btnCloseHelpModal').addEventListener('click', hideHelp);
    document.getElementById('btnAutoAlign').addEventListener('click', performAutoAlignment);
    document.getElementById('btnResetAlignment').addEventListener('click', resetAlignment);
    document.getElementById('btnConfirmAlignment').addEventListener('click', confirmAlignment);
    document.getElementById('btnCloseAlign').addEventListener('click', closeAlignmentWorkspace);

    // 点击模态框外部关闭
    document.getElementById('helpModal').addEventListener('click', (e) => {
      if (e.target.id === 'helpModal') {
        hideHelp();
      }
    });
  }

  // 加载对齐数据
  async function loadAlignmentData() {
    try {
      // 从渲染进程获取数据
      const data = await window.electronAPI.loadAlignmentData();

      if (!data) {
        alert('未找到对齐数据');
        return;
      }

      state.leftPanel = data.leftPanel || [];
      state.rightPanel = data.rightPanel || [];
      state.alignmentResult = data.alignmentResult || null;

      renderPanels();
      renderConnections();
      updateStats();
    } catch (err) {
      console.error('加载对齐数据失败:', err);
      alert('加载失败: ' + err.message);
    }
  }

  // 渲染左右面板
  function renderPanels() {
    renderLeftPanel();
    renderRightPanel();
  }

  // 渲染左侧面板（原始文稿）
  function renderLeftPanel() {
    const container = document.getElementById('leftPanelContent');
    container.innerHTML = '';

    for (const unit of state.leftPanel) {
      const el = document.createElement('div');
      el.className = 'original-unit';
      el.dataset.unitId = unit.id;

      if (unit.status === 'matched') {
        el.classList.add('matched');
      }

      el.innerHTML = `
        <div class="unit-status ${unit.status}"></div>
        <div class="unit-text">${escapeHtml(unit.text)}</div>
        ${unit.attachments && unit.attachments.length > 0
          ? `<div class="unit-attachments">
               ${unit.attachments.map(att => `
                 <span class="attachment-badge">
                   ${getAttachmentIcon(att.type)} ${att.name || att.type}
                 </span>
               `).join('')}
             </div>`
          : ''}
      `;

      el.addEventListener('click', () => handleLeftUnitClick(unit.id));

      container.appendChild(el);
    }
  }

  // 渲染右侧面板（实际口播）
  function renderRightPanel() {
    const container = document.getElementById('rightPanelContent');
    container.innerHTML = '';

    for (const segment of state.rightPanel) {
      const el = document.createElement('div');
      el.className = 'narration-segment';
      el.dataset.segmentId = segment.id;

      if (segment.status === 'matched') {
        el.classList.add('matched');
      } else if (segment.status === 'unmatched') {
        el.classList.add('unmatched');
      }

      el.innerHTML = `
        <div class="segment-status ${segment.status}"></div>
        <div class="segment-text">${escapeHtml(segment.text)}</div>
        <div class="segment-range">[${segment.range.start} - ${segment.range.end}]</div>
      `;

      el.addEventListener('click', () => handleRightSegmentClick(segment.id));

      container.appendChild(el);
    }
  }

  // 渲染连线
  function renderConnections() {
    const svg = document.getElementById('connectionsSvg');
    svg.innerHTML = '';

    // 遍历所有映射，绘制连线
    for (const unit of state.leftPanel) {
      if (unit.status !== 'matched') continue;

      const segment = state.rightPanel.find(s => s.mappedToUnitId === unit.id);
      if (!segment) continue;

      const leftEl = document.querySelector(`.original-unit[data-unit-id="${unit.id}"]`);
      const rightEl = document.querySelector(`.narration-segment[data-segment-id="${segment.id}"]`);

      if (!leftEl || !rightEl) continue;

      const leftRect = leftEl.getBoundingClientRect();
      const rightRect = rightEl.getBoundingClientRect();
      const svgRect = svg.getBoundingClientRect();

      const x1 = leftRect.right - svgRect.left;
      const y1 = leftRect.top + leftRect.height / 2 - svgRect.top;
      const x2 = rightRect.left - svgRect.left;
      const y2 = rightRect.top + rightRect.height / 2 - svgRect.top;

      // 贝塞尔曲线路径
      const midX = (x1 + x2) / 2;
      const path = `M ${x1},${y1} C ${midX},${y1} ${midX},${y2} ${x2},${y2}`;

      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.setAttribute('d', path);
      line.setAttribute('class', `connection-line ${unit.confidence < 0.8 ? 'low-confidence' : ''}`);
      line.dataset.unitId = unit.id;
      line.dataset.segmentId = segment.id;

      line.addEventListener('click', () => handleConnectionClick(unit.id, segment.id));

      svg.appendChild(line);
    }
  }

  // 处理左侧单元点击
  function handleLeftUnitClick(unitId) {
    if (state.selectedLeft === unitId) {
      // 取消选择
      state.selectedLeft = null;
      document.querySelectorAll('.original-unit.selected').forEach(el => el.classList.remove('selected'));
    } else {
      // 选择
      state.selectedLeft = unitId;
      document.querySelectorAll('.original-unit.selected').forEach(el => el.classList.remove('selected'));
      const el = document.querySelector(`.original-unit[data-unit-id="${unitId}"]`);
      if (el) el.classList.add('selected');

      // 如果右侧有选中，建立连接
      if (state.selectedRight) {
        createManualConnection(state.selectedLeft, state.selectedRight);
      }
    }
  }

  // 处理右侧段落点击
  function handleRightSegmentClick(segmentId) {
    if (state.selectedRight === segmentId) {
      // 取消选择
      state.selectedRight = null;
      document.querySelectorAll('.narration-segment.selected').forEach(el => el.classList.remove('selected'));
    } else {
      // 选择
      state.selectedRight = segmentId;
      document.querySelectorAll('.narration-segment.selected').forEach(el => el.classList.remove('selected'));
      const el = document.querySelector(`.narration-segment[data-segment-id="${segmentId}"]`);
      if (el) el.classList.add('selected');

      // 如果左侧有选中，建立连接
      if (state.selectedLeft) {
        createManualConnection(state.selectedLeft, state.selectedRight);
      }
    }
  }

  // 处理连线点击（删除连接）
  function handleConnectionClick(unitId, segmentId) {
    if (confirm('确定删除这条连接吗？')) {
      removeConnection(unitId, segmentId);
    }
  }

  // 创建手动连接
  async function createManualConnection(unitId, segmentId) {
    try {
      // 找到对应的段落范围
      const segment = state.rightPanel.find(s => s.id === segmentId);
      if (!segment) return;

      // 调用后端API
      await window.electronAPI.adjustMapping(unitId, segment.range);

      // 重新加载数据
      await loadAlignmentData();

      // 清除选择
      state.selectedLeft = null;
      state.selectedRight = null;

      alert('连接已创建');
    } catch (err) {
      console.error('创建连接失败:', err);
      alert('创建连接失败: ' + err.message);
    }
  }

  // 删除连接
  async function removeConnection(unitId, segmentId) {
    try {
      await window.electronAPI.removeMapping(unitId);
      await loadAlignmentData();
      alert('连接已删除');
    } catch (err) {
      console.error('删除连接失败:', err);
      alert('删除连接失败: ' + err.message);
    }
  }

  // 执行自动对齐
  async function performAutoAlignment() {
    if (!confirm('确定要执行自动对齐吗？这将覆盖当前的对齐结果。')) {
      return;
    }

    try {
      document.getElementById('btnAutoAlign').disabled = true;
      document.getElementById('btnAutoAlign').textContent = '⏳ 对齐中...';

      await window.electronAPI.performAutoAlignment();
      await loadAlignmentData();

      alert('自动对齐完成！');
    } catch (err) {
      console.error('自动对齐失败:', err);
      alert('自动对齐失败: ' + err.message);
    } finally {
      document.getElementById('btnAutoAlign').disabled = false;
      document.getElementById('btnAutoAlign').textContent = '🤖 自动对齐';
    }
  }

  // 重置对齐
  async function resetAlignment() {
    if (!confirm('确定要重置所有对齐吗？')) {
      return;
    }

    try {
      await window.electronAPI.resetAlignment();
      await loadAlignmentData();
      alert('对齐已重置');
    } catch (err) {
      console.error('重置失败:', err);
      alert('重置失败: ' + err.message);
    }
  }

  // 确认对齐
  async function confirmAlignment() {
    if (!confirm('确定要确认对齐吗？这将生成新的文稿数据。')) {
      return;
    }

    try {
      await window.electronAPI.confirmAlignment();
      alert('对齐已确认，新文稿已生成！');
      closeAlignmentWorkspace();
    } catch (err) {
      console.error('确认对齐失败:', err);
      alert('确认对齐失败: ' + err.message);
    }
  }

  // 关闭对齐工作台
  function closeAlignmentWorkspace() {
    document.getElementById('alignmentWorkspace').style.display = 'none';
    // 通知主窗口
    window.electronAPI.closeAlignmentWorkspace();
  }

  // 显示帮助
  function showHelp() {
    document.getElementById('helpModal').style.display = 'flex';
  }

  // 隐藏帮助
  function hideHelp() {
    document.getElementById('helpModal').style.display = 'none';
  }

  // 更新统计数据
  function updateStats() {
    const matchedLeft = state.leftPanel.filter(u => u.status === 'matched').length;
    const totalLeft = state.leftPanel.length;
    const matchedRight = state.rightPanel.filter(s => s.status === 'matched').length;
    const totalRight = state.rightPanel.length;
    const unmatchedOriginal = state.leftPanel.filter(u => u.status === 'unmatched').length;
    const unmatchedActual = state.rightPanel.filter(s => s.status === 'unmatched').length;

    const alignmentRate = totalLeft > 0 ? ((matchedLeft / totalLeft) * 100).toFixed(0) : 0;

    document.getElementById('leftMatched').textContent = `已对齐: ${matchedLeft}`;
    document.getElementById('leftTotal').textContent = `总计: ${totalLeft}`;
    document.getElementById('rightMatched').textContent = `已对齐: ${matchedRight}`;
    document.getElementById('rightTotal').textContent = `总计: ${totalRight}`;
    document.getElementById('alignmentRate').textContent = `${alignmentRate}%`;
    document.getElementById('unmatchedOriginal').textContent = unmatchedOriginal;
    document.getElementById('unmatchedActual').textContent = unmatchedActual;
  }

  // 获取附件图标
  function getAttachmentIcon(type) {
    const icons = {
      image: '🖼️',
      video: '🎬',
      audio: '🎵',
      link: '🔗',
      note: '📝',
      file: '📄',
    };
    return icons[type] || '📎';
  }

  // HTML转义
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // 窗口大小变化时重绘连线
  window.addEventListener('resize', () => {
    renderConnections();
  });

  // 面板滚动时重绘连线
  document.getElementById('leftPanelContent').addEventListener('scroll', () => {
    renderConnections();
  });

  document.getElementById('rightPanelContent').addEventListener('scroll', () => {
    renderConnections();
  });

  // 启动
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
