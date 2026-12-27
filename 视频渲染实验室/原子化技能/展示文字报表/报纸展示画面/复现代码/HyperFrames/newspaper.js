/* All geometry uses the paper's original pixel space. The parent owns camera motion. */
(() => {
  const config = window.NEWSPAPER;
  const { width, height } = config.canvas;
  const root = document.querySelector('#newspaper');
  const paper = document.querySelector('#paper');
  const artwork = document.querySelector('#artwork');
  const textLayer = document.querySelector('#text-layer');
  const marks = document.querySelector('#marks');
  const annotations = document.querySelector('#annotations');
  const blocks = new Map();
  const effects = [];
  const diagnostics = [];
  root.dataset.width = width;
  root.dataset.height = height;
  root.dataset.duration = config.duration;
  document.documentElement.style.width = document.body.style.width = `${width}px`;
  document.documentElement.style.height = document.body.style.height = `${height}px`;
  root.style.width = paper.style.width = `${width}px`;
  root.style.height = paper.style.height = `${height}px`;
  artwork.src = config.image;

  function place(element, box) {
    Object.assign(element.style, {
      left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`
    });
  }

  for (const block of config.blocks) {
    const element = document.createElement('p');
    element.className = 'text-block';
    element.id = block.id;
    element.textContent = block.text;
    element.style.fontSize = `${config.groups[block.group].fontSize}px`;
    place(element, block.box);
    textLayer.append(element);
    blocks.set(block.id, element);
  }

  // Wrap every target before measuring so multiple annotations on one block stay stable.
  for (const action of config.actions) {
    const block = blocks.get(action.block);
    const text = config.blocks.find(item => item.id === action.block).text;
    let start = -1;
    let from = 0;
    for (let index = 0; index <= (action.occurrence ?? 0); index++) {
      start = text.indexOf(action.target, from);
      from = start + action.target.length;
    }
    if (start < 0) throw new Error(`目标文字不存在 ${action.target}`);
    effects.push({ action, block, start, end: start + action.target.length });
  }
  for (const [id, element] of blocks) {
    const text = config.blocks.find(block => block.id === id).text;
    const relevant = effects.filter(effect => effect.block === element);
    const boundaries = [...new Set([0, text.length, ...relevant.flatMap(effect => [effect.start, effect.end])])].sort((a, b) => a - b);
    element.replaceChildren();
    for (let index = 0; index < boundaries.length - 1; index++) {
      const span = document.createElement('span');
      span.textContent = text.slice(boundaries[index], boundaries[index + 1]);
      span.dataset.textStart = boundaries[index];
      span.dataset.textEnd = boundaries[index + 1];
      element.append(span);
    }
    for (const effect of relevant) {
      effect.spans = [...element.children].filter(span => +span.dataset.textStart >= effect.start && +span.dataset.textEnd <= effect.end);
    }
  }

  const timeline = gsap.timeline({ paused: true });
  const camera = config.camera;
  timeline.from(paper, { opacity: 0, duration: .35, ease: 'power2.out' }, .1);
  timeline.to(paper, {
    x: Math.min(0, Math.max(width - width * camera.scale, width / 2 - camera.x * camera.scale)),
    y: Math.min(0, Math.max(height - height * camera.scale, height / 2 - camera.y * camera.scale)),
    scale: camera.scale, duration: 1.2, ease: 'power3.inOut'
  }, camera.at);
  if (config.returnAt != null) {
    timeline.to(paper, { x: 0, y: 0, scale: 1, duration: 1, ease: 'expo.out' }, config.returnAt);
  }

  function paperRects(effect) {
    const range = document.createRange();
    range.setStartBefore(effect.spans[0]);
    range.setEndAfter(effect.spans.at(-1));
    const parent = paper.getBoundingClientRect();
    const scale = parent.width / width;
    const rects = [...range.getClientRects()].filter(rect => rect.width > .1 && rect.height > .1);
    const lines = [];
    for (const rect of rects) {
      const box = { x: (rect.left - parent.left) / scale, y: (rect.top - parent.top) / scale,
        width: rect.width / scale, height: rect.height / scale };
      const previous = lines.at(-1);
      if (previous && Math.abs(previous.y - box.y) < 2) {
        previous.width = Math.max(previous.x + previous.width, box.x + box.width) - previous.x;
      } else lines.push(box);
    }
    return lines;
  }

  for (const effect of effects) {
    const { action } = effect;
    effect.state = { reveal: 0 };
    timeline.to(effect.state, { reveal: 1, duration: .65, ease: 'power1.inOut' }, action.at);
    effect.markNodes = [];
    // Reserve enough nodes for each line without adding timeline objects asynchronously.
    for (let index = 0; index < action.target.length; index++) {
      const mark = document.createElement('div');
      mark.className = `mark ${action.type === 'circle' ? 'circle' : action.type === 'underline' ? 'underline' : 'marker'}`;
      marks.append(mark);
      effect.markNodes.push(mark);
    }
    if (['extract', 'callout', 'insert'].includes(action.type)) {
      const note = document.createElement('aside');
      note.className = `note ${action.type === 'insert' ? 'insert-note' : ''}`;
      place(note, action.noteBox);
      if (action.type === 'extract') {
        const quote = document.createElement('div');
        quote.className = 'quote';
        quote.textContent = action.target;
        note.append(quote);
        const movingQuote = document.createElement('div');
        movingQuote.className = 'moving-quote';
        movingQuote.textContent = action.target;
        annotations.append(movingQuote);
        effect.movingQuote = movingQuote;
      }
      const explanation = document.createElement('div');
      explanation.textContent = action.note;
      note.append(explanation);
      annotations.append(note);
      effect.note = note;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.classList.add('connector');
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      const path = document.createElementNS(svg.namespaceURI, 'path');
      svg.append(path);
      annotations.prepend(svg);
      effect.path = path;
      effect.state.note = 0;
      timeline.to(effect.state, { note: 1, duration: .75, ease: 'power3.inOut' }, action.at + .7);
      if (action.type === 'extract') {
        timeline.to(effect.spans, { opacity: 0, duration: .22 }, action.at + .7);
      }
      if (action.shiftBlocks?.length) {
        // Every lower paragraph moves, leaving an actual slot in the text flow.
        const below = action.shiftBlocks.map(id => blocks.get(id));
        timeline.to(below, { y: action.shiftBy, duration: .7, ease: 'power3.inOut' }, action.at + .65);
      }
    }
  }

  function updateGeometry() {
    for (const effect of effects) {
      const rects = effect.rects;
      const { action, state } = effect;
      effect.markNodes.forEach((mark, index) => {
        const rect = rects[index];
        mark.style.opacity = rect ? (action.type === 'circle' || action.type === 'underline' ? 1 : .42) : 0;
        if (!rect) return;
        const paddingX = action.type === 'circle' ? Math.max(10, rect.width * .1) : 3;
        const paddingY = action.type === 'circle' ? 16 : 2;
        place(mark, { x: rect.x - paddingX, y: action.type === 'underline' ? rect.y + rect.height : rect.y - paddingY,
          width: rect.width + paddingX * 2, height: action.type === 'underline' ? 3 : rect.height + paddingY * 2 });
        mark.style.clipPath = `inset(0 ${100 * (1 - state.reveal)}% 0 0)`;
      });
      if (!effect.note) continue;
      const origin = rects[0];
      const note = action.noteBox;
      const progress = state.note;
      effect.note.style.opacity = progress;
      if (action.type === 'extract') {
        // Only the selected words travel. The window opens after they reach its quote slot.
        const x = origin.x + (note.x + 24 - origin.x) * progress;
        const y = origin.y + (note.y + 14 - origin.y) * progress;
        const bodySize = config.groups[config.blocks.find(block => block.id === action.block).group].fontSize;
        place(effect.movingQuote, { x, y, width: note.width - 44, height: note.height - 24 });
        effect.movingQuote.style.fontSize = `${bodySize + (26 - bodySize) * progress}px`;
        effect.movingQuote.style.opacity = progress > 0 && progress < 1 ? Math.min(1, progress * 8, (1 - progress) * 8) : 0;
        effect.note.style.opacity = Math.max(0, (progress - .8) * 5);
      } else effect.note.style.transform = `translateY(${12 * (1 - progress)}px)`;
      const startX = origin.x + origin.width / 2;
      const startY = origin.y - 5;
      const routeY = origin.y - 15;
      const routeX = note.x + note.width - 20;
      effect.path.setAttribute('d', `M ${startX} ${startY} L ${startX} ${routeY} L ${routeX} ${routeY} L ${routeX} ${note.y}`);
      effect.path.style.opacity = action.type === 'insert' ? 0 : progress;
      effect.path.style.strokeDasharray = '1000';
      effect.path.style.strokeDashoffset = 1000 * (1 - progress);
    }
  }
  for (const effect of effects) effect.rects = effect.action.lineRects || paperRects(effect);
  window.measureNewspaper = () => effects.map(effect => paperRects(effect));
  timeline.eventCallback('onUpdate', updateGeometry);
  updateGeometry();
  window.__timelines = { newspaper: timeline };
  window.newspaperExportRegions = () => effects.flatMap(effect => [...effect.spans, effect.note].filter(Boolean).map(element => {
    const rect = element.getBoundingClientRect();
    const x = Math.max(0, Math.floor(rect.left - 5));
    const y = Math.max(0, Math.floor(rect.top - 5));
    return { x, y, width: Math.min(width - x, Math.ceil(rect.right + 5) - x),
      height: Math.min(height - y, Math.ceil(rect.bottom + 5) - y) };
  })).filter(rect => rect.width > 5 && rect.height > 5);
  window.newspaperQA = () => {
    diagnostics.length = 0;
    for (const [id, element] of blocks) {
      if (element.scrollHeight > element.clientHeight + 2) diagnostics.push(`${id} 正文溢出`);
    }
    for (const effect of effects) {
      if (effect.note && effect.note.scrollHeight > effect.note.clientHeight + 2) diagnostics.push('批注窗口溢出');
    }
    return { errors: [...diagnostics], groups: config.groups, blocks: blocks.size, effects: effects.length,
      imageLoaded: artwork.complete && artwork.naturalWidth > 0,
      imageAspect: artwork.naturalWidth / artwork.naturalHeight };
  };
})();
