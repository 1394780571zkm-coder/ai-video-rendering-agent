// Shared by the workbench preview and the approved, frame-seekable render entry.
(() => {
  const legacyBrowserStart = new WeakMap();
  function groupName(layer, scene, seconds = 0) {
    if (layer.role === "background" || layer.type === "camera") return "";
    if (typeof layer.group === "string" && layer.group.trim()) return layer.group.trim();
    if (layer.type === "text") {
      const run = textBlocks(scene).get(layer.id);
      if (run?.length > 1) return run.title;
    }
    if (typeof layer.group === "string") return "";
    // The legacy Discord-to-browser composition predates explicit group metadata.
    if (!legacyBrowserStart.has(scene)) {
      const window = scene.find((l) => l.id === "browser_window");
      const reveal = window?.keys?.find((k) => k.t > 0 && k.opacity > 0)?.t;
      legacyBrowserStart.set(scene, window && scene.some((l) => l.id === "discord_window") ? (reveal ?? Infinity) : null);
    }
    const browserStart = legacyBrowserStart.get(scene);
    if (browserStart === null) return "";
    if (/^(discord_|channel_|message_|attachment_|send_key|composer$|drop_target$|history$)/.test(layer.id))
      return "Discord 窗口";
    if (/^(browser_|image_tab|new_tab$|address_)/.test(layer.id)) return "浏览器窗口";
    if (/^reference_/.test(layer.id)) {
      if ((layer.id === "reference_art" || layer.id === "reference_frame") && seconds >= browserStart)
        return "浏览器窗口";
      return "参考图";
    }
    return "";
  }
  const anchorCache = new WeakMap();
  const spatialCache = new WeakMap();
  const sceneKinds = new WeakMap();
  function isSpatialScene(scene) {
    if (!sceneKinds.has(scene)) sceneKinds.set(scene, Boolean(scene[0].world3d ||
      scene.some(layer => layer.group && layer.frames?.length > 1)));
    return sceneKinds.get(scene);
  }
  function groupAnchor(name, scene) {
    if (!anchorCache.has(scene)) {
      const map = new Map();
      for (const layer of scene.slice(1)) {
        const name = groupName(layer, scene);
        if (name && (!map.has(name) || layer.type === "model3d")) map.set(name, layer);
      }
      anchorCache.set(scene, map);
    }
    return anchorCache.get(scene).get(name);
  }
  function spatialGroup(name, scene) {
    if (!spatialCache.has(scene)) {
      const spatial = new Set();
      for (const layer of scene) {
        const group = groupName(layer, scene);
        if (group && (layer.type === "model3d" || (layer.group && isSpatialScene(scene)))) spatial.add(group);
      }
      spatialCache.set(scene, spatial);
    }
    return spatialCache.get(scene).has(name) ? groupAnchor(name, scene) : null;
  }
  const defaults = {
    x: 0, y: 0, scale: 1, rotation: 0, opacity: 1,
    worldX: 0, worldY: 0, worldZ: 0, worldRotateX: 0, worldRotateY: 0, worldRotateZ: 0, worldScale: 1,
  };
  const channels = Object.keys(defaults);
  const tracks = new WeakMap();
  function keyTracks(keys) {
    if (!tracks.has(keys)) {
      tracks.set(keys, channels.map(prop => keys.filter(key => key[prop] != null)));
    }
    return tracks.get(keys);
  }
  // Add a smooth correction over the original trajectory. This also works for
  // frame-sampled animation, where changing one source key would cause a pop.
  function pathOffset(path, t) {
    if (!path?.length) return { x:0, y:0, z:0 };
    const i = path.findIndex(p => p.t >= t);
    if (i < 0) return path.at(-1);
    if (!i) return path[0];
    const a = path[i-1], b = path[i];
    const u = (t-a.t)/(b.t-a.t), k = u*u*(3-2*u);
    return { x:a.x+(b.x-a.x)*k, y:a.y+(b.y-a.y)*k, z:a.z+(b.z-a.z)*k };
  }
  function bendPath(path, start, end, time, delta) {
    const t = Math.max(start, Math.min(time,end));
    const next = path?.length ? path.slice() : [{t:start,x:0,y:0,z:0},{t:end,x:0,y:0,z:0}];
    const old = pathOffset(path,t);
    const key = {t, x:old.x+delta.x, y:old.y+delta.y, z:old.z+(delta.z||0)};
    const i = next.findIndex(p => Math.abs(p.t-t) < .00001);
    if (i !== -1) next[i] = {...key,t:next[i].t};
    else next.push(key);
    return next.sort((a,b) => a.t-b.t);
  }
  function motionRange(layer, world = false) {
    const prev = world ? {worldX:0,worldY:0,worldZ:0} : {x:0,y:0};
    const times = {};
    let start = Infinity, end = 0;
    for (const key of layer.keys || []) {
      for (const axis in prev) {
        if (key[axis] == null) continue;
        if (key.t > 0 && key[axis] !== prev[axis]) {
          start = Math.min(start,times[axis] ?? 0);
          end = key.t;
        }
        prev[axis] = key[axis];
        times[axis] = key.t;
      }
    }
    return end > start ? [start,end] : null;
  }
  function pose(layer, seconds) {
    const time = Math.max(0, seconds - (layer.start || 0)) * (layer.speed ?? 1);
    const value = { ...defaults };
    let hasWorldKey = false;
    layer.keys?.length && keyTracks(layer.keys).forEach((keys, index) => {
      if (!keys.length) return;
      const prop = channels[index];
      if (prop.startsWith("world")) hasWorldKey = true;
      let lo = 0, hi = keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (keys[mid].t <= time) lo = mid + 1;
        else hi = mid;
      }
      const left = keys[lo - 1] || { t: 0, [prop]: defaults[prop] };
      const next = keys[lo];
      let k = next ? (time - left.t) / (next.t - left.t) : 0;
      if (next?.ease === "smooth") k = k * k * (3 - 2 * k);
      if (next?.ease === "hold") k = 0;
      value[prop] = next ? left[prop] + (next[prop] - left[prop]) * k : left[prop];
    });
    if (layer.movePath) {
      const d = pathOffset(layer.movePath, time);
      value.x += d.x;
      value.y += d.y;
    }
    if (layer.worldPath) {
      const d = pathOffset(layer.worldPath, time);
      value.worldX += d.x;
      value.worldY += d.y;
      value.worldZ += d.z;
      hasWorldKey = true;
    }
    return {
      x: (layer.x || 0) + value.x,
      y: (layer.y || 0) + value.y,
      rotation: (layer.rotation || 0) + value.rotation,
      scale: (layer.scale ?? 1) * value.scale,
      opacity: Math.max(0, Math.min(1, (layer.opacity ?? 1) * value.opacity)),
      worldX: (layer.worldX || 0) + value.worldX,
      worldY: (layer.worldY || 0) + value.worldY,
      worldZ: (layer.worldZ || 0) + value.worldZ,
      worldRotateX: (layer.worldRotateX || 0) + value.worldRotateX,
      worldRotateY: (layer.worldRotateY || 0) + value.worldRotateY,
      worldRotateZ: (layer.worldRotateZ || 0) + value.worldRotateZ,
      worldScale: (layer.worldScale ?? 1) * value.worldScale,
      hasWorldKey,
      time,
    };
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const letters = text => Array.from(segmenter.segment(text), part => part.segment);
  const blockCache = new WeakMap();
  // Legacy exports have one layer per timed character. Keep the source layer
  // (animation and style) independent of the slot (layout after reflow).
  function textBlocks(scene) {
    if (blockCache.has(scene)) return blockCache.get(scene);
    const candidates = new Map(), blocks = new Map();
    for (const l of scene.slice(1)) {
      if (l.type !== "text" || l.role === "shadow") continue;
      blocks.set(l.id, [l]);
      if (l.worldText || letters(l.text).length !== 1) continue;
      const role = (l.name === l.text ? "" : l.name || "").replace(/[「“【].*?[」”】]|\d+$/gu, "").trim();
      const key = JSON.stringify([l.group, l.region, l.onlyLayout, l.textBlock || role, l.font, l.fontSize, l.align]);
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(l);
    }
    for (const list of candidates.values()) {
      let run;
      for (const l of list.sort((a,b) => (a.y||0)-(b.y||0) || (a.x||0)-(b.x||0))) {
        const prev = run?.at(-1), size = l.fontSize || 56;
        const dx = (l.x||0)-(prev?.x||0), dy = (l.y||0)-(prev?.y||0);
        const adjacent = dy < size*.25 && dx > 0 && dx <= size*1.85;
        const nextRow = dy >= size*.65 && dy <= (l.lineHeight || size*1.25)*1.35 &&
          Math.abs((l.x||0)-(run?.[0].x||0)) < size*1.5;
        if (!prev || (!l.textBlock && !(adjacent || nextRow))) run = [];
        run.push(l);
        blocks.set(l.id, run);
      }
    }
    const names = new Set(scene.map(l => l.group));
    for (const run of new Set(blocks.values())) {
      if (run.length < 2 || run[0].group) continue;
      const title = run.map(l => l.text).join("").slice(0,24);
      let label = title, i = 1;
      while (names.has(label)) label = title + " · " + (++i);
      names.add(label);
      run.title = label;
    }
    blockCache.set(scene, blocks);
    return blocks;
  }
  function textFlow(block, edits) {
    const first = block[0];
    const saved = edits[first.id]?.textFlow ?? first.textFlow;
    if (saved) return saved;
    return block.flatMap((l, source) => letters(edits[l.id]?.text ?? l.text).map(char => ({ char, source })));
  }
  function replaceText(flow, text) {
    const next = letters(text);
    let prefix = 0, suffix = 0;
    while (prefix < next.length && next[prefix] === flow[prefix]?.char) prefix++;
    while (suffix < Math.min(next.length,flow.length)-prefix &&
      next.at(-1-suffix) === flow.at(-1-suffix).char) suffix++;
    const count = flow.length - prefix - suffix;
    return next.map((char,i) => {
      if (i < prefix) return flow[i];
      if (i >= next.length-suffix) return flow[flow.length-next.length+i];
      const old = i-prefix < count ? flow[i] : null;
      const neighbor = old || flow[prefix+count-1] || flow[prefix];
      return old ? { ...old, char } : { char, source: neighbor?.source ?? 0, color: neighbor?.color };
    });
  }
  function flowSlots(block, flow) {
    const first = block[0], size = first.fontSize || 56;
    const cols = block.findIndex(l => (l.y||0)-(first.y||0) > size*.5);
    const originalWidth = cols > 0 ? cols : block.length;
    const rows = Math.ceil(block.length/originalWidth);
    // Fit modest additions across the existing rows before adding a nearly empty line.
    const width = flow.length > rows*originalWidth && !flow.some(g => g.char === "\n")
      ? Math.ceil(Math.sqrt(flow.length*originalWidth/rows)) : originalWidth;
    const advance = originalWidth > 1
      ? ((block[originalWidth-1].x||0)-(first.x||0))/(originalWidth-1) : size;
    const line = cols > 0 ? block[cols].y-(first.y||0) : first.lineHeight || size*1.25;
    let row = 0, col = 0;
    const slots = [];
    flow.forEach((style,index) => {
      if (style.char === "\n") { row++; col = 0; return; }
      if (col === width) { row++; col = 0; }
      const slot = col < originalWidth && (block[row*originalWidth+col] || block[col]);
      const x = slot ? slot.x||0 : (first.x||0)+advance*col;
      slots.push({ style, index, x, y: (first.y||0)+row*line });
      col++;
    });
    const fit = Math.min(1, originalWidth/width, rows/(row+1));
    return slots.map(({style,index,x,y}) => {
      const source = block[style.source] || first;
      return { original: source, style, index, fit,
        dx: (first.x||0) + (x-(first.x||0))*fit - (source.x||0),
        dy: (first.y||0) + (y-(first.y||0))*fit - (source.y||0) };
    });
  }
  function* drawOrder(ordered, blocks, edits) {
    const reflow = new Map();
    for (const original of ordered) {
      const block = blocks.get(original.id);
      if (block?.length > 1 && !reflow.has(block)) {
        reflow.set(block, Boolean(edits[block[0].id]?.textFlow || block[0].textFlow ||
          block.some(l => edits[l.id]?.text != null)));
      }
      if (reflow.get(block)) {
        if (original === block[0]) yield* flowSlots(block, textFlow(block, edits));
      } else yield { original };
    }
  }

  function drawText(ctx, layer, items, { inspect, block, original, slot = {}, placement, layoutMatrix, layerPlaneMatrix, projection }) {
    const size = layer.fontSize || 56;
    ctx.font = `${layer.weight || 400} ${size}px ${layer.font || "sans-serif"}`;
    ctx.textBaseline = "top";
    ctx.textAlign = layer.align || "left";
    const styled = slot.style || (block?.length === 1 && layer.textFlow);
    const step = layer.lineHeight || (layer.worldText ? size : size * 1.25);
    const align = layer.align === "center" ? .5 : layer.align === "right" ? 1 : 0;
    const wrap = !slot.style && placement?.wrap && !(styled ? styled.some(g=>g.char === "\n") : layer.text.includes("\n"))
      ? placement.wrap : 0;
    if (!styled) {
      const chars = wrap && letters(layer.text);
      const lines = wrap ? [chars.slice(0,wrap).join(""), chars.slice(wrap).join("")] : layer.text.split("\n");
      lines.forEach((line, i) => ctx.fillText(line, 0, i * step));
    }
    if (inspect || styled) {
      const flow = slot.style ? [slot.style] : styled || letters(layer.text).map(char => ({char}));
      const lines = [[]];
      flow.forEach((style,i) => {
        if (style.char === "\n") lines.push([]);
        else {
          if (wrap && wrap === i) lines.push([]);
          lines.at(-1).push({style,i});
        }
      });
      const parent = inspect && (projection || ctx.getTransform());
      ctx.textAlign = "left";
      lines.forEach((line, row) => {
        let x = -align * ctx.measureText(line.map(g => g.style.char).join("")).width;
        for (const {style,i} of line) {
          const m = ctx.measureText(style.char);
          const color = style.color ?? layer.color ?? (layer.worldText ? "#111111" : "#ffffff");
          ctx.save();
          ctx.translate(x + (style.x||0), row*step + (style.y||0));
          ctx.scale(style.scale ?? 1, style.scale ?? 1);
          ctx.fillStyle = color;
          if (styled) ctx.fillText(style.char, 0, 0);
          if (inspect && style.char.trim() && !(color.length === 9 && color.endsWith("00"))) {
            const glyph = block && { id: block[0].id, index: slot.index ?? (block.length > 1 ? block.indexOf(original) : i),
              char: style.char, color, parent };
            items.push({ layer, glyph, layoutMatrix, layerPlaneMatrix, matrix: projection ? parent.translate(x + (style.x||0), row*step + (style.y||0)).scale(style.scale ?? 1) : ctx.getTransform(),
              bounds: [-m.actualBoundingBoxLeft, -m.actualBoundingBoxAscent,
                m.actualBoundingBoxLeft + m.actualBoundingBoxRight, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent],
              opacity: ctx.globalAlpha });
          }
          ctx.restore();
          x += m.width;
        }
      });
    }
  }

  const owners = new WeakMap();
  function imageAt(layer, seconds) {
    const time = Math.max(0, seconds - (layer.start || 0)) * (layer.speed || 1);
    return layer.frames?.[Math.min(layer.frames.length - 1, Math.floor(time * (layer.fps || 30)))] || layer.src;
  }
  const adjustedImages = new WeakMap();
  const rgb = (color) => [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16));
  function adjustedImage(image, layer) {
    if (!layer.imageEdits || !Object.keys(layer.imageEdits).length) return image;
    const signature = JSON.stringify(layer.imageEdits);
    const cached = adjustedImages.get(image);
    if (cached?.signature === signature && cached.id === layer.id) return cached.canvas;
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const source = new Uint8ClampedArray(pixels.data);
    const active = layer.imageControls.filter(({ id }) => Object.hasOwn(layer.imageEdits, id));
    for (const control of active) {
      const { color } = layer.imageEdits[control.id];
      if (control.text !== undefined || !color || color === control.color) continue;
      const from = rgb(control.color);
      const shift = rgb(color).map((channel, i) => channel - from[i]);
      const [left, top, width, height] = control.region || [0, 0, canvas.width, canvas.height];
      const tolerance = control.tolerance || 12;
      const right = Math.min(left + width, canvas.width);
      const bottom = Math.min(top + height, canvas.height);
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = 4 * (y * canvas.width + x);
          if (!source[i + 3]) continue;
          const distance = Math.max(Math.abs(source[i] - from[0]), Math.abs(source[i + 1] - from[1]), Math.abs(source[i + 2] - from[2]));
          if (distance >= tolerance) continue;
          const strength = Math.min(1, 2 * (1 - distance / tolerance));
          for (let c = 0; c < 3; c++) pixels.data[i + c] += shift[c] * strength;
        }
      }
    }
    const labels = [];
    for (const control of active) {
      if (control.text === undefined) continue;
      const { text = control.text, color = control.color } = layer.imageEdits[control.id];
      if (text === control.text && color === control.color) continue;
      const [x, y, width, height] = control.region;
      if (x + width > canvas.width || y + height > canvas.height) continue;
      // The left edge is outside the original glyphs and retains the per-row background shade.
      for (let row = y; row < y + height; row++) {
        const left = 4 * (row * canvas.width + x);
        const background = pixels.data.subarray(left, left + 4);
        for (let column = 1; column < width; column++) pixels.data.set(background, left + column * 4);
      }
      labels.push({ control, text, color });
    }
    ctx.putImageData(pixels, 0, 0);
    for (const { control, text, color } of labels) {
      const [x, y, width, height] = control.region;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
      ctx.fillStyle = color;
      ctx.font = `${control.weight || 400} ${control.fontSize}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      ctx.textBaseline = "middle";
      ctx.textAlign = control.align || "left";
      ctx.fillText(text, ctx.textAlign === "center" ? x + width / 2 : x + 1, y + height / 2, width - 2);
      ctx.restore();
    }
    adjustedImages.set(image, { id: layer.id, signature, canvas });
    return canvas;
  }
  // Anchor the square grid to the output pixels. Its clip still follows the
  // background wipe, but a slow camera push cannot make the fine lines shimmer.
  function drawGrid(ctx, layer, width) {
    if (width <= 0) return;
    ctx.save();
    const w=ctx.canvas.width, h=ctx.canvas.height;
    const unit=Math.min(w,h)/720;
    const step=Math.max(6,Math.round(layer.gridSpacing*unit));
    const line=Math.max(1,(layer.gridWidth ?? 1)*unit);
    const alpha=ctx.globalAlpha*Math.min(1,(layer.gridWidth ?? 1)*unit);
    ctx.beginPath();
    ctx.rect(0,0,width,layer.height);
    ctx.clip();
    ctx.resetTransform();
    ctx.strokeStyle=ctx.fillStyle;
    ctx.lineWidth=line;
    const cx=Math.floor(w/2)+.5, cy=Math.floor(h/2)+.5;
    const cols=Math.ceil(w/(2*step)), rows=Math.ceil(h/(2*step));
    for (const major of [false,true]) {
      ctx.globalAlpha=alpha*(major ? .8 : .48);
      ctx.beginPath();
      for(let i=-cols;i<=cols;i++) if ((i%4===0)===major) {
        const x=cx+i*step;
        ctx.moveTo(x,0); ctx.lineTo(x,h);
      }
      for(let j=-rows;j<=rows;j++) if ((j%4===0)===major) {
        const y=cy+j*step;
        ctx.moveTo(0,y); ctx.lineTo(w,y);
      }
      ctx.stroke();
    }
    const arm=Math.min(5*unit,step/5);
    ctx.globalAlpha=alpha;
    ctx.lineWidth=line*1.5;
    ctx.beginPath();
    for(let x=cx%(4*step);x<w;x+=4*step) for(let y=cy%(4*step);y<h;y+=4*step) {
      ctx.moveTo(x-arm,y); ctx.lineTo(x+arm,y);
      ctx.moveTo(x,y-arm); ctx.lineTo(x,y+arm);
    }
    ctx.stroke();
    ctx.restore();
  }

  // A skill keeps its layer coordinates in a stable design space. Each region
  // is fitted as one unit, including masks, keyframes, shadows and hit targets.
  function fitScene(scene, canvas) {
    if (!canvas) return scene;
    const [meta,...layers]=scene;
    const {width,height}=canvas;
    if (![width,height].every(v=>Number.isInteger(v)&&v>=128&&v<=4096&&v%2===0))
      throw Error("画幅宽高需为 128 到 4096 的偶数");
    const responsive=meta.responsive || {width:meta.width,height:meta.height,regions:{}};
    return [{...meta,width,height,responsive},...layers];
  }
  function regionLayout(scene,width,height) {
    const {width:W,height:H,regions={}}=scene[0].responsive;
    const aspect=width/height, mode=aspect<.86?"tall":aspect>1.22?"wide":"square";
    const map=new Map();
    for(const layer of scene.slice(1)){
      if(layer.type==="camera") continue;
      const fill=layer.type==="rect" && (layer.role==="background" ||
        (layer.width>=W && layer.height>=H && !layer.x && !layer.y));
      if(fill) {
        map.set(layer,{x:0,y:0,s:width/W,sy:height/H});
        continue;
      }
      if(layer.onlyLayout && layer.onlyLayout!==mode) { map.set(layer,{hidden:true});continue; }
      const region=Object.hasOwn(regions,layer.region)?regions[layer.region]:null;
      const useRegion=region && region[mode] && Math.abs(aspect-W/H)>.001;
      const [x,y,w,h]=useRegion?(mode==="tall" && region.tallBox || region.box):[0,0,W,H];
      const [left,top,rw,rh]=useRegion?region[mode]:[0,0,100,100];
      if (useRegion && mode==="tall" && region.vertical) {
        const s=Math.min(width*rw/h,height*rh/w)/100;
        map.set(layer,{s,rotate:true,x:width*(left+rw/2)/100+(y+h/2)*s,y:height*(top+rh/2)/100-(x+w/2)*s});
        continue;
      }
      const s=Math.min(width*rw/w,height*rh/h)/100;
      map.set(layer,{x:width*(left+rw/2)/100-(x+w/2)*s,y:height*(top+rh/2)/100-(y+h/2)*s,s,
        wrap:useRegion && mode==="tall" && layer.breakAt});
    }
    return map;
  }

  // Map source groups into independent pockets. The saved scene, keyframes
  // and user edits remain in their original editable coordinate space.
  function editorialLayout(scene, width, height) {
    const [source,...layers]=scene, W=source.width, H=source.height;
    const map=new Map();
    if (width*H===height*W) {
      for (const layer of layers) map.set(layer,{x:0,y:0,s:width/W});
      return map;
    }
    const speaker=[], content=[];
    const unit=Math.min(width,height)/Math.min(W,H);
    for (const l of layers) {
      if(l.type==="camera") continue;
      const label=[l.group,l.name,l.id].join(" ");
      const full=(l.width>=W*.98 && l.height>=H*.98);
      if (l.role==="background" || (full && l.type==="rect")) {
        const s=Math.max(width/W,height/H);
        map.set(l,{s,x:(width-W*s)/2,y:(height-H*s)/2});
      } else if (l.layoutRole==="header" || /页眉|顶栏|header|chrome/i.test(label)) {
        const s=Math.min(unit,width/W);
        map.set(l,{s,x:(l.x||0)>W/2?width-W*s:0,y:0,split:full && l.type==="image"});
      } else if (l.layoutRole==="speaker" || /真人|肖像|人物窗|口播人|speaker|portrait|presenter/i.test(label)) {
        speaker.push(l);
      } else content.push(l);
    }
    function fit(group, x,y,w,h) {
      if(!group.length) return;
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      for(const l of group) {
        const lines=l.text?.split("\n") || [""], size=l.fontSize || 56;
        const lw=l.width || (l.type==="text"?Math.max(1,...lines.map(t=>Array.from(t).length))*size:W);
        const lh=l.height || (l.type==="text"?lines.length*(l.lineHeight || size*1.25):H);
        const lx=(l.x||0)-(l.align==="center"?lw/2:l.align==="right"?lw:0), ly=l.y||0;
        left=Math.min(left,lx); top=Math.min(top,ly);
        right=Math.max(right,lx+lw); bottom=Math.max(bottom,ly+lh);
      }
      const s=Math.min(w/(right-left),h/(bottom-top),unit*1.8);
      const transform={s,x:x+(w-(right-left)*s)/2-left*s,y:y+(h-(bottom-top)*s)/2-top*s};
      for (const layer of group) map.set(layer,transform);
    }
    if (!content.length || !speaker.length) {
      fit(speaker.length?speaker:content,width*.045,height*.10,width*.91,height*.85);
    } else if(width>height*1.1) {
      fit(speaker,width*.035,height*.095,width*.44,height*.88);
      fit(content,width*.49,height*.12,width*.46,height*.80);
    } else {
      fit(speaker,width*.04,height*.065,width*.92,height*.62);
      fit(content,width*.065,height*.70,width*.87,height*.255);
    }
    return map;
  }
  async function create(canvas, scene, assets, inspectFrame, { preview = false, previews = {}, editorialCanvas } = {}) {
    const blocks = textBlocks(scene);
    const images = new Map();
    const pending = new Map();
    const rasters = new Map();
    const rasterizing = new Map();
    const owner = {};
    owners.set(canvas, owner);
    let sequence = 0;
    let decodedBytes = 0;
    let foreground;
    let foregroundNeeded = new Set();
    let currentNeeded = new Set();
    let playbackRequest;
    let prefetching = false;
    let lastPrefetchTime = -Infinity;
    const cropKey = (name) => '\0' + name;
    const cropInfo = (key) => key.startsWith('\0') && previews[key.slice(1)];
    const badCrops = new Set();
    function frameKey(layer, seconds, performance) {
      const name = imageAt(layer, seconds);
      return performance && previews[name] && !layer.imageEdits ? cropKey(name) : name;
    }
    function loadImage(name) {
      if (images.has(name)) return Promise.resolve();
      if (!pending.has(name)) {
        const image = new Image();
        image.decoding = "async";
        const crop = cropInfo(name);
        image.src = crop ? crop.url : assets[name];
        pending.set(
          name,
          image
            .decode()
            .catch(async error => {
              if (!crop) throw error;
              image.src = assets[name.slice(1)];
              await image.decode();
              badCrops.add(name);
            })
            .then(() => {
              images.set(name, image);
              decodedBytes += image.naturalWidth * image.naturalHeight * 4;
            })
            .finally(() => pending.delete(name)),
        );
      }
      return pending.get(name);
    }
    function loadRaster(name, performance) {
      if (!performance || cropInfo(name) || !/\.svg$/i.test(name) || rasters.has(name)) return loadImage(name);
      if (!rasterizing.has(name)) {
        rasterizing.set(name, loadImage(name).then(async () => {
          const image = images.get(name);
          if (!image) return;
          const ratio = Math.min(1, 640 / image.naturalWidth, 360 / image.naturalHeight);
          try {
            const bitmap = await createImageBitmap(image, {
              resizeWidth: Math.max(1, Math.round(image.naturalWidth * ratio)),
              resizeHeight: Math.max(1, Math.round(image.naturalHeight * ratio)),
              resizeQuality: "low",
            });
            if (!images.has(name)) bitmap.close();
            else {
              rasters.set(name, bitmap);
              decodedBytes += bitmap.width * bitmap.height * 4;
            }
          } catch {
            rasters.set(name, null);
          }
        }).finally(() => rasterizing.delete(name)));
      }
      return rasterizing.get(name);
    }
    const [sourceMeta, ...layers] = scene;
    let meta=sourceMeta, layout=sourceMeta.responsive && !sourceMeta.world3d
      ? regionLayout(scene,meta.width,meta.height) : null;
    canvas.width = meta.width;
    canvas.height = meta.height;
    const ctx = canvas.getContext("2d");
    const camera = layers.find((layer) => layer.type === "camera");
    const world = meta.world3d && UnitSceneWorld.create(meta, layers);
    const flatLayers = layers.filter(layer => layer.type !== "model3d" && !layer.worldText);
    const backdrop = world && flatLayers.find(layer => layer.role === "background");
    const paths = new Map();
    function applyPlane(plane) {
      ctx.translate(plane.x, plane.y);
      ctx.transform(...plane.matrix, 0, 0);
      ctx.translate(-plane.pivotX, -plane.pivotY);
    }
    function draw(seconds, edits, inspect, performance) {
      const target=typeof editorialCanvas==="function"?editorialCanvas():editorialCanvas;
      if (target && !world && (target.width!==meta.width || target.height!==meta.height)) {
        meta={...sourceMeta,width:target.width,height:target.height};
        layout=meta.responsive ? regionLayout(scene,meta.width,meta.height)
          : meta.width===sourceMeta.width && meta.height===sourceMeta.height
          ? null : editorialLayout(scene,meta.width,meta.height);
      }
      const renderScale = performance ? Math.min(1, 640 / meta.width, 360 / meta.height) : 1;
      const width = Math.round(meta.width * renderScale), height = Math.round(meta.height * renderScale);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = meta.background || "#121318";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.scale(width / meta.width, height / meta.height);
      if (camera) {
        const p = pose({ ...camera, ...edits[camera.id] }, seconds);
        ctx.translate(meta.width / 2, meta.height / 2);
        ctx.scale(p.scale, p.scale);
        ctx.rotate((-p.rotation * Math.PI) / 180);
        ctx.translate(-meta.width / 2 - p.x, -meta.height / 2 - p.y);
      }
      const cameraMatrix = inspect && ctx.getTransform();
      const items = [];
      const depths = new Map();
      let spatialDepth = false;
      for (const layer of flatLayers) {
        const anchor = spatialGroup(groupName(layer, scene, seconds), scene);
        const groupZ = anchor && anchor.type !== "model3d" ? (edits[anchor.id]?.worldZ ?? anchor.worldZ ?? 0) : 0;
        const z = groupZ + ((edits[layer.id]?.layerTransform ?? layer.layerTransform)?.worldZ ?? 0);
        spatialDepth ||= Boolean(z);
        depths.set(layer, (edits[layer.id]?.z ?? layer.z ?? 0) + z / 40);
      }
      const ordered = [...depths.values()].some(Boolean)
        ? [...flatLayers].sort((a, b) =>
          (spatialDepth ? Number(b.role === "background") - Number(a.role === "background") : 0) || depths.get(a) - depths.get(b))
        : flatLayers;
      const planes = new Map();
      if (world && !backdrop) items.push(...world(ctx, seconds, edits, inspect));
      for (const slot of drawOrder(ordered, blocks, edits)) {
        const { original } = slot;
        const layer = { ...original, ...edits[original.id] };
        if (slot.style) {
          layer.text = slot.style.char;
          layer.x = (layer.x||0)+slot.dx;
          layer.y = (layer.y||0)+slot.dy;
          layer.scale = (layer.scale ?? 1)*slot.fit;
        }
        if (layer.type === "camera" || seconds < (layer.start || 0) || seconds >= (layer.end ?? Infinity)) {
          if (original === backdrop) items.push(...world(ctx, seconds, edits, inspect));
          continue;
        }
        const name = groupName(original, scene, seconds);
        let plane;
        if (name) {
          const anchor = groupAnchor(name, scene);
          const transform = { ...anchor, ...edits[anchor.id] };
          const offset = pathOffset(transform.groupPath, seconds);
          layer.groupX = (transform.groupX || 0) + offset.x;
          layer.groupY = (transform.groupY || 0) + offset.y;
          layer.groupScale = transform.groupScale;
          layer.groupWidth = transform.groupWidth;
          if (!planes.has(name)) {
            const rawValues = { ...anchor, ...edits[anchor.id] };
            const anchorPose = pose(rawValues, seconds);
            const values = anchorPose.hasWorldKey ? {
              ...rawValues,
              worldX: anchorPose.worldX,
              worldY: anchorPose.worldY,
              worldZ: anchorPose.worldZ,
              worldRotateX: anchorPose.worldRotateX,
              worldRotateY: anchorPose.worldRotateY,
              worldRotateZ: anchorPose.worldRotateZ,
              worldScale: anchorPose.worldScale,
            } : rawValues;
            const hasSpatialEdit = anchorPose.hasWorldKey || Object.keys(values).some(key => key.startsWith("world"));
            planes.set(name, anchor.type !== "model3d" && hasSpatialEdit && spatialGroup(name, scene)
              ? UnitSceneTransform.plane(values, meta.width, meta.height) : null);
          }
          plane = planes.get(name);
        }
        const p = pose(layer, seconds);
        if (!p.opacity) {
          if (original === backdrop) items.push(...world(ctx, seconds, edits, inspect));
          continue;
        }
        const placement=layout?.get(original);
        if (placement?.hidden) continue;
        ctx.save();
        if (placement) {
          ctx.translate(placement.x,placement.y);
          if(placement.rotate) ctx.rotate(Math.PI/2);
          ctx.scale(placement.s,placement.sy ?? placement.s);
        }
        const layoutMatrix=placement && inspect ? ctx.getTransform() : undefined;
        if (plane) applyPlane(plane);
        ctx.translate(layer.groupX || 0, layer.groupY || 0);
        ctx.scale((layer.groupScale ?? 1) * (layer.groupWidth ?? 1), layer.groupScale ?? 1);
        const layerPlaneMatrix = inspect && ctx.getTransform();
        if (layer.layerTransform) applyPlane(UnitSceneTransform.plane(layer.layerTransform, meta.width, meta.height));
        if (layer.feather || layer.hue)
          ctx.filter = `blur(${layer.feather || 0}px) hue-rotate(${layer.hue || 0}deg)`;
        ctx.translate(p.x, p.y);
        ctx.scale(p.scale, p.scale);
        ctx.rotate((p.rotation * Math.PI) / 180);
        ctx.globalAlpha = p.opacity;
        ctx.fillStyle = layer.color || "#ffffff";
        let bounds, image;
        if (layer.type === "text") {
          drawText(ctx, layer, items, { inspect, block:blocks.get(layer.id), original, slot, placement, layoutMatrix, layerPlaneMatrix });
        } else if (layer.type === "image") {
          const name = frameKey(layer, seconds, performance);
          const img = images.get(name);
          image = img;
          const crop = !badCrops.has(name) && cropInfo(name);
          bounds = [0, 0, layer.width ?? (crop ? crop.width : img.naturalWidth), layer.height ?? (crop ? crop.height : img.naturalHeight)];
          const source = performance && !layer.imageEdits && rasters.get(name);
          if (crop) {
            const [x, y, w, h] = crop.rect;
            const fit = Math.min(w * crop.width / img.naturalWidth, h * crop.height / img.naturalHeight);
            const rw = img.naturalWidth * fit / crop.width, rh = img.naturalHeight * fit / crop.height;
            ctx.drawImage(img, (x + (w-rw)/2)*bounds[2], (y + (h-rh)/2)*bounds[3], rw*bounds[2], rh*bounds[3]);
          } else if (placement?.split) {
            // Legacy transparent header sheets contain two corner badges.
            const bitmap=source || adjustedImage(img,layer);
            const half=bitmap.width/2, dest=bounds[2]/2;
            for(let i=0;i<2;i++) ctx.drawImage(bitmap,i*half,0,half,bitmap.height,
              i*(meta.width/placement.s-dest),0,dest,bounds[3]);
          } else ctx.drawImage(source || adjustedImage(img, layer), 0, 0, bounds[2], bounds[3]);
        } else if (layer.type === "path") {
          if (!paths.has(layer.d)) paths.set(layer.d, new Path2D(layer.d));
          const path=paths.get(layer.d);
          if (meta.responsive && layer.shadow?.color) {
            const size=Math.hypot(ctx.getTransform().a,ctx.getTransform().b);
            ctx.shadowColor=layer.shadow.color;
            ctx.shadowBlur=layer.shadow.blur*size;
            ctx.shadowOffsetY=layer.shadow.y*size;
          }
          ctx.fill(path);
          if (layer.edgeColor && layer.edgeWidth) {
            ctx.shadowColor="transparent";
            ctx.strokeStyle=layer.edgeColor;
            ctx.lineWidth=layer.edgeWidth;
            ctx.stroke(path);
          }
        } else {
          const [from, to] = layer.fillWindow || [0, 0];
          const reveal = layer.fillWindow ? 1 - (1 - Math.max(0, Math.min(1, (p.time - from) / (to - from)))) ** 3 : 1;
          const width = layer.width * reveal;
          if (layer.role==="background" && layer.gridSpacing) drawGrid(ctx,layer,width);
          else ctx.fillRect(0, 0, width, layer.height);
          if (width > 0) bounds = [0, 0, width, layer.height];
        }
        const transparentFill = layer.color?.length === 9 && layer.color.endsWith("00");
        if (layer.type !== "text" && inspect && p.opacity > 0 && p.scale && (image || !transparentFill))
          items.push({ layer, bounds, matrix: ctx.getTransform(), layoutMatrix, layerPlaneMatrix, image, opacity: ctx.globalAlpha });
        ctx.restore();
        if (original === backdrop) items.push(...world(ctx, seconds, edits, inspect));
      }
      ctx.restore();
      inspectFrame?.(inspect ? items : null, cameraMatrix, camera);
    }
    const imageLayers = flatLayers.filter(layer => layer.type === "image");
    function requiredImages(seconds, edits, performance) {
      const needed = new Set();
      for (const layer of imageLayers) {
        const value = edits[layer.id] ? { ...layer, ...edits[layer.id] } : layer;
        if (seconds >= (value.start || 0) && seconds < (value.end ?? Infinity) && pose(value, seconds).opacity)
          needed.add(frameKey(value, seconds, performance));
      }
      return needed;
    }
    function trim(keep) {
      for (const name of images.keys()) {
        if (preview ? decodedBytes <= 160 * 1024 * 1024 && images.size <= 96 : images.size <= Math.max(12, keep.size)) break;
        if (keep.has(name)) continue;
        if (currentNeeded.has(name) || foregroundNeeded.has(name) || rasterizing.has(name)) continue;
        const image = images.get(name);
        decodedBytes -= image.naturalWidth * image.naturalHeight * 4;
        images.delete(name);
        const bitmap = rasters.get(name);
        if (bitmap) {
          decodedBytes -= bitmap.width * bitmap.height * 4;
          bitmap.close();
        }
        rasters.delete(name);
      }
    }
    function prefetch(seconds, edits, keep, performance) {
      const stepSize = 1 / (performance ? 24 : 30);
      if (prefetching || Math.abs(seconds - lastPrefetchTime) < stepSize - .001) return;
      const next = new Set();
      for (let step = 1; step <= 4 && next.size < 12; step++) {
        for (const name of requiredImages(seconds + step * stepSize, edits, performance)) {
          if (!images.has(name) && !pending.has(name)) next.add(name);
          if (next.size >= 12) break;
        }
      }
      if (!next.size) return;
      lastPrefetchTime = seconds;
      prefetching = true;
      void Promise.allSettled([...next].map(name => loadRaster(name, performance))).then(() => {
        prefetching = false;
        trim(new Set([...keep, ...currentNeeded, ...foregroundNeeded]));
      });
    }
    function render({ seconds, edits, inspect, needed, performance }) {
      draw(seconds, edits, inspect, performance);
      for (const name of needed) {
        const image = images.get(name);
        images.delete(name);
        images.set(name, image);
      }
      trim(needed);
    }
    function playNext() {
      if (foreground || !playbackRequest) return foreground;
      const request = playbackRequest;
      playbackRequest = null;
      const missing = [...request.needed].filter(name => !images.has(name) ||
        (request.performance && !cropInfo(name) && /\.svg$/i.test(name) && !rasters.has(name)));
      const paint = () => {
        if (request.ticket !== sequence || owners.get(canvas) !== owner) return;
        render(request);
        prefetch(request.seconds, request.edits, request.needed, request.performance);
      };
      if (!missing.length) {
        paint();
        return;
      }
      const task = Promise.all(missing.map(name => loadRaster(name, request.performance))).then(paint).finally(() => {
        foreground = null;
        foregroundNeeded = new Set();
        if (playbackRequest) void playNext()?.catch(() => {});
      });
      foreground = task;
      foregroundNeeded = request.needed;
      return task;
    }
    return function seek(seconds, edits = {}, inspect = Boolean(inspectFrame), playing = false, performance = false) {
      performance = Boolean(preview && playing && performance);
      const needed = requiredImages(seconds, edits, performance);
      currentNeeded = needed;
      if (preview && playing) {
        playbackRequest = { seconds, edits, inspect: false, needed, ticket: sequence, performance };
        return playNext();
      }
      const ticket = ++sequence;
      playbackRequest = null;
      const paint = () => {
        if (ticket === sequence && owners.get(canvas) === owner) render({ seconds, edits, inspect, needed });
      };
      const missing = [...needed].filter(name => !images.has(name));
      if (missing.length) return Promise.all(missing.map(loadImage)).then(paint);
      paint();
    };
  }
  const api={create,pose,drawText,motionRange,bendPath,pathOffset,textBlocks,textFlow,replaceText,groupName,groupAnchor,spatialGroup,isSpatialScene,fitScene};
  globalThis.UnitScenePlayer=api;
  if(typeof module!=="undefined" && module.exports) module.exports=api;
})();
