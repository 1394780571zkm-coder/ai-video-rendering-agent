'use strict';

window.createOutlineEditor = function createOutlineEditor({ getProject, insertText, notify, showSidebar, isSidebarVisible = () => true, nativeWindow = false }) {
  const el = (id) => document.getElementById(id);
  const modal = el('outlineModal');
  const text = el('outlineText');
  const viewport = el('outlineViewport');
  const nodesElement = el('outlineNodes');
  const status = el('outlineSaveState');
  let projectId = '';
  let documentValue = null;
  let generation = 0;
  let savedGeneration = 0;
  let timer = null;
  let saving = null;
  let loading = false;
  let pointer = null;
  let pendingConnection = null;
  let opener = null;
  let selectedNodeId = '';
  let selectedNodeIds = new Set();
  let spacePressed = false;
  let inlineMounted = false;
  const origin = crypto.randomUUID();
  let editingNodeId = '';
  let selectedEdgeId = '';
  let suppressClick = false;
  let sidebarHost = null;
  let sidebarSequence = 0;
  let windowPointer = null;
  const makeId = () => crypto.randomUUID();
  const contents = () => documentValue.nodes.map((node) => node.text).join('\n\n');
  const hasPending = () => Boolean(documentValue && (generation !== savedGeneration || saving));
  const position = (index) => ({ x: (index % 3) * 340, y: Math.floor(index / 3) * 250 });
  const view = () => documentValue.writerOutline;

  let undoStack = [], redoStack = [], historySnapshot = '', lastEditKey = '', lastEditTime = 0;
  const contentSnapshot = () => JSON.stringify({ nodes: documentValue.nodes, edges: documentValue.edges });
  function updateHistoryButtons() {
    el('outlineUndo').disabled = !undoStack.length;
    el('outlineRedo').disabled = !redoStack.length;
  }
  function resetHistory() {
    undoStack = []; redoStack = []; historySnapshot = contentSnapshot(); lastEditKey = ''; updateHistoryButtons();
  }
  function restoreHistory(direction) {
    if (!documentValue || loading || pointer) return;
    dismissConnection();
    const source = direction === 'undo' ? undoStack : redoStack;
    const target = direction === 'undo' ? redoStack : undoStack;
    if (!source.length) return;
    target.push(contentSnapshot());
    const restored = JSON.parse(source.pop());
    documentValue.nodes = restored.nodes; documentValue.edges = restored.edges;
    historySnapshot = contentSnapshot(); lastEditKey = '';
    selectedNodeId = ''; selectedNodeIds.clear(); selectedEdgeId = ''; editingNodeId = '';
    renderMode(); markChanged(); updateHistoryButtons();
  }
  for (const [id, direction] of [['outlineUndo','undo'], ['outlineRedo','redo']]) {
    el(id).addEventListener('pointerdown', event => event.preventDefault());
    el(id).addEventListener('click', () => restoreHistory(direction));
  }

  function markChanged(editKey = '') {
    const snapshot = contentSnapshot();
    if (historySnapshot && snapshot !== historySnapshot) {
      const now = Date.now();
      if (!editKey || editKey !== lastEditKey || generation === savedGeneration || now - lastEditTime > 700) undoStack.push(historySnapshot);
      if (undoStack.length > 100) undoStack.shift();
      redoStack = []; historySnapshot = snapshot; lastEditKey = editKey; lastEditTime = now;
      updateHistoryButtons();
    }
    generation += 1;
    status.textContent = '尚未保存…';
    el('outlineInsertButton').disabled = !contents().trim();
    clearTimeout(timer);
    timer = setTimeout(flush, 450);

  }

  function detachSidebar() {
    if (!inlineMounted) return;
    if (documentValue) finishEditing({ clearSelection: true });
    inlineMounted = false; modal.hidden = true;
    modal.classList.remove('is-inline-outline'); document.body.append(modal);
  }

  function renderSidebar(host) {
    const project = getProject();
    if (inlineMounted && host.contains(modal) && project?.id === projectId) return;
    if (loading) return;
    if (!project) { detachSidebar(); host.textContent = '请先选择文稿项目。'; return; }
    sidebarHost = host; inlineMounted = true;
    host.replaceChildren(); host.classList.add('is-outline-sidebar');
    const header = document.createElement('div'); header.className = 'outline-reference-heading';
    const title = document.createElement('strong'); title.textContent = '项目大纲';
    const button = document.createElement('button'); button.type = 'button'; button.className = 'button button--quiet';
    button.id = 'outlineFloatButton'; button.textContent = '打开浮窗 ↗'; button.addEventListener('click', () => open());
    header.append(title, button); host.append(header, modal);
    modal.classList.add('is-inline-outline'); modal.hidden = true;
    if (documentValue && project.id === projectId) { modal.hidden = false; renderMode(); }
    else open({ inline: true });
  }

  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (saving) {
      if (!(await saving)) return false;
      return flush();
    }
    if (!documentValue || generation === savedGeneration) return true;
    const snapshot = structuredClone(documentValue);
    const savingGeneration = generation;
    const savingProject = projectId;
    status.textContent = '正在保存…';
    saving = (async () => {
      try {
        await window.writerApi.saveOutline({ projectId: savingProject, document: snapshot, origin });
        savedGeneration = savingGeneration;
        status.textContent = generation === savedGeneration ? '已自动保存' : '尚未保存…';
        return true;
      } catch (error) {
        status.textContent = `保存失败：${error.message || error}，请点击“保存大纲”重试`;
        notify('大纲保存失败，请重试后再关闭窗口。', 'error');
        return false;
      } finally {
        saving = null;
      }
    })();
    const success = await saving;
    if (success && generation !== savedGeneration) return flush();
    return success;
  }

  function syncFromText() {
    const previous = documentValue.nodes;
    const used = new Set();
    documentValue.nodes = text.value === '' ? [] : text.value.split('\n\n').map((part, index) => {
      let existing = previous.find((node) => node.text === part && !used.has(node.id));
      if (!existing && previous[index] && !used.has(previous[index].id)) existing = previous[index];
      if (existing) used.add(existing.id);
      return { id: existing?.id || makeId(), type: 'text', text: part, ...position(index), ...(existing ? { x: existing.x, y: existing.y } : {}), width: existing?.width || 280, height: existing?.height || 190 };
    });
    const ids = new Set(documentValue.nodes.map((node) => node.id));
    documentValue.edges = documentValue.edges.filter((edge) => ids.has(edge.fromNode) && ids.has(edge.toNode));
    markChanged('text');
  }

  function renderTransform() {
    const { zoom, panX, panY } = view();
    el('outlineWorld').style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;

    viewport.style.setProperty('--outline-edge-hit', `${8 / zoom}px`);
    // Keep dots from merging into a gray fill at overview zoom levels.
    const gridOpacity = Math.max(0, Math.min(1, (zoom - 0.25) / 0.5));
    viewport.style.setProperty('--outline-grid-opacity', String(gridOpacity));
    viewport.style.backgroundSize = `${Math.max(12, 22 * zoom)}px ${Math.max(12, 22 * zoom)}px`;
    viewport.style.backgroundPosition = `${panX}px ${panY}px`;
  }

  const directions = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
  function anchor(node, side) {
    return { x: node.x + (side === 'left' ? 0 : side === 'right' ? node.width : node.width / 2), y: node.y + (side === 'top' ? 0 : side === 'bottom' ? node.height : node.height / 2) };
  }
  function curve(from, fromSide, to, toSide) {
    const bend = Math.max(45, Math.min(250, Math.hypot(to.x - from.x, to.y - from.y) * 0.45));
    const a = directions[fromSide]; const b = directions[toSide];
    return `M ${from.x} ${from.y} C ${from.x + a[0] * bend} ${from.y + a[1] * bend}, ${to.x + b[0] * bend} ${to.y + b[1] * bend}, ${to.x} ${to.y}`;
  }
  function worldPoint(clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    return { x: (clientX - rect.left - view().panX) / view().zoom, y: (clientY - rect.top - view().panY) / view().zoom };
  }
  function connectionTarget(event) {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const card = target?.closest('.outline-node');
    const node = documentValue.nodes.find((item) => item.id === card?.dataset.nodeId);
    if (!node || node.id === pointer?.fromNode) return null;
    const port = target.closest('[data-outline-port]');
    const point = worldPoint(event.clientX, event.clientY);
    const side = port?.dataset.outlinePort || Object.keys(directions).sort((a, b) => {
      const aa = anchor(node, a); const bb = anchor(node, b);
      return Math.hypot(point.x - aa.x, point.y - aa.y) - Math.hypot(point.x - bb.x, point.y - bb.y);
    })[0];
    return { node, side };
  }

  function renderEdges() {
    const svg = el('outlineEdges');
    svg.replaceChildren();
    const ns = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(ns, 'defs');
    const marker = document.createElementNS(ns, 'marker');
    for (const [key, value] of Object.entries({ id: 'outlineArrow', viewBox: '0 0 10 10', refX: '8', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' })) marker.setAttribute(key, value);
    const triangle = document.createElementNS(ns, 'path');
    triangle.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
    triangle.setAttribute('fill', '#b5b5b9');
    marker.append(triangle); defs.append(marker); svg.append(defs);
    documentValue.edges.forEach((edge) => {
      const from = documentValue.nodes.find((node) => node.id === edge.fromNode);
      const to = documentValue.nodes.find((node) => node.id === edge.toNode);
      if (!from || !to) return;
      const line = document.createElementNS(ns, 'path');
      line.setAttribute('d', curve(anchor(from, edge.fromSide), edge.fromSide, anchor(to, edge.toSide), edge.toSide));
      line.setAttribute('marker-end', 'url(#outlineArrow)');
      line.dataset.edgeId = edge.id;
      if (edge.id === selectedEdgeId) line.classList.add('is-selected');
      const hit = line.cloneNode(); hit.removeAttribute('data-edge-id'); hit.removeAttribute('marker-end'); hit.classList.add('outline-edge-hit'); hit.dataset.edgeHit = edge.id; svg.append(hit, line);
    });
    const draft = pointer?.kind === 'connect' ? pointer : pendingConnection;
    if (draft) {
      const from = documentValue.nodes.find((node) => node.id === draft.fromNode);
      if (!from) return;
      const line = document.createElementNS(ns, 'path');
      const to = draft.target ? anchor(draft.target.node, draft.target.side) : draft.point;
      const toSide = draft.target?.side || { top: 'bottom', right: 'left', bottom: 'top', left: 'right' }[draft.fromSide];
      line.setAttribute('d', curve(anchor(from, draft.fromSide), draft.fromSide, to, toSide));
      line.setAttribute('marker-end', 'url(#outlineArrow)');
      line.classList.add('is-draft'); svg.append(line);
    }
  }

  function finishEditing({ clearSelection = false, save = true, render = true } = {}) {
    if (editingNodeId) {
      const input = nodesElement.querySelector('.outline-node.is-editing textarea');
      if (input && document.activeElement === input) input.blur();
    }
    editingNodeId = '';
    if (clearSelection) { selectedNodeId = ''; selectedNodeIds.clear(); selectedEdgeId = ''; }
    if (render) renderCanvas();
    else {
      for (const card of nodesElement.children) {
        const node = documentValue.nodes.find((item) => item.id === card.dataset.nodeId);
        card.classList.remove('is-editing');
        card.classList.toggle('is-selected', selectedNodeIds.has(card.dataset.nodeId));
        card.querySelector('textarea').hidden = true;
        const preview = card.querySelector('.outline-node-preview');
        preview.textContent = node.text || '点击输入文字…'; preview.hidden = false;
      }
    }
    if (save) flush();
  }

  function editNode(id) {
    selectedNodeId = id; selectedNodeIds = new Set([id]); editingNodeId = id; selectedEdgeId = '';
    renderCanvas();
    const input = nodesElement.querySelector('.is-editing textarea');
    input?.focus();
    if (input) input.setSelectionRange(input.value.length, input.value.length);
  }

  function renderCanvas() {
    nodesElement.replaceChildren();
    documentValue.nodes.forEach((node, index) => {
      const card = document.createElement('article');
      card.className = `outline-node${selectedNodeIds.has(node.id) ? ' is-selected' : ''}${node.id === editingNodeId ? ' is-editing' : ''}`; card.dataset.nodeId = node.id;
      card.style.left = `${node.x}px`; card.style.top = `${node.y}px`;
      card.style.width = `${node.width}px`; card.style.height = `${node.height}px`;
      const grip = document.createElement('div'); grip.className = 'outline-node-grip';
      const number = document.createElement('strong'); number.textContent = String(index + 1).padStart(2, '0');
      const label = document.createElement('span'); label.textContent = '写作顺序';
      grip.append(number, label);
      for (const [action, symbol, title, disabled] of [
        ['up', '↑', '提前一项', index === 0],
        ['down', '↓', '延后一项', index === documentValue.nodes.length - 1],
        ['delete', '×', '删除卡片', false],
      ]) {
        const button = document.createElement('button');
        button.type = 'button'; button.dataset.outlineAction = action; button.textContent = symbol;
        button.title = title; button.setAttribute('aria-label', `${title} ${index + 1}`); button.disabled = disabled;
        grip.append(button);
      }
      const input = document.createElement('textarea');
      input.value = node.text; input.placeholder = '写下这一部分的想法…'; input.spellcheck = false;
      input.setAttribute('aria-label', `第 ${index + 1} 张大纲卡片`);
      input.hidden = node.id !== editingNodeId;
      const preview = document.createElement('div'); preview.className = 'outline-node-preview';
      preview.textContent = node.text || '点击输入文字…'; preview.hidden = node.id === editingNodeId;
      card.append(grip, preview, input);
      for (const side of Object.keys(directions)) {
        const port = document.createElement('button'); port.type = 'button';
        port.className = `outline-port outline-port--${side}`; port.dataset.outlinePort = side;
        port.title = '拖动连接到另一张卡片'; port.setAttribute('aria-label', `${index + 1} 号卡片${{ top: '上', right: '右', bottom: '下', left: '左' }[side]}侧连线`);
        card.append(port);
      }
      nodesElement.append(card);
    });
    el('outlineCanvasEmpty').hidden = documentValue.nodes.length > 0;
    renderEdges(); renderTransform();
  }

  function renderMode() {
    dismissConnection();
    const canvas = view().mode === 'canvas';
    el('outlineTextPanel').hidden = canvas;
    el('outlineCanvasPanel').hidden = !canvas;
    el('outlineCanvasTools').hidden = !canvas;
    el('outlineTextTab').setAttribute('aria-selected', String(!canvas));
    el('outlineCanvasTab').setAttribute('aria-selected', String(canvas));
    text.value = contents();
    if (canvas) renderCanvas();
    el('outlineInsertButton').disabled = !contents().trim();
  }

  async function open(options = {}) {
    if (loading) return;
    if (!nativeWindow && !options.inline && typeof window.writerApi.openOutlineWindow === 'function') {
      const project = getProject();
      if (!project) return notify('请先选择文稿项目。', 'warning');
      try { if (!(await flush())) return; await window.writerApi.openOutlineWindow({ projectId: project.id }); }
      catch (error) { notify(error.message || String(error), 'error'); }
      return;
    }
    if (!modal.hidden) { modal.querySelector('.outline-dialog').focus(); return; }
    const project = getProject();
    if (!project) return notify('请先选择文稿项目。', 'warning');
    opener = document.activeElement;
    loading = true;
    modal.hidden = false;
    el('outlineProjectName').textContent = project.name;
    el('outlineTextPanel').hidden = true;
    el('outlineCanvasPanel').hidden = true;
    for (const button of modal.querySelectorAll('button')) button.disabled = true;
    status.textContent = '正在读取大纲…';
    try {
      const result = await window.writerApi.getOutline({ projectId: project.id });
      projectId = project.id; documentValue = result.document;
      selectedNodeId = ''; selectedNodeIds.clear(); editingNodeId = ''; selectedEdgeId = '';
      generation = 0; savedGeneration = 0;
      status.textContent = documentValue.nodes.length ? '大纲已载入' : '大纲为空，开始记录你的想法';
      for (const button of modal.querySelectorAll('button')) button.disabled = false;
      renderMode(); resetHistory();
      (view().mode === 'canvas' ? el('outlineAddNode') : text).focus();
    } catch (error) {
      modal.hidden = true; documentValue = null;
      notify(error.message || String(error), 'error');
      opener?.focus();
    } finally { loading = false; }
  }

  async function close() {
    if (loading || !(await flush())) return false;
    if (nativeWindow) { await window.writerApi.closeOutlineWindow(); return true; }
    if (inlineMounted) { finishEditing({ clearSelection: true, save: false }); return true; }
    if (documentValue) finishEditing({ clearSelection: true, save: false });
    modal.hidden = true;
    opener?.focus();
    return true;
  }

  function setMode(mode) {
    if (!documentValue || loading) return;
    editingNodeId = ''; selectedNodeId = ''; selectedNodeIds.clear(); selectedEdgeId = '';
    view().mode = mode; renderMode(); markChanged();
  }

  function addNode(point = null) {
    dismissConnection();
    if (documentValue.nodes.length >= 1000) return notify('最多支持 1000 张大纲卡片。', 'warning');
    const { panX, panY, zoom } = view();
    const offset = (documentValue.nodes.length % 5) * 24;
    const node = { id: makeId(), type: 'text', text: '', x: point?.x ?? ((50 - panX) / zoom + offset), y: point?.y ?? ((50 - panY) / zoom + offset), width: 280, height: 190 };
    documentValue.nodes.push(node);
    markChanged(); editNode(node.id);
  }

  const connectionMenu = document.createElement('div');
  connectionMenu.className = 'outline-connection-menu';
  connectionMenu.hidden = true;
  const createConnectedNode = document.createElement('button');
  createConnectedNode.type = 'button';
  createConnectedNode.textContent = '＋ 新建卡片';
  createConnectedNode.title = '在此处创建卡片并连接';
  connectionMenu.append(createConnectedNode);
  viewport.append(connectionMenu);
  document.addEventListener('pointerdown', (event) => {
    if (pendingConnection && !event.target.closest('.outline-connection-menu')) dismissConnection();
  });

  function dismissConnection() {
    if (!pendingConnection) return;
    pendingConnection = null;
    connectionMenu.hidden = true;
    if (documentValue) renderEdges();
  }

  function offerConnectedNode(connection) {
    pendingConnection = connection;
    const rect = viewport.getBoundingClientRect();
    connectionMenu.hidden = false;
    const x = connection.clientX - rect.left;
    const y = connection.clientY - rect.top;
    connectionMenu.style.left = `${Math.max(8, Math.min(rect.width - connectionMenu.offsetWidth - 8, x + 12))}px`;
    connectionMenu.style.top = `${Math.max(8, Math.min(rect.height - connectionMenu.offsetHeight - 8, y + 12))}px`;
    renderEdges();
  }

  createConnectedNode.addEventListener('click', () => {
    const connection = pendingConnection;
    if (!connection) return;
    if (documentValue.nodes.length >= 1000) {
      notify('最多支持 1000 张大纲卡片。', 'warning'); return;
    }
    const { point, fromNode, fromSide } = connection;
    const toSide = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' }[fromSide];
    const node = {
      id: makeId(), type: 'text', text: '',
      x: point.x - (toSide === 'right' ? 280 : toSide === 'top' || toSide === 'bottom' ? 140 : 0),
      y: point.y - (toSide === 'bottom' ? 190 : toSide === 'left' || toSide === 'right' ? 95 : 0),
      width: 280, height: 190,
    };
    documentValue.nodes.push(node);
    documentValue.edges.push({ id: makeId(), fromNode, fromSide, toNode: node.id, toSide, toEnd: 'arrow' });
    pendingConnection = null;
    connectionMenu.hidden = true;
    markChanged();
    editNode(node.id);
  });

  function zoomAt(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    const settings = view(); const old = settings.zoom;
    settings.zoom = Math.min(2, Math.max(0.05, old * factor));
    settings.panX = x - (x - settings.panX) * settings.zoom / old;
    settings.panY = y - (y - settings.panY) * settings.zoom / old;
    renderTransform(); markChanged();
  }

  el('openOutlineButton').textContent = '大纲';
  el('openOutlineButton').addEventListener('click', () => showSidebar ? showSidebar() : open());
  el('closeOutlineButton').addEventListener('click', close);
  el('outlineTextTab').addEventListener('click', () => setMode('text'));
  el('outlineCanvasTab').addEventListener('click', () => setMode('canvas'));
  text.addEventListener('input', syncFromText);
  el('outlineSaveButton').addEventListener('click', flush);
  el('outlineAddNode').addEventListener('click', () => addNode());
  el('outlineFirstNode').addEventListener('click', () => addNode());
  el('outlineArrange').addEventListener('click', () => {
    documentValue.nodes.forEach((node, index) => Object.assign(node, position(index)));
    Object.assign(view(), { panX: 36, panY: 36, zoom: 1 });
    renderCanvas(); markChanged();
  });
  el('outlineInsertButton').addEventListener('click', async () => {
    const value = contents();
    if (!value.trim() || !(await flush())) return;
    if (getProject()?.id !== projectId) return notify('项目已切换，请重新打开大纲。', 'warning');
    if (nativeWindow || inlineMounted) { await insertText(value); return; }
    if (await close()) insertText(value);
  });
  nodesElement.addEventListener('input', (event) => {
    const card = event.target.closest('[data-node-id]');
    const node = documentValue.nodes.find((item) => item.id === card?.dataset.nodeId);
    if (node && event.target.tagName === 'TEXTAREA') { node.text = event.target.value; markChanged(`text:${node.id}`); }
  });
  nodesElement.addEventListener('click', (event) => {
    if (suppressClick && event.isTrusted) return;
    const button = event.target.closest('[data-outline-action]');
    if (!button) {
      if (event.target.closest('[data-outline-port], .outline-node-grip, textarea')) return;
      const card = event.target.closest('[data-node-id]');
      if (card && !(event.isTrusted && selectedNodeIds.size > 1)) editNode(card.dataset.nodeId);
      return;
    }
    const id = button.closest('[data-node-id]').dataset.nodeId;
    const index = documentValue.nodes.findIndex((item) => item.id === id);
    const action = button.dataset.outlineAction;
    if (action === 'delete') {
      documentValue.nodes.splice(index, 1);
      documentValue.edges = documentValue.edges.filter((edge) => edge.fromNode !== id && edge.toNode !== id);
      if (editingNodeId === id) editingNodeId = '';
      selectedNodeIds.delete(id);
      if (selectedNodeId === id) selectedNodeId = '';
    }
    else {
      const target = index + (action === 'up' ? -1 : 1);
      if (target < 0 || target >= documentValue.nodes.length) return;
      [documentValue.nodes[index], documentValue.nodes[target]] = [documentValue.nodes[target], documentValue.nodes[index]];
    }
    renderCanvas(); markChanged();
  });
  const marquee = document.createElement('div'); marquee.className = 'outline-marquee'; marquee.hidden = true; viewport.append(marquee);
  function paintSelection() {
    for (const card of nodesElement.children) card.classList.toggle('is-selected', selectedNodeIds.has(card.dataset.nodeId));
  }
  viewport.addEventListener('pointerdown', (event) => {
    if (!documentValue) return;
    if (event.target.closest('.outline-connection-menu')) return;
    dismissConnection();
    if (event.button === 1 || (event.button === 0 && spacePressed)) {
      finishEditing({ render: false });
      pointer = { kind: 'pan', id: event.pointerId, startX: event.clientX, startY: event.clientY, x: view().panX, y: view().panY, moved: false };
    } else {
      const port = event.target.closest('[data-outline-port]');
      if (event.button === 0 && port) {
        const fromNode = port.closest('[data-node-id]').dataset.nodeId;
        finishEditing({ clearSelection: true, render: false }); selectedNodeId = fromNode; selectedNodeIds.add(fromNode); paintSelection();
        pointer = { kind: 'connect', id: event.pointerId, fromNode, fromSide: port.dataset.outlinePort, point: worldPoint(event.clientX, event.clientY), startX: event.clientX, startY: event.clientY, moved: false };
      } else {
        if (event.button !== 0 || event.target.closest('button, textarea, [data-edge-id], [data-edge-hit]')) return;
        const card = event.target.closest('.outline-node');
        const node = card ? documentValue.nodes.find(item => item.id === card.dataset.nodeId) : null;
        if (node) {
          finishEditing({ render: false }); selectedEdgeId = '';
          if (event.shiftKey) {
            if (selectedNodeIds.has(node.id)) selectedNodeIds.delete(node.id); else selectedNodeIds.add(node.id);
            selectedNodeId = [...selectedNodeIds][0] || ''; paintSelection(); event.preventDefault(); return;
          }
          if (!selectedNodeIds.has(node.id)) selectedNodeIds = new Set([node.id]);
          selectedNodeId = node.id; paintSelection();
          pointer = { kind: 'move', id: event.pointerId, startX: event.clientX, startY: event.clientY, node,
            nodes: documentValue.nodes.filter(n => selectedNodeIds.has(n.id)).map(n => ({node:n,x:n.x,y:n.y})), moved: false };
        } else {
          const base = event.shiftKey ? new Set(selectedNodeIds) : new Set();
          finishEditing({ clearSelection: !event.shiftKey, render: false }); paintSelection(); viewport.focus();
          pointer = { kind: 'select', id: event.pointerId, startX: event.clientX, startY: event.clientY, start: worldPoint(event.clientX,event.clientY), base, moved: false };
        }
      }
    }
    viewport.setPointerCapture(event.pointerId); event.preventDefault();
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (pointer.kind === 'connect') {
      pointer.point = worldPoint(event.clientX, event.clientY); pointer.target = connectionTarget(event);
      pointer.moved ||= Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 4;
      for (const card of nodesElement.children) card.classList.toggle('is-connect-target', card.dataset.nodeId === pointer.target?.node.id);
      renderEdges(); return;
    }
    const dx = event.clientX - pointer.startX, dy = event.clientY - pointer.startY;
    pointer.moved ||= Math.abs(dx) + Math.abs(dy) > 4;
    if (!pointer.moved) return;
    if (pointer.kind === 'select') {
      const end = worldPoint(event.clientX,event.clientY), start = pointer.start;
      const left = Math.min(start.x,end.x), top = Math.min(start.y,end.y), right = Math.max(start.x,end.x), bottom = Math.max(start.y,end.y);
      selectedNodeIds = new Set(pointer.base);
      for (const node of documentValue.nodes) if (node.x <= right && node.x+node.width >= left && node.y <= bottom && node.y+node.height >= top) selectedNodeIds.add(node.id);
      selectedNodeId = [...selectedNodeIds][0] || ''; paintSelection();
      const rect = viewport.getBoundingClientRect();
      Object.assign(marquee.style,{left:`${Math.min(pointer.startX,event.clientX)-rect.left}px`,top:`${Math.min(pointer.startY,event.clientY)-rect.top}px`,width:`${Math.abs(dx)}px`,height:`${Math.abs(dy)}px`}); marquee.hidden = false;
    } else if (pointer.kind === 'move') {
      const minX=Math.min(...pointer.nodes.map(n=>n.x)), maxX=Math.max(...pointer.nodes.map(n=>n.x));
      const minY=Math.min(...pointer.nodes.map(n=>n.y)), maxY=Math.max(...pointer.nodes.map(n=>n.y));
      const moveX=Math.max(-100000-minX,Math.min(100000-maxX,dx/view().zoom));
      const moveY=Math.max(-100000-minY,Math.min(100000-maxY,dy/view().zoom));
      for (const item of pointer.nodes) {
        item.node.x=item.x+moveX; item.node.y=item.y+moveY;
        const card=[...nodesElement.children].find(card=>card.dataset.nodeId===item.node.id);
        card.style.left=`${item.node.x}px`; card.style.top=`${item.node.y}px`;
      }
      renderEdges();
    } else if (pointer.kind === 'pan') {
      view().panX = pointer.x + dx; view().panY = pointer.y + dy; renderTransform();
    }
  });
  const endPointer = (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const current = pointer;
    if (current.kind === 'connect' && event.type === 'pointerup') {
      const target = connectionTarget(event);
      if (target && !documentValue.edges.some(edge => edge.fromNode === current.fromNode && edge.fromSide === current.fromSide && edge.toNode === target.node.id && edge.toSide === target.side)) {
        documentValue.edges.push({ id: makeId(), fromNode: current.fromNode, fromSide: current.fromSide, toNode: target.node.id, toSide: target.side, toEnd: 'arrow' }); markChanged();
      } else if (!target && current.moved && !document.elementFromPoint(event.clientX, event.clientY)?.closest('.outline-node')) {
        const rect = viewport.getBoundingClientRect();
        if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
          offerConnectedNode({ fromNode: current.fromNode, fromSide: current.fromSide, point: worldPoint(event.clientX, event.clientY), clientX: event.clientX, clientY: event.clientY });
        }
      }
    } else if (current.kind === 'disconnect' && current.moved && event.type === 'pointerup') {
      documentValue.edges=documentValue.edges.filter(edge=>edge.id!==current.edgeId); selectedEdgeId=''; markChanged();
    } else if (current.moved && ['move','pan'].includes(current.kind)) markChanged();
    pointer = null; marquee.hidden = true;
    suppressClick = current.moved || ['connect','disconnect'].includes(current.kind);
    setTimeout(() => { suppressClick = false; }, 0);
    if (!current.moved && current.node && selectedNodeIds.size === 1 && event.type === 'pointerup') { suppressClick = true; editNode(current.node.id); }
    else renderCanvas();
    if(viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
  };
  viewport.addEventListener('pointerup', endPointer);
  viewport.addEventListener('pointercancel', endPointer);
  viewport.addEventListener('lostpointercapture', endPointer);
  viewport.addEventListener('contextmenu', event => event.preventDefault());
  window.addEventListener('keydown', event => {
    if(event.code==='Space' && !event.target.closest('textarea, input, button, [contenteditable="true"]')) { spacePressed=true; viewport.classList.add('is-panning'); event.preventDefault(); }
  });
  const releaseSpace=()=>{spacePressed=false;viewport.classList.remove('is-panning');};
  window.addEventListener('keyup', event=>{if(event.code==='Space')releaseSpace();}); window.addEventListener('blur',releaseSpace);
  viewport.addEventListener('dblclick', (event) => {
    if (!documentValue || loading) return;
    if (event.target.closest('.outline-node, button, .outline-connection-menu, [data-edge-id], [data-edge-hit]')) return;
    event.preventDefault(); addNode(worldPoint(event.clientX, event.clientY));
  });
  el('outlineEdges').addEventListener('pointerdown', (event) => {
    const edge = event.target.closest('[data-edge-id], [data-edge-hit]');
    if (!edge || event.button !== 0 || spacePressed) return;
    event.stopPropagation(); event.preventDefault();
    finishEditing({ clearSelection: true, render: false }); selectedEdgeId = edge.dataset.edgeId || edge.dataset.edgeHit;
    pointer={kind:'disconnect',id:event.pointerId,edgeId:selectedEdgeId,startX:event.clientX,startY:event.clientY,moved:false};
    renderCanvas(); viewport.focus(); viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('wheel', (event) => {
    if (!documentValue || pointer) return;
    if (event.target.closest('textarea') && !event.ctrlKey) return;
    if (!event.deltaY) return;
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    zoomAt(event.deltaY < 0 ? 1.1 : 1 / 1.1, event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  modal.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault(); event.stopPropagation();
      restoreHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo'); return;
    }
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (pointer) { pointer = null; marquee.hidden = true; renderCanvas(); }
      else if (pendingConnection) { dismissConnection(); viewport.focus(); }
      else if (editingNodeId || selectedNodeIds.size || selectedEdgeId) { finishEditing({ clearSelection: true }); viewport.focus(); }
      else close();
    }
    if (['Delete', 'Backspace'].includes(event.key) && !event.target.closest('textarea, input') && view()?.mode === 'canvas') {
      if (selectedNodeIds.size || selectedEdgeId) {
        event.preventDefault(); event.stopPropagation();
        documentValue.nodes = documentValue.nodes.filter((node) => !selectedNodeIds.has(node.id));
        documentValue.edges = documentValue.edges.filter((edge) => edge.id !== selectedEdgeId && !selectedNodeIds.has(edge.fromNode) && !selectedNodeIds.has(edge.toNode));
        selectedNodeId = ''; selectedNodeIds.clear(); selectedEdgeId = ''; editingNodeId = ''; renderCanvas(); markChanged();
      }
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); flush(); }
  });
  const dialog = modal.querySelector('.outline-dialog');
  const header = modal.querySelector('.outline-header');
  const resizeHandle = document.createElement('div'); resizeHandle.className = 'outline-resize-handle';
  resizeHandle.title = '拖动调整窗口大小'; dialog.append(resizeHandle);
  resizeHandle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const rect = dialog.getBoundingClientRect();
    windowPointer = { kind: 'resize', id: event.pointerId, x: event.clientX, y: event.clientY, width: rect.width, height: rect.height, left: rect.left, top: rect.top };
    dialog.style.left = `${rect.left}px`; dialog.style.top = `${rect.top}px`; dialog.style.transform = 'none';
    resizeHandle.setPointerCapture(event.pointerId); event.preventDefault();
  });
  document.addEventListener('pointermove', (event) => {
    if (windowPointer?.kind !== 'resize' || windowPointer.id !== event.pointerId) return;
    dialog.style.width = `${Math.max(Math.min(420, window.innerWidth - 24), Math.min(window.innerWidth - windowPointer.left - 6, windowPointer.width + event.clientX - windowPointer.x))}px`;
    dialog.style.height = `${Math.max(320, Math.min(window.innerHeight - windowPointer.top - 6, windowPointer.height + event.clientY - windowPointer.y))}px`;
  }, true);
  resizeHandle.addEventListener('pointerup', () => { windowPointer = null; });
  resizeHandle.addEventListener('pointercancel', () => { windowPointer = null; });
  document.addEventListener('pointerup', () => { if (windowPointer?.kind === 'resize') windowPointer = null; }, true);
  header.title = nativeWindow ? '' : '拖动移动大纲浮窗，拖动右下角调整大小';
  header.addEventListener('pointerdown', (event) => {
    if (nativeWindow) return;
    if (event.button !== 0 || event.target.closest('button')) return;
    const rect = dialog.getBoundingClientRect();
    windowPointer = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    dialog.style.width = `${rect.width}px`; dialog.style.height = `${rect.height}px`;
    dialog.style.left = `${rect.left}px`; dialog.style.top = `${rect.top}px`; dialog.style.transform = 'none';
    header.setPointerCapture(event.pointerId); event.preventDefault();
  });
  header.addEventListener('pointermove', (event) => {
    if (!windowPointer || windowPointer.kind === 'resize' || windowPointer.id !== event.pointerId) return;
    dialog.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, windowPointer.left + event.clientX - windowPointer.x))}px`;
    dialog.style.top = `${Math.max(0, Math.min(window.innerHeight - 45, windowPointer.top + event.clientY - windowPointer.y))}px`;
  });
  header.addEventListener('pointerup', () => { windowPointer = null; });
  header.addEventListener('pointercancel', () => { windowPointer = null; });
  document.addEventListener('pointerdown', (event) => {
    if (!modal.hidden && editingNodeId && !dialog.contains(event.target)) finishEditing({ clearSelection: true });
  });
  window.addEventListener('resize', () => {
    const rect = dialog.getBoundingClientRect();
    if (rect.left > window.innerWidth - 80) dialog.style.left = `${Math.max(0, window.innerWidth - 80)}px`;
    if (rect.top > window.innerHeight - 45) dialog.style.top = `${Math.max(0, window.innerHeight - 45)}px`;
    if (sidebarHost?.isConnected && sidebarHost.classList.contains('is-outline-sidebar')) renderSidebar(sidebarHost);
  });
  if (typeof window.writerApi.onOutlineChanged === 'function') window.writerApi.onOutlineChanged(async ({ projectId: changedId, origin: changedOrigin }) => {
    if (changedId !== getProject()?.id || changedOrigin === origin || !documentValue || loading) return;
    if (!(await flush())) return;
    const expected = projectId, sequence = ++sidebarSequence;
    try {
      const result = await window.writerApi.getOutline({ projectId: changedId });
      if (expected !== projectId || sequence !== sidebarSequence || hasPending()) return;
      documentValue = result.document;
      selectedNodeIds = new Set([...selectedNodeIds].filter(id => documentValue.nodes.some(node=>node.id===id)));
      editingNodeId = ''; renderMode(); resetHistory();
    } catch(error) { notify(error.message || String(error), 'error'); }
  });
  return { open, close, flush, hasPending, renderSidebar, detachSidebar, isOpen: () => !modal.hidden };
};
