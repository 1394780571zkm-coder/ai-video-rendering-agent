export function createCreativeCanvas({ getFiles, titleInput, getStyle, isLocked, onChange, onLayoutChange, importImages }) {
  const dialog = document.querySelector("#creativeCanvasDialog");
  const viewport = document.querySelector("#creativeCanvasViewport");
  const world = document.querySelector("#creativeCanvasWorld");
  const sizeBox = document.querySelector("#creativeCanvasSize");
  const links = document.querySelector("#creativeCanvasLinks");
  const input = document.querySelector("#canvasImagesInput");
  const status = document.querySelector("#canvasStatus");
  const titleCard = document.querySelector("#canvasTitleCard");
  const styleLabel = document.querySelector("#canvasStyleLabel");
  let zoom = 1;
  let importing = 0;
  let gesture = null;

  const editable = () => !isLocked() && !importing;
  const board = () => getFiles().canvas ||= { notes: [], titlePosition: { x: 48, y: 48 } };
  const place = (node, position) => {
    node.style.left = `${position.x}px`;
    node.style.top = `${position.y}px`;
  };
  const point = (event) => {
    const rect = world.getBoundingClientRect();
    return { x: Math.max(16, (event.clientX - rect.left) / zoom), y: Math.max(16, (event.clientY - rect.top) / zoom) };
  };
  const button = (label, action, className = "") => {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = label;
    node.className = className;
    node.addEventListener("click", action);
    return node;
  };
  const card = (id, heading, position, remove) => {
    const node = document.createElement("article");
    node.className = "canvas-node";
    node.dataset.nodeId = id;
    const header = document.createElement("header");
    header.className = "canvas-node-handle";
    const text = document.createElement("strong");
    text.textContent = heading;
    header.append(text);
    if (remove) header.append(button("×", () => { if (editable()) remove(); }, "canvas-node-remove"));
    node.append(header);
    node._position = position;
    place(node, position);
    world.append(node);
    return node;
  };
  const textarea = (value, placeholder, update) => {
    const node = document.createElement("textarea");
    node.rows = 5;
    node.maxLength = 2000;
    node.value = value;
    node.placeholder = placeholder;
    node.setAttribute("aria-label", placeholder);
    node.addEventListener("input", () => { update(node.value); onChange(); refreshSummary(); });
    return node;
  };
  function refreshSummary() {
    const files = getFiles();
    const count = files.background.length;
    const described = files.background.filter((file) => file.note?.trim()).length;
    document.querySelector("#canvasEntrySummary").textContent = count || titleInput.value.trim() || board().notes.some((note) => note.text?.trim())
      ? `${count} 张参考图 · ${described} 张已有说明${titleInput.value.trim() ? " · 已填标题" : ""}`
      : "添加参考图、用途说明与封面标题";
    styleLabel.textContent = getStyle()?.name || "尚未选择风格 · 返回主界面选择";
  }
  function drawLinks(extra = null) {
    links.replaceChildren();
    for (const file of getFiles().background) {
      if (!file.canvas?.noteVisible) continue;
      const image = world.querySelector(`[data-node-id="image-${CSS.escape(file.id)}"]`);
      const note = world.querySelector(`[data-node-id="note-${CSS.escape(file.id)}"]`);
      if (!image || !note) continue;
      line({ x: file.canvas.image.x + image.offsetWidth, y: file.canvas.image.y + 105 },
        { x: file.canvas.note.x, y: file.canvas.note.y + 75 });
    }
    if (extra) line(extra.from, extra.to);
  }
  function line(from, to) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const bend = Math.max(60, Math.abs(to.x - from.x) / 2);
    path.setAttribute("d", `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`);
    links.append(path);
  }
  function resize() {
    let width = Math.max(1200, viewport.clientWidth / zoom);
    let height = Math.max(720, viewport.clientHeight / zoom);
    for (const node of world.querySelectorAll(".canvas-node")) {
      width = Math.max(width, node.offsetLeft + node.offsetWidth + 100);
      height = Math.max(height, node.offsetTop + node.offsetHeight + 100);
    }
    world.style.width = `${width}px`;
    world.style.height = `${height}px`;
    world.style.transform = `scale(${zoom})`;
    sizeBox.style.width = `${width * zoom}px`;
    sizeBox.style.height = `${height * zoom}px`;
    drawLinks();
  }
  function render() {
    const files = getFiles();
    const data = board();
    world.querySelectorAll(".canvas-node[data-node-id]").forEach((node) => node.remove());
    titleCard._position = data.titlePosition ||= { x: 48, y: 48 };
    place(titleCard, titleCard._position);
    (data.notes || []).forEach((note) => {
      const node = card(note.id, "整体说明", note.position, () => {
        data.notes = data.notes.filter((entry) => entry !== note);
        onChange(); render();
      });
      node.classList.add("canvas-free-note");
      node.append(textarea(note.text, "描述最终图片、图片之间的关系或需要配上的文字解读…", (value) => { note.text = value; }));
    });
    files.background.forEach((file, index) => {
      file.canvas ||= { image: { x: 440, y: 48 + index * 310 }, note: { x: 780, y: 48 + index * 310 }, noteVisible: Boolean(file.note) };
      const image = card(`image-${file.id}`, `参考图 ${index + 1}`, file.canvas.image, () => {
        files.background = files.background.filter((entry) => entry !== file);
        onChange(); render();
      });
      image.classList.add("canvas-image-node");
      const img = document.createElement("img");
      img.src = file.previewUrl || file.assetUrl || "";
      img.alt = file.name;
      img.draggable = false;
      image.append(img);
      const name = document.createElement("small");
      name.textContent = file.name;
      image.append(name);
      const port = button("＋ 拉出用途说明", () => {
        if (!editable() || file.canvas.noteVisible) return;
        file.canvas.noteVisible = true;
        onLayoutChange(); render();
        world.querySelector(`[data-node-id="note-${CSS.escape(file.id)}"] textarea`)?.focus();
      }, "canvas-note-port");
      port.title = "点击添加说明，也可以从这里拖出一条连线";
      port.dataset.referenceId = file.id;
      image.append(port);
      if (file.canvas.noteVisible) {
        const note = card(`note-${file.id}`, `参考图 ${index + 1} · 用途说明`, file.canvas.note, () => {
          file.note = ""; file.canvas.noteVisible = false; onChange(); render();
        });
        note.classList.add("canvas-linked-note");
        note.append(textarea(file.note || "", "这张图片是什么？为什么作为参考？借鉴人物、物件、背景、配色还是构图？", (value) => { file.note = value; }));
      }
    });
    document.querySelector("#canvasEmptyHint").hidden = files.background.length > 0;
    refreshSummary(); resize(); setLocked();
  }
  function setLocked() {
    const locked = !editable();
    dialog.querySelectorAll("input, textarea, .canvas-node-remove, #canvasAddNoteBtn, .canvas-note-port").forEach((node) => { node.disabled = locked; });
    document.querySelector("#canvasUploadLabel").classList.toggle("disabled", locked);
    document.querySelector("#closeCreativeCanvasBtn").disabled = Boolean(importing);
    document.querySelector("#canvasDoneBtn").disabled = Boolean(importing);
    status.textContent = importing ? "正在导入参考图片…" : isLocked() ? "当前风格正在生成，画布暂时只读。" : "拖动卡片标题移动 · 从图片拉出说明 · 拖动空白处平移";
  }
  async function addImages(fileList, position = null) {
    if (!editable()) return;
    const images = Array.from(fileList).filter((file) => file.type.startsWith("image/"));
    if (!images.length) { status.textContent = "请选择或拖入图片文件。"; return; }
    importing += 1; setLocked();
    try { await importImages(images, position); }
    catch (error) { status.textContent = `导入失败：${error.message || error}`; }
    finally { importing -= 1; input.value = ""; render(); }
  }
  input.addEventListener("change", () => addImages(input.files));
  viewport.addEventListener("dragover", (event) => { event.preventDefault(); if (editable()) viewport.classList.add("dragging"); });
  viewport.addEventListener("dragleave", (event) => { if (!viewport.contains(event.relatedTarget)) viewport.classList.remove("dragging"); });
  viewport.addEventListener("drop", (event) => {
    event.preventDefault(); viewport.classList.remove("dragging"); addImages(event.dataTransfer.files, point(event));
  });
  dialog.addEventListener("paste", (event) => {
    if (!event.clipboardData?.files.length) return;
    event.preventDefault(); addImages(event.clipboardData.files);
  });
  world.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const port = event.target.closest(".canvas-note-port");
    const handle = event.target.closest(".canvas-node-handle");
    if (port && editable()) {
      const file = getFiles().background.find((entry) => entry.id === port.dataset.referenceId);
      gesture = { kind: "link", file, start: point(event) };
    } else if (handle && !event.target.closest("button") && editable()) {
      const node = handle.closest(".canvas-node");
      gesture = { kind: "move", node, start: point(event), origin: { ...node._position } };
    } else if (!event.target.closest(".canvas-node")) {
      gesture = { kind: "pan", start: { x: event.clientX, y: event.clientY }, left: viewport.scrollLeft, top: viewport.scrollTop };
    } else return;
    event.preventDefault(); world.setPointerCapture(event.pointerId);
  });
  world.addEventListener("pointermove", (event) => {
    if (!gesture) return;
    const current = point(event);
    if (gesture.kind === "move") {
      Object.assign(gesture.node._position, {
        x: Math.min(6000, Math.max(16, gesture.origin.x + current.x - gesture.start.x)),
        y: Math.min(6000, Math.max(16, gesture.origin.y + current.y - gesture.start.y))
      });
      place(gesture.node, gesture.node._position); drawLinks();
    } else if (gesture.kind === "link") drawLinks({ from: gesture.start, to: current });
    else { viewport.scrollLeft = gesture.left + gesture.start.x - event.clientX; viewport.scrollTop = gesture.top + gesture.start.y - event.clientY; }
  });
  function endGesture(event, cancelled = false) {
    if (!gesture) return;
    const active = gesture; gesture = null;
    if (world.hasPointerCapture(event.pointerId)) world.releasePointerCapture(event.pointerId);
    if (!cancelled && active.kind === "link") {
      const target = point(event);
      if (Math.hypot(target.x - active.start.x, target.y - active.start.y) > 8) active.file.canvas.note = target;
      active.file.canvas.noteVisible = true;
      onLayoutChange(); render();
      world.querySelector(`[data-node-id="note-${CSS.escape(active.file.id)}"] textarea`)?.focus();
    } else if (active.kind === "move") { onLayoutChange(); resize(); }
    else drawLinks();
  }
  world.addEventListener("pointerup", (event) => endGesture(event));
  world.addEventListener("pointercancel", (event) => endGesture(event, true));
  document.querySelector("#canvasAddNoteBtn").addEventListener("click", () => {
    if (!editable()) return;
    const data = board();
    data.notes.push({ id: `brief-${crypto.randomUUID()}`, text: "", position: { x: 48, y: 270 + data.notes.length * 260 } });
    onLayoutChange(); render();
    world.querySelector(`[data-node-id="${data.notes.at(-1).id}"] textarea`)?.focus();
  });
  document.querySelector("#canvasZoom").addEventListener("change", (event) => { zoom = Number(event.target.value); resize(); });
  document.querySelector("#canvasResetViewBtn").addEventListener("click", () => { viewport.scrollTo(0, 0); });
  document.querySelector("#openCreativeCanvasBtn").addEventListener("click", () => { dialog.showModal(); render(); });
  document.querySelector("#closeCreativeCanvasBtn").addEventListener("click", () => { if (!importing) dialog.close(); });
  document.querySelector("#canvasDoneBtn").addEventListener("click", () => { if (!importing) dialog.close(); });
  dialog.addEventListener("cancel", (event) => { if (importing) event.preventDefault(); });
  dialog.addEventListener("close", () => { onLayoutChange(); refreshSummary(); });
  titleInput.addEventListener("input", refreshSummary);
  new ResizeObserver(() => { if (dialog.open) resize(); }).observe(viewport);
  return { render, setLocked, refreshSummary };
}
