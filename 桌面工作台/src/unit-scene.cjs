const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { ordinaryPath, fileDigest } = require("./atomic-artifacts.cjs");
const Editorial = require("./editorial-canvas.cjs");
const WAITING = "awaiting_scene_review";
const LIMIT = 4 * 1024 * 1024;
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
function directory(job, review) {
  if (!/^[\da-f-]{36}$/i.test(review?.id)) throw Error("场景版本无效。");
  return path.join(job.projectRoot, "工程", "单元场景", review.id);
}
const finite = (n) => Number.isFinite(n) && Math.abs(n) <= 1e7;
const positive = (n) => finite(n) && n > 0;
const spatial = {
  worldX: finite,
  worldY: finite,
  worldZ: finite,
  worldRotateX: finite,
  worldRotateY: finite,
  worldRotateZ: finite,
  worldPivotX: finite,
  worldPivotY: finite,
  worldPivotZ: finite,
  worldScale: positive,
  worldScaleX: positive,
  worldScaleY: positive,
  worldScaleZ: positive,
};
function spatialLayer(layer, layers, meta, field) {
  if (layer.type === "camera") return Boolean(meta.world3d) && /^(?:world[XYZ]|worldRotate[XYZ]|worldScale)$/.test(field);
  return layer.type === "model3d" || Boolean(typeof layer.group === "string" && layer.group.trim() &&
    layer.role !== "background" && !layer.worldText && (meta.world3d || layers.some(member =>
      member.group && member.type === "image" && member.frames?.length > 1)));
}
const validLayerTransform = (value) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.entries(value).every(([field, number]) => Object.hasOwn(spatial, field) && spatial[field](number));
const color = (s) => typeof s === "string" && /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(s);
const rgb = (s) => color(s) && s.length === 7;
const props = {
  gridSpacing: n=>finite(n) && n>=16 && n<=180,
  gridWidth: n=>finite(n) && n>=.5 && n<=3,
  hue: finite,
  groupX: finite,
  groupY: finite,
  groupScale: positive,
  groupWidth: positive,
  z: finite,
  feather: (n) => finite(n) && n >= 0 && n <= 128,
  x: finite,
  y: finite,
  scale: positive,
  speed: positive,
  rotation: finite,
  opacity: (n) => finite(n) && n >= 0 && n <= 1,
  start: (n) => finite(n) && n >= 0,
  end: positive,
  fontSize: positive,
  width: positive,
  height: positive,
  text: (s) => typeof s === "string" && s.length <= 50000,
  color,
};
function check(ok, message) {
  if (!ok) throw Error(message);
}
function validateImageControls(layer) {
  if (layer.imageControls === undefined && layer.imageEdits === undefined) return;
  const { imageControls, imageEdits } = layer;
  check(layer.type === "image" && Array.isArray(imageControls) && imageControls.length <= 64, "图片可编辑项无效。");
  const controls = new Map();
  for (const control of imageControls) {
    check(control && typeof control.id === "string" && /^[a-z][\w-]{0,63}$/i.test(control.id) &&
      !Object.hasOwn(Object.prototype, control.id) && !controls.has(control.id) &&
      typeof control.name === "string" && rgb(control.color), "图片可编辑项无效。");
    controls.set(control.id, control);
    const region = control.region;
    if (region !== undefined || control.text !== undefined) {
      check(Array.isArray(region) && region.length === 4 && region.every(n => Number.isInteger(n) && n >= 0 && n <= 8192) &&
        region[2] > 2 && region[3] > 0, "图片可编辑区域无效。");
    }
    if (control.text !== undefined) {
      check(props.text(control.text) && positive(control.fontSize) && control.fontSize <= 256 &&
        (control.weight === undefined || (positive(control.weight) && control.weight <= 1000)) &&
        (control.align === undefined || ["left", "center"].includes(control.align)), "图片文字参数无效。");
    } else if (control.tolerance !== undefined) {
      check(positive(control.tolerance) && control.tolerance <= 255, "图片配色范围无效。");
    }
  }
  if (imageEdits === undefined) return;
  check(imageEdits && typeof imageEdits === "object" && !Array.isArray(imageEdits), "图片参数无效。");
  for (const [id, edits] of Object.entries(imageEdits)) {
    const control = controls.get(id);
    check(control && edits && typeof edits === "object" && !Array.isArray(edits) &&
      Object.entries(edits).every(([key, value]) => key === "color" ? rgb(value) :
        key === "text" && control.text !== undefined && props.text(value) && !/[\r\n]/.test(value)), "图片参数无效。");
  }
}
function validateScene(scene) {
  const [meta, ...layers] = scene;
  check(
    meta?.type === "scene" &&
      [meta.width, meta.height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192) &&
      positive(meta.duration) &&
      (!meta.background || color(meta.background)),
    "场景需要有效的尺寸、时长和背景色。",
  );
  if (meta.world3d !== undefined) {
    const { camera, track, overlays, fade } = meta.world3d || {};
    const vector = (v) => Array.isArray(v) && v.length === 3 && v.every(finite);
    const pair = (p) => Array.isArray(p) && p.length === 2 && p.every(finite);
    check(Array.isArray(camera) && camera.length && camera.every((frame, i) =>
      frame && finite(frame.at) && (!i || frame.at > camera[i - 1].at) && vector(frame.pos) && vector(frame.look) &&
      (frame.fov === undefined || (positive(frame.fov) && frame.fov < 180))), "三维镜头无效。");
    check(track && finite(track.z) && finite(track.startX) && Array.isArray(track.ticks) &&
      track.ticks.every(tick => finite(tick?.x)) && Array.isArray(track.drawStops) && track.drawStops.length &&
      track.drawStops.every((stop, i) => pair(stop) && (!i || stop[0] > track.drawStops[i - 1][0])), "三维轨道无效。");
    check(Array.isArray(overlays) && overlays.every(range => pair(range) && range[1] > range[0]) &&
      pair(fade) && fade[1] > fade[0], "三维场景时段无效。");
  }
  if (meta.responsive) {
    const {width,height,regions={}}=meta.responsive;
    check([width,height].every(n=>positive(n)&&n<=8192) && regions && typeof regions==="object" && !Array.isArray(regions),"画幅母版尺寸无效");
    const box=b=>Array.isArray(b)&&b.length===4&&b.every(finite)&&positive(b[2])&&positive(b[3]);
    for (const r of Object.values(regions)) {
      check(box(r?.box) && (r.tallBox==null || box(r.tallBox)),"组件排版缺少原始边界");
      for(const key of ["tall","square","wide"]) {
        const dest=r[key];
        if(dest==null) continue;
        check(box(dest)&&dest[0]>=0&&dest[1]>=0&&dest[0]+dest[2]<=100.001&&dest[1]+dest[3]<=100.001,"组件目标区域超出画幅");
      }
    }
  }
  const ids = new Set();
  check(
    layers.every((l) => l && typeof l === "object"),
    "元素记录无效。",
  );
  check(
    layers.some((l) => l.type !== "camera") && layers.filter((l) => l.type === "camera").length === 1,
    "场景需要可编辑的画面元素和一个镜头。",
  );
  for (const l of layers) {
    check(
      ["text", "image", "rect", "path", "camera", "model3d"].includes(l.type) &&
        typeof l.id === "string" &&
        /^[a-zA-Z][\w-]{0,79}$/.test(l.id) &&
        !Object.hasOwn(Object.prototype, l.id) &&
        !ids.has(l.id),
      "场景元素类型或标识无效。",
    );
    ids.add(l.id);
    for (const [field, valid] of Object.entries(props))
      if (Object.hasOwn(l, field)) check(valid(l[field]), `元素 ${l.id} 的 ${field} 无效。`);
    if (l.textFlow !== undefined) {
      check(l.type === "text" && Array.isArray(l.textFlow) && l.textFlow.length <= 50000 &&
        l.textFlow.every(g => g && typeof g.char === "string" && g.char.length > 0 && g.char.length <= 128 &&
          Number.isInteger(g.source) && g.source >= 0 && g.source < layers.length &&
          (g.color === undefined || color(g.color)) && (g.scale === undefined || positive(g.scale)) &&
          (g.x === undefined || finite(g.x)) && (g.y === undefined || finite(g.y))), "文字排版参数无效。");
    }
    for (const path of [l.movePath, l.groupPath, l.worldPath]) {
      if (path === undefined) continue;
      check(Array.isArray(path) && path.length >= 2 && path.length <= 8192 &&
        path.every((p,i) => p && [p.x,p.y,p.z,p.t].every(finite) && p.t >= 0 &&
          (!i || p.t > path[i-1].t)), "位置轨迹需要按时间排列。");
    }
    if (l.gridSpacing!=null || l.gridWidth!=null)
      check(l.type==="rect" && l.role==="background" && l.gridSpacing!=null,"网格只可用于矩形背景，需指定网格间距");
    if (meta.responsive && l.onlyLayout!=null) check(["wide","square","tall"].includes(l.onlyLayout),"元素画幅类型无效");
    if (meta.responsive && l.breakAt!=null) check(l.type==="text" && Number.isInteger(l.breakAt) && l.breakAt>0,"标题换行位置无效");
    if (meta.responsive && l.type==="path" && l.shadow) check(color(l.shadow.color) && finite(l.shadow.blur) && l.shadow.blur>=0 && l.shadow.blur<=120 && finite(l.shadow.y) && Math.abs(l.shadow.y)<=120,"卡片阴影参数无效");
    if (meta.responsive && l.type==="path" && l.edgeColor) check(color(l.edgeColor)&&positive(l.edgeWidth)&&l.edgeWidth<=60,"卡片描边参数无效");
    if (l.type === "model3d") {
      const m = l.model;
      check(meta.world3d && m && finite(m.at) && finite(m.x) && finite(m.zOffset) &&
        positive(m.width) && positive(m.height) && typeof l.group === "string" && l.group.trim(), "三维立牌无效。");
    }
    for (const [field, valid] of Object.entries(spatial))
      if (Object.hasOwn(l, field)) check(spatialLayer(l, layers, meta, field) && valid(l[field]), `元素 ${l.id} 的 ${field} 无效。`);
    if (l.layerTransform !== undefined) {
      check(!["model3d", "camera"].includes(l.type) && !l.worldText && validLayerTransform(l.layerTransform), "图层空间变换无效。");
    }
    if (l.worldText !== undefined) {
      const t = l.worldText;
      check(l.type === "text" && t && finite(t.u) && finite(t.v) &&
        (t.tag === undefined || (Number.isInteger(t.tag) && t.tag >= 0)) &&
        layers.some(model => model.type === "model3d" && model.id === t.model && model.group === l.group),
      "三维文字必须绑定同组立牌。");
    }
    validateImageControls(l);
    if (l.type === "text") check(props.text(l.text), "文字层缺少内容。");
    if (l.type === "path") check(typeof l.d === "string" && l.d.length, "矢量层缺少路径。");
    if (l.type === "rect") check(positive(l.width) && positive(l.height), "色块缺少尺寸。");
    if (l.fillWindow !== undefined) {
      const times = l.fillWindow;
      check(l.type === "rect" && Array.isArray(times) && times.length === 2 &&
        times.every(finite) && times[0] >= 0 && times[1] > times[0], "色块填充时间无效。");
    }
    if (l.type === "image") {
      check(
        l.frames != null
          ? Array.isArray(l.frames) && l.frames.length && l.frames.every((f) => typeof f === "string" && f.length)
          : typeof l.src === "string" && l.src.length,
        "图片层缺少素材。",
      );
      check(l.fps == null || positive(l.fps), "序列帧速率无效。");
    }
    check((l.end ?? meta.duration) > (l.start ?? 0), "结束时间必须晚于出现时间。");
    check(!l.keys || Array.isArray(l.keys), "运动关键点需要按时间排列。");
    let last = -1;
    for (const k of l.keys || []) {
      check(
        finite(k.t) &&
          k.t >= 0 &&
          k.t > last &&
          ["x", "y", "scale", "rotation", "opacity"].every((p) => k[p] == null || props[p](k[p])) &&
          ["worldX", "worldY", "worldZ", "worldRotateX", "worldRotateY", "worldRotateZ", "worldScale"].every(
            (p) => k[p] == null || (spatialLayer(l, layers, meta, p) && spatial[p](k[p])),
          ),
        "运动关键点无效。",
      );
      last = k.t;
    }
  }
}
function validateEdits(scene, edits) {
  check(edits && typeof edits === "object" && !Array.isArray(edits), "元素参数无效。");
  for (const [id, values] of Object.entries(edits)) {
    const layer = scene.slice(1).find((l) => l.id === id);
    check(layer && values && typeof values === "object" && !Array.isArray(values), "元素版本已变化。");
    for (const [field, value] of Object.entries(values))
      check(
        ["imageEdits","layerTransform","textFlow","movePath","worldPath","groupPath"].includes(field) || (field === "keys"
          ? Array.isArray(value) && value.length <= 8192
          : (Object.hasOwn(props, field) && props[field](value)) ||
            (Object.hasOwn(spatial, field) && spatialLayer(layer, scene.slice(1), scene[0], field) && spatial[field](value))),
        `参数 ${field} 无效。`,
      );
  }
  validateScene(scene.map((l) => ({ ...l, ...edits[l.id] })));
}
function sceneFile(job, review, candidate = false) {
  return path.join(directory(job, review), candidate ? "scene.revision.jsonl" : "scene.jsonl");
}
async function source(job, review, candidate = false) {
  const file = sceneFile(job, review, candidate);
  const stat = await ordinaryPath(job.projectRoot, file);
  check(stat.isFile() && stat.size <= LIMIT, "场景代码文件无效或过大。");
  return (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "");
}
async function preparationSource(job, review) {
  const approvedAt = Date.parse(review.approvedAt);
  if (!Number.isFinite(approvedAt)) return null;
  for (const name of ["scene-export.js", "build_scene.py"]) {
    const file = path.join(job.projectRoot, ".codex-runtime", name);
    try {
      const stat = await ordinaryPath(job.projectRoot, file);
      if (!stat.isFile() || stat.size > 128 * 1024 || stat.mtimeMs < approvedAt) continue;
      const code = await fs.readFile(file, "utf8");
      if (code.trim()) return { name, code };
    } catch {
      // The exporter is optional. Its absence must not interrupt scene polling.
    }
  }
  return null;
}
// Some sequence exporters wrap a single cropped bitmap in a full-size SVG for every layer/frame.
// Only unwrap this exact, unstyled form. Everything else uses the normal SVG renderer.
const bitmapFrame = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="(\d+)" height="(\d+)" viewBox="0 0 (\d+) (\d+)"><image x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)" href="data:image\/(png|webp);base64,([A-Za-z\d+/=]+)"\/><\/svg>\s*$/;
async function croppedPreview(bytes, cacheDir, hash) {
  const match = bitmapFrame.exec(bytes.toString('utf8'));
  if (!match) return null;
  const [width, height, viewWidth, viewHeight, x, y, w, h] = match.slice(1, 9).map(Number);
  if (!(width && height && w && h && viewWidth && viewHeight) || width * viewHeight !== height * viewWidth || x < 0 || y < 0 || x + w > viewWidth || y + h > viewHeight) return null;
  const file = path.join(cacheDir, hash + '.' + match[9]);
  try { await fs.access(file); } catch {
    const temp = file + '.' + crypto.randomUUID();
    try { await fs.writeFile(temp, Buffer.from(match[10], 'base64')); await fs.rename(temp, file); }
    finally { await fs.rm(temp, {force:true}).catch(() => {}); }
  }
  return { url: pathToFileURL(file).href, width, height, rect: [x/viewWidth, y/viewHeight, w/viewWidth, h/viewHeight] };
}
async function load(job, review, liveCode, { candidate = false, previewDir } = {}) {
  const dir = directory(job, review);
  const partial = typeof liveCode === "string";
  const code = partial ? liveCode : await source(job, review, candidate);
  const rows = code
    .trimEnd()
    .split(/\r?\n/)
    .filter((s) => s.trim());
  const scene = [];
  for (const [i, line] of rows.entries()) {
    try {
      scene.push(JSON.parse(line));
    } catch (error) {
      if (!partial || i < rows.length - 1) throw error;
    }
  }
  if (partial && !scene.some((l) => l.type === "camera")) scene.push({ type: "camera", id: "previewCamera" });
  validateScene(scene);
  const names = new Set(scene.filter((l) => l.type === "image").flatMap((l) => l.frames || [l.src]));
  const assets = {},
    hashes = [];
  const previews = {};
  if (previewDir) await fs.mkdir(previewDir, {recursive:true}).catch(() => { previewDir = null; });
  async function resolveImage(name) {
    check(
      typeof name === "string" &&
        name.split(/[\\/]/).every((part) => part && part !== ".." && part !== "." && !part.includes(":")) &&
        /\.(png|jpe?g|svg|webp)$/i.test(name) &&
        !path.isAbsolute(name) &&
        !Object.hasOwn(Object.prototype, name),
      "图片必须位于场景目录内。",
    );
    const file = path.resolve(dir, name);
    const stat = await ordinaryPath(dir, file);
    assets[name] = pathToFileURL(file).href;
    if (partial) return;
    if (previewDir && /\.svg$/i.test(name) && stat.size <= 2 * 1024 * 1024) {
      const bytes = await fs.readFile(file);
      const hash = digest(bytes);
      const cropped = await croppedPreview(bytes, previewDir, hash).catch(() => null);
      if (cropped) previews[name] = cropped;
      return [name, hash];
    }
    return [name, await fileDigest(file)];
  }
  const files = [...names];
  for (let index = 0; index < files.length; index += 12) {
    const batch = await Promise.all(files.slice(index, index + 12).map(resolveImage));
    if (!partial) hashes.push(...batch);
  }
  const editorialCanvas = Editorial.isEditorial(job) || scene[0].responsive
    ? (await Editorial.timelineCanvas(job.projectRoot, job.taskMetadata?.unitRoot) ??
      (scene[0].responsive ? {width:scene[0].width,height:scene[0].height} : null)) : null;
  return { scene, assets, previews, code, editorialCanvas, hash: digest(JSON.stringify([code, hashes])) };
}
function instructions(job, review) {
  const categoryGuide = 'group 必须使用用户在画面上能识别的完整组件名称（如「浏览器窗口」「搜索卡片」「参考图」「数据面板」）。【严禁拆碎界面】：每一个视觉小元素或界面模块必须是一个完整的组，绝对禁止把同一个界面、卡片、弹窗按照不同的横杠、分割线、标题栏、底边条或装饰框拆成零散图层或拆成多个不同 group！同一个界面的外壳、横杠分割线、图标、阴影、底板必须共用完全相同的 group（或将纯装饰底框合并在一张组件底图中）；同时，界面上的所有文字必须独立写成可编辑的 text 图层（或 worldText / imageControls 文字区）并归入同一个 group，确保用户点选时作为完整组件整体移动旋转，又能成组统一编辑界面上的全部文字。只有画面上真正需要彼此独立移动的对象才使用不同 group。';
  const spatialGuide = '单轨、地面网格与三维立牌的组合优先保留三维数据。首行可声明 world3d，含 camera [{at,pos:[x,y,z],look:[x,y,z],fov}]、track {z,startX,ticks:[{x}],drawStops:[[秒,终点X]]}、overlays [[入场秒,退场秒]] 和 fade [开始秒,结束秒]。立牌单独用 type:"model3d" 和 model:{at,x,zOffset,width,height,plinth}，组内文字用 text 和 worldText:{model:立牌ID,u,v} 附着在宽1024的牌面坐标上，标签额外以 tag 为从零开始的标签下标。【三维 XYZ 轴、路径与旋转规范】：遇到 3D 场景时，必须按照右手三维坐标系（X 左右、Y 垂直高度、Z 前后纵深）合理设定每个可拖动元素组的空间位置与 worldRotateX/Y/Z 旋转角度，切勿把有前后层次的三维元素全部堆在同一个平面；有三维位移或转身轨迹的元素应在 keys 中使用 worldX、worldY、worldZ 及 worldRotateX/Y/Z 设定清晰合理的可拖动三维路径关键点，方便用户在工作台按 XYZ 三轴直接拖动元素、拖动三维运动路径节点和调整三维旋转。world3d 不适用其他任意三维模型。';
  return `根据已审核工程 ${review.entryPath} 与关键帧，将完整动画写成可逐帧定位的独立场景。保留原工程及关键帧，严禁编码视频。输出 ${path.join(directory(job, review), "scene.jsonl")}，确认真实画幅、时长后立即创建场景文件并保存首行，然后优先逐行追加可用的真实镜头和元素。长耗时的素材转换和画面对照检查分批穿插进行，每批结束立即写盘。如需导出脚本，将 Python 入口保存在当前任务的 .codex-runtime/build_scene.py，浏览器转换脚本放在 .codex-runtime/scene-export.js，方便工作台显示真实准备进度。每行一个 JSON 对象，不要 markdown。首行 {"type":"scene","width":1920,"height":1080,"duration":实际秒数,"plannedLayers":预计要编写的元素总数含镜头,"background":"#151515"}，尺寸时长与原任务一致。其余行按由后向前的绘制顺序，每个可编辑主体、文字、图像分别一行，同一个窗口、卡片或画布的所有子元素（包括阴影及稍后出现的内容）填写一致的 group 中文组名。${categoryGuide}独立阴影层标注 role:"shadow"，整体背景标注 role:"background"，独立指针不归入窗口，必须包含一个 camera。禁止把整个关键帧当作单层背景模拟动画。所有层有唯一 ASCII id、中文 name、type，支持 text、rect、path、image、camera。x,y 为画布像素，原点左上；scale 默认1，rotation 单位度，opacity 0到1，start/end 单位秒，speed 默认1。同一位置同一用途的一段文字优先写为一个 text 层。逐字动画需要拆层时，同一句的所有字共享唯一 textBlock 和 group，按阅读顺序保留每字坐标与入场时间，页眉两端等不同内容分开。小图标的点线合成一个图像或矢量，必须拆层时给它独立 group 并标 atomicUI:true。固定组件保持同一个稳定 ID，移动组件使用连续的位移 keys 描述整段路径，避免将位置烘焙到全屏图片序列或逐帧重建元素。文字 text 支持换行，font/fontSize/weight/lineHeight/align/color；色块 width/height/color；矢量 d 为 SVG path 数据；图像 src 为此目录中的相对路径，支持 png/jpeg/webp/svg，可用 frames 路径数组和 fps 表示逐帧动画。复杂场景可从原工程逐层导出透明元素序列。${spatialGuide}复制所需素材到此目录的素材子目录。镜头 x,y 是相对画布中心的偏移，scale 为焦距倍率。所有层 keys 是按本层局部时间从小到大排列的运动关键点数组，如 [{"t":0,"x":0},{"t":1,"x":80,"ease":"smooth"}]，x/y/rotation 叠加，scale/opacity 相乘。所有颜色为六或八位十六进制。逐帧对照原工程和关键帧，并使用任务中的口播逐字时间复查对应画面与动作的出入场，确保主要词句被说到时已有画面响应。完成返回 completed，缺少资料按协议返回 blocked。`;
}
async function writeEntry(job, review, data, edits, canvas) {
  const editorialCanvas = Editorial.isEditorial(job) || data.scene[0].responsive ? Editorial.dimensions(canvas ?? data.editorialCanvas) : null;
  validateEdits(data.scene, edits);
  const world = data.scene[0].world3d ? await fs.readFile(path.join(__dirname, "unit-scene-world.js"), "utf8") : "";
  const transform = await fs.readFile(path.join(__dirname, "unit-scene-transform.js"), "utf8");
  const js = await fs.readFile(path.join(__dirname, "unit-scene-player.js"), "utf8");
  const literal = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  const urls = Object.fromEntries(
    Object.keys(data.assets).map((name) => [name, name.split(/[\\/]/).map(encodeURIComponent).join("/")]),
  );
  const html = `<!doctype html><meta charset="utf-8"><style>*{margin:0}canvas{display:block}</style><canvas></canvas><script>${transform}\n${world}\n${js}\nwindow.sceneReady=UnitScenePlayer.create(document.querySelector('canvas'),${literal(data.scene)},${literal(urls)},undefined,{editorialCanvas:${literal(editorialCanvas)}}).then(draw=>{window.seekUnit=t=>draw(t,${literal(edits)});return seekUnit(0)});</script>`;
  const dir = directory(job, review);
  await ordinaryPath(job.projectRoot, dir);
  const file = path.join(dir, `render-${crypto.randomUUID()}.html`);
  await fs.writeFile(file, html, { flag: "wx" });
  const files = [
    file,
    path.join(dir, "scene.jsonl"),
    ...Object.keys(data.assets).map((name) => path.resolve(dir, name)),
  ];
  return {
    file,
    hash: digest(html),
    ...(editorialCanvas ? {canvas:editorialCanvas} : {}),
    files: files.map((f) => path.relative(job.projectRoot, f).split(path.sep).join("/")),
  };
}
module.exports = { sceneFile, WAITING, digest, directory, source, preparationSource, load, validateEdits, instructions, writeEntry };
