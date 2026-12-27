(() => {
  const root = document.getElementById("creationWorkspace");
  const api = window.desktopApi.creation;
  const el = id => document.getElementById("create-" + id);
  const esc = Studio.escape;
  let draft, source, sample = 0, files = [], busy = false, playback, timer, dirty = false;
  let running;
  let position = [0,0], zoom = 1;
  const S = { active:false, playing:false, time:0, doc:{tracks:[],settings:{previewMode:"quality"}}, rightTab:"chat" };
  const key = () => draft ? "creation/" + draft.id + "-" + draft.version : "";
  const target = () => ({projectId:"creation",unitId:draft.id + "-" + draft.version});
  const offset = 1000000;
  const label = ms => "AB"[Math.floor(ms/offset)] + " · " + ((ms%offset)/1000).toFixed(2) + "s";
  const app = { setRightTab:tab, toast:showToast };
  let marks = [];
  function markers(frames) {
    marks = frames;
    const tracks=el("tracks");
    tracks.querySelectorAll(".cr-mark").forEach(node=>node.remove());
    if (!draft || draft.published) return;
    for (const frame of frames) {
      if(Math.floor(frame.time/offset)!==sample) continue;
      const colors=[...new Set(frame.strokes.map(stroke=>stroke.color))];
      const mark=document.createElement("button");
      mark.className="cr-mark";
      mark.title="批注 · "+label(frame.time)+(frame.size?" · "+frame.size:"");
      mark.style.left=100*frame.unitTime/duration()+"%";
      const previous=frames.slice(0,frames.indexOf(frame)).filter(f=>Math.abs(f.time-frame.time)<1);
      mark.style.marginLeft=previous.reduce((dx,f)=>dx+9*new Set(f.strokes.map(s=>s.color)).size,0)+"px";
      mark.style.background=colors[0];
      mark.style.boxShadow=colors.slice(1).map((c,i)=>(i+1)*9+"px 0 "+c).join(",");
      mark.onpointerdown=e=>{e.stopPropagation();jump(frame);tab("chat");};
      tracks.append(mark);
    }
  }
  const resolution = ({width,height})=>width+"×"+height;
  const originalSize = time=>resolution(draft.examples[Math.floor(time/offset)].scene[0]);
  async function jump(frame) {
    const i=Math.floor(frame.time/offset);
    const size=frame.size || originalSize(frame.time);
    if (!running && size!==resolution(scene()[0])) {
      const [width,height]=size.split("×").map(Number);
      await changeSize(size===originalSize(frame.time)?null:{width,height});
    }
    if (sample!==i) await switchTo(i,frame.unitTime);
    else { pause();seek(frame.unitTime); }
  }
  const review = createStudioReview({ S, app, key, label, markers, jump, originalSize,
    size:()=>resolution(scene()[0]),
    atPlayhead:()=>draft && ({target:target(),time:S.time,local:position[sample]}),
    view:{ pause, seek(ms) {
      const i = Math.floor(ms / offset);
      if (i !== sample) switchTo(i,(ms%offset)/1000);
      else seek((ms%offset)/1000);
    },renderFrame(){} },
  });
  const editor = createSceneEditor({ S, app, review:{select:(_,ctx,time)=>review.select(target(),ctx,time)}, save:()=>work("save"), changed(edits) {
    if (!draft || draft.published) return;
    const changed = JSON.stringify(draft.edits[sample]) !== JSON.stringify(edits);
    draft.edits[sample] = structuredClone(edits);
    if (changed) { timeline(); scheduleSave(); }
  } });
  let canvasChoice=null, followStudio=true;
  const scene = () => UnitScenePlayer.fitScene(draft.examples[sample].scene,canvasChoice);
  function studioCanvas() {
    const doc=Studio.S?.doc;
    if (Studio.S?.roughJobId || !doc?.canvas || (typeof currentProject==="function" && currentProject()?.id!==doc.projectId)) return null;
    const {width,height}=doc.canvas;
    return {width,height};
  }
  function showSize() {
    const size=canvasChoice || draft?.examples[0].scene[0];
    const {width,height}=size || {width:1920,height:1080};
    const current=studioCanvas();
    const opt=el("ratio").querySelector('[value="studio"]');
    opt.disabled=!current;
    opt.textContent=current?"跟随剪辑台 · "+current.width+"×"+current.height:"跟随剪辑台（未打开）";
    el("ratio").value=canvasChoice?.follow && current?"studio":!canvasChoice?"source":
      Object.keys(Studio.RATIOS).find(k=>Studio.RATIOS[k][0]===width && Studio.RATIOS[k][1]===height) || "custom";
    el("sizeFields").hidden=el("ratio").value!=="custom";
    el("width").value=width;el("height").value=height;
    el("dimensions").textContent=size?width+" × "+height:"按原片比例制作";
    el("sizePanel").hidden=!!draft?.published;
  }
  async function changeSize(choice) {
    if (running || draft?.published) return;
    try {
      if(choice) UnitScenePlayer.fitScene([{width:1280,height:720}],choice);
      canvasChoice=choice;
      followStudio=!!choice?.follow;
      showSize();
      if (!draft) return;
      pause();
      await switchTo(sample,position[sample]);
      scheduleSave();
    } catch(e) {message(e.message,true);}
  }
  const duration = () => scene()[0].duration;
  function message(text, error=false) {
    if(error && /usage[ _-]limit|exceeded.*quota|insufficient_quota/i.test(text)) {
      const retry=text.match(/try again at ([^\n]+?)(?:\.|$)/i)?.[1];
      const retained=running?.action==="revise"?"草稿未更新，反馈已保留。":"";
      text="当前账号额度已用完。"+retained+"可切换 API，或"+(retry?"按接口提示在 "+retry+" 后":"稍后")+"重试。";
    }
    el("status").textContent = text;
    el("status").title = text;
    el("status").classList.toggle("cr-error",error);
    el("error").hidden = !error;
    el("error").textContent = error ? text + "　×" : "";
  }
  function tab(name) {
    S.rightTab = name;
    el("chat").hidden = name !== "chat";
    el("scene").hidden = name !== "scene";
    el("chatTab").classList.toggle("active",name==="chat");
    el("sceneTab").classList.toggle("active",name==="scene");
  }
  function fit() {
    if (!draft) return;
    const viewport = el("viewport"), stage = el("stStage"), meta=scene()[0];
    const scale = Math.min(viewport.clientWidth/meta.width,viewport.clientHeight/meta.height);
    stage.style.width = meta.width*scale + "px";
    stage.style.height = meta.height*scale + "px";
    stage.style.left = (viewport.clientWidth-meta.width*scale)/2+"px";
    stage.style.top = (viewport.clientHeight-meta.height*scale)/2+"px";
  }
  function seek(seconds) {
    if (!draft || draft.published) return;
    const t = position[sample] = Math.max(0,Math.min(duration(),seconds));
    S.time = sample*offset + Math.round(t*1000);
    editor.seek(t);
    review.frame(S.time);
    el("clock").textContent = t.toFixed(2)+" / "+duration().toFixed(2)+" s";
    el("scrub").value = t;
    if(el("needle")) el("needle").style.left = 100*t/duration()+"%";
  }
  function pause() {
    cancelAnimationFrame(playback);
    S.playing=false;
    el("play").textContent="▶";
    if (draft && !draft.published) seek(position[sample]);
  }
  function play() {
    if (S.playing) return pause();
    review.leave();
    if (position[sample] >= duration()) seek(0);
    S.playing=true;
    el("play").textContent="Ⅱ";
    const start = performance.now()-position[sample]*1000;
    function tick(now) {
      seek((now-start)/1000);
      if (position[sample] >= duration()) pause();
      else playback=requestAnimationFrame(tick);
    }
    playback=requestAnimationFrame(tick);
  }
  function timeline() {
    const tracks = el("tracks");
    const d = duration();
    const targetStep=d/(12*zoom);
    const step=[0.1,0.2,0.5,1,2,5,10].find(s=>s>=targetStep*0.9) || 10;
    let html='<div id="create-needle"></div><div class="cr-ruler">';
    for(let i=0;i*step<d;i++) html += '<span>'+Number((i*step).toFixed(1))+'s</span>';
    html+='</div>';
    for (const layer of scene().slice(1)) {
      const {start=0,end=d}={...layer,...draft.edits[sample][layer.id]};
      html += '<div class="cr-row"><button data-id="'+esc(layer.id)+'" data-start="'+start+'" data-end="'+end+'" class="'+(layer.type==="camera"?"cr-camera":"")+'">'+esc(layer.name||layer.id)+'</button></div>';
    }
    tracks.innerHTML=html;
    tracks.style.width=zoom*100+"%";
    tracks.style.setProperty("--tick-width",100*step/d+"%");
    if(el("needle")) el("needle").style.left=100*position[sample]/d+"%";
    markers(marks);
    for(const clip of tracks.querySelectorAll("button[data-id]")) {
      clip.style.left=clip.dataset.start/d*100+"%";
      clip.style.width=(Math.min(+clip.dataset.end,d)-clip.dataset.start)/d*100+"%";
      clip.title=clip.textContent+" · "+clip.dataset.start+"–"+clip.dataset.end+"s";
      clip.insertAdjacentHTML("beforeend",'<i data-edge="start"></i><i data-edge="end"></i>');
    }
  }
  async function switchTo(i,t) {
    pause(); review.leave(); editor.stop();
    sample=i;
    for (const j of [0,1]) {
      const b=el("sample"+j);
      b.classList.toggle("active",i===j);
      b.textContent="AB"[j]+"　"+draft.examples[j].title;
      b.title=b.textContent;
    }
    el("playerTitle").textContent=draft.examples[i].title;
    const current=draft;
    const seconds=t ?? position[i];
    fit();
    el("scrub").max=duration();
    await editor.show({...target(),unitId:"AB"[i],reviewId:draft.id+"-"+draft.version},el("scene"),el("stStage"),
      { scene:scene(),edits:draft.edits[i],version:draft.version },seconds);
    if (draft!==current || sample!==i) return;
    timeline();
    seek(seconds);
    review.renderContext();
  }
  function attachments() {
    el("files").innerHTML=files.map((file,i)=>file.preview
      ? '<span class="cr-preview"><img alt="'+esc(file.name)+'" src="'+esc(file.preview)+'"><button type="button" data-index="'+i+'" title="移除图片" aria-label="移除第 '+(i+1)+' 个附件">×</button></span>'
      : '<button class="st-ghost" data-index="'+i+'">'+esc(file.name)+' ×</button>').join("");
  }
  function pasteImages(event) {
    if (!S.active || root.inert || running || draft?.published || el("chat").hidden || event.defaultPrevented) return;
    const input=el(draft?"feedback":"focus");
    if (event.target!==input && event.target!==document.body &&
        (!root.contains(event.target) || event.target.closest("input,textarea,select,[contenteditable]"))) return;
    const data=event.clipboardData;
    if (!data) return;
    const images=Array.from(data.files || []).filter(file=>file.type.startsWith("image/"));
    if (!images.length) {
      for (const item of data.items || []) {
        if (item.kind!=="file" || !item.type.startsWith("image/")) continue;
        const image=item.getAsFile();
        if (image) images.push(image);
      }
    }
    if (!images.length) return;
    event.preventDefault();
    input.focus();
    const text=data.getData("text/plain");
    if (text) {
      input.setRangeText(text,input.selectionStart,input.selectionEnd,"end");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }
    const pasted=files.filter(f=>f.clipboardFile);
    let count=pasted.length, bytes=pasted.reduce((sum,f)=>sum+f.clipboardFile.size,0);
    for (const file of images) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        message("粘贴图片支持 PNG、JPEG 和 WebP",true);
        continue;
      }
      if (count>=12 || file.size>10*1024*1024 || bytes+file.size>30*1024*1024) {
        message("每次最多粘贴 12 张图片，单张不超过 10 MB，合计不超过 30 MB",true);
        continue;
      }
      files.push({name:file.name || "粘贴图片",clipboardFile:file,preview:URL.createObjectURL(file)});
      bytes+=file.size;
      count++;
    }
    attachments();
    el("files").scrollLeft=el("files").scrollWidth;
  }
  async function attachmentPaths() {
    const paths=[];
    for (const file of files) {
      if (file.clipboardFile && !file.path) {
        const dataUrl=await clipboardImageDataUrl(file.clipboardFile);
        const result=await window.desktopApi.stageUnitClipboardImage({name:file.name,dataUrl});
        if (!result?.ok || !result.file?.path) throw Error(result?.error || "无法读取粘贴的图片");
        file.path=result.file.path;
      }
      paths.push(file.path);
    }
    return paths;
  }
  function add(filesIn, extras=false) {
    if (busy || draft?.published) return;
    for (const file of filesIn) {
      const path=window.desktopApi.getDroppedFilePath(file);
      if (!path) { message("请从本地文件夹拖入素材",true); continue; }
      if (!draft && !extras && /\.(mp4|mov|mkv|m4v|avi|webm)$/i.test(file.name)) {
        source=path;
        if (el("original").src.startsWith("blob:")) URL.revokeObjectURL(el("original").src);
        el("original").src=URL.createObjectURL(file);
        el("original").hidden=false;
        el("drop").hidden=true;
        el("source").textContent=file.name;
        if (!el("name").value.trim()) el("name").value=file.name.replace(/\.[^.]+$/,"").replace(/[^\p{L}\p{N}（）() _·-]/gu,"").trim().slice(0,45)+"动效";
        extras=true;
      } else files.push({name:file.name,path});
    }
    attachments();
  }
  function setSubmitLabel() {
    el("send").textContent=draft?"更新并优化":"吸收";
    el("submitHint").textContent=draft
      ?"按反馈调整技能草稿和样片，确认满意后再渲染入库。"
      :"Ctrl+V 粘贴图片，也可拖入补充素材。抽帧、口播和说明将交给此页所选模型分析。";
  }
  async function display(value) {
    pause(); review.leave(); editor.reset();
    marks=[];
    for (const file of files) if (file.preview) URL.revokeObjectURL(file.preview);
    draft=value; sample=0; position=[0,0]; files=[]; dirty=false; attachments();
    canvasChoice=value?.canvas!==undefined ? value.canvas : (studioCanvas()?{...studioCanvas(),follow:true}:null);
    followStudio=value?.canvas===undefined || !!canvasChoice?.follow;
    if(followStudio && studioCanvas()) canvasChoice={...studioCanvas(),follow:true};
    showSize();
    const editing=!!value;
    root.classList.toggle("cr-editing",editing);
    root.classList.toggle("cr-draft",!!value);
    for (const id of ["sceneTab","controls","timeline","save","publish"]) el(id).hidden=!editing;
    for (const id of ["samples","history"]) el(id).hidden=!value;
    el("instructions").hidden=!!value;
    el("intake").hidden=!!value;
    el("stStage").hidden=!editing;
    el("drop").hidden=!!value;
    el("name").disabled=false;
    el("name").value=value?.name||"";
    el("focus").value=value?.focus||"";
    el("feedback").value="";
    if (editing) {
      try { el("feedback").value=localStorage.getItem("feedback/"+key()) || ""; } catch {}
    }
    el("source").textContent=value?.source.split(/[\\/]/).at(-1)||"尚未选择";
    el("sourceBtn").hidden=!!value;
    (draft ? el("sourceSlot") : el("viewport")).append(el("original"));
    el("original").hidden=!value;
    el("original").pause();
    if (el("original").src.startsWith("blob:")) URL.revokeObjectURL(el("original").src);
    el("original").removeAttribute("src");
    if(value) el("original").src=value.url;
    else {
      // Chromium can retain currentSrc after load() on an empty video.
      const player=el("original");
      player.load();
      player.replaceWith(player.cloneNode(false));
      el("visual").checked=false;
      S.time=0;
      zoom=1;
      el("zoom").value="1";
      el("scrub").max="0";
      el("scrub").value="0";
      el("clock").textContent="";
      for(const id of ["sample0","sample1"]) {
        el(id).textContent=el(id).title="";
        el(id).classList.remove("active");
      }
      for(const id of ["scene","stStage","tracks","stAnnotationTools"]) el(id).replaceChildren();
      el("tracks").removeAttribute("style");
    }
    setSubmitLabel();
    el("feedback").hidden=!value;
    el("playerTitle").textContent="原片预览";
    el("chatTab").textContent=value?"智能助手":"吸收目标";
    el("history").textContent=value ? value.history.map(entry=>[entry.change,entry.message].filter(Boolean).join("\n")).join("\n\n"):"";
    el("history").scrollTop=el("history").scrollHeight;
    el("summary").textContent=value ? value.focus+"\n\n"+value.speech:"";
    el("studioReviewContext").hidden=true;
    el("studioReviewContext").replaceChildren();
    delete el("studioReviewContext").dataset.version;
    source=value?.source;
    tab("chat");
    if (value) await switchTo(0);
    showReview(value?.validationFeedback);
    if (value?.validationFeedback) return message("尚未入库 · 请查看右侧复核意见",true);
    message(value?"草稿 v"+value.version+" · 可编辑，尚未渲染":"先添加原片，再描述想保留的效果");
  }
  function showReview(notes) {
    el("reviewNotes").hidden=!notes;
    el("reviewText").textContent=notes || "";
  }
  async function invoke(payload) {
    const result=await api.work(payload);
    if (!result.ok) throw Error(result.error);
    return result.value;
  }
  async function clearDraftHistory(ids) {
    for(const key of Object.keys(localStorage)) {
      if(ids.some(id=>key.startsWith("feedback/creation/"+id+"-"))) localStorage.removeItem(key);
      if(!key.startsWith("unit-scene:")) continue;
      let item;
      try { item=JSON.parse(key.slice("unit-scene:".length)); } catch { continue; }
      if(item?.projectId==="creation" && ids.some(id=>item.reviewId?.startsWith(id+"-"))) localStorage.removeItem(key);
    }
    await review.clearCreation(ids);
  }
  async function list() {
    const items=await invoke({action:"list"});
    el("drafts").replaceChildren(new Option("打开草稿",""),...items.map(v=>new Option("草稿 · "+v.name+"　"+new Date(v.date).toLocaleDateString(),v.id)));
  }
  function scheduleSave() {
    if (!draft || draft.published) return;
    dirty=true;
    clearTimeout(timer);
    timer=setTimeout(()=>{ if (!busy && dirty) work("save",true); },850);
  }
  function updateProgress(text) {
    if (!running || running.stopping) return;
    el("stageText").textContent=text;
    message(text);
  }
  function startJob(action) {
    const taskId=crypto.randomUUID();
    const submit=el("send"), start=performance.now();
    running={action,taskId,ready:false};
    tab("chat");
    // Leave playback, navigation, scrolling and the current text available for review.
    for(const id of ["drafts","new","save","publish","name","sourceBtn","drop","stAnnotate","add","sceneTab","send"])
      el(id).disabled=true;
    for (const id of ["studioReviewContext","files","stStage","scene"]) el(id).inert=true;
    el("modelPanel").inert=true;
    el("sizePanel").inert=true;
    el("visual").disabled=true;
    el("focus").readOnly=el("feedback").readOnly=true;
    submit.textContent=action==="revise"?"优化中…":action==="absorb"?"吸收中…":"入库中…";
    el("progress").hidden=false;
    el("chat").scrollTop=0;
    el("cancel").hidden=action==="publish";
    el("cancel").disabled=true;
    el("cancel").textContent="停止";
    const tick=()=>{
      const t=Math.floor((performance.now()-start)/1000);
      el("elapsed").textContent=Math.floor(t/60)+":"+String(t%60).padStart(2,"0");
    };
    tick();
    running.timer=setInterval(tick,1000);
    updateProgress(action==="revise"?"正在整理本轮反馈和批注…":"正在准备任务…");
    return taskId;
  }
  function finishJob() {
    clearInterval(running.timer);
    running=undefined;
    el("progress").hidden=true;
    for(const id of ["drafts","new","save","sourceBtn","drop","stAnnotate","add","sceneTab","visual"])
      el(id).disabled=false;
    for (const id of ["studioReviewContext","files","stStage","scene"]) el(id).inert=false;
    el("modelPanel").inert=false;
    el("sizePanel").inert=false;
    el("focus").readOnly=el("feedback").readOnly=false;
    el("name").disabled=false;
    el("send").disabled=el("publish").disabled=!selection;
    setSubmitLabel();
  }
  async function cancelJob() {
    const job=running;
    if (!job?.ready || job.stopping || job.action==="publish") return;
    job.stopping=true;
    el("cancel").disabled=true;
    el("stageText").textContent="正在停止…";
    try {
      const stopped=await invoke({action:"cancel",taskId:job.taskId});
      if (running===job && !stopped) el("stageText").textContent="任务已进入保存阶段";
    } catch (error) {
      if (running!==job) return;
      job.stopping=false;
      el("cancel").disabled=false;
      message(error.message,true);
    }
  }
  async function work(action,auto=false) {
    if(busy) return;
    clearTimeout(timer);
    const name=el("name").value.trim();
    try {
      if (["absorb","revise","publish"].includes(action) && !selection) throw Error("请选择可用的接口和模型");
      if (["absorb","revise","publish"].includes(action) && el("ratio").value==="custom" &&
          (el("width").valueAsNumber!==canvasChoice?.width || el("height").valueAsNumber!==canvasChoice?.height)) {
        if (!el("width").reportValidity() || !el("height").reportValidity()) return;
        await changeSize({width:el("width").valueAsNumber,height:el("height").valueAsNumber});
      }
      if (action==="absorb" && (!source || !el("focus").value.trim())) throw Error("请添加原片并写下希望吸收的效果");
      if(!["load","new"].includes(action) && !name) throw Error("请先填写技能名称");
      if (action==="publish" && (el("feedback").value.trim() || files.length || el("studioReviewContext").querySelector(".st-context-batch"))) throw Error("请先提交或清除待处理的意见和批注");
      if (action==="publish" && !confirm("确认将「"+name+"」正式入库？核验通过后将清理本技能的全部草稿版本、批注和临时文件。其他技能及原视频保留。")) return;
      busy=true;
      if (!auto) { pause(); el("original").pause(); review.leave(); }
      const taskId=["absorb","revise","publish"].includes(action) ? startJob(action) : undefined;
      const submittedSample=sample;
      const payload = {id:draft?.id,version:draft?.version,canvas:canvasChoice,edits:structuredClone(draft?.edits),name};
      if (["new","load","publish"].includes(action) && dirty) {
        await invoke({...payload,action:"save"});
        dirty=false;
      }
      if (action==="new") return await display(null);
      if (action==="load") {
        const value=await invoke({action,id:el("drafts").value});
        if(value.published) {
          await display(null);
          await list();
          return message("已入库，请到剪辑台的技能阅览中查看");
        }
        if(value.config) loadChoices(value.config);
        return await display(value);
      }
      const annotation = action==="revise" ? await review.prepare(key(),[],files.length) : null;
      const feedback=el("feedback").value.trim();
      if(annotation && !feedback && !annotation.attachments.length && !files.length) throw Error("请描述修改意见，或在画面上分色批注");
      const paths=action==="absorb" || action==="revise" ? await attachmentPaths() : [];
      if(running) {
        updateProgress("正在连接 "+el("model").textContent+"…");
        running.ready=true;
        el("cancel").disabled=false;
      } else message("保存中…");
      const value=await invoke({...payload,action,taskId,confirmed:action==="publish",source,files:paths,
        config:selection,
        focus:el("focus").value.trim(),feedback,visualOnly:el("visual").checked,sample:"AB"[submittedSample],
        review:annotation && {context:annotation.context,attachments:annotation.attachments}});
      if(action==="save") {
        dirty=payload.canvas!==canvasChoice||JSON.stringify(payload.edits)!==JSON.stringify(draft.edits)||name!==el("name").value.trim();
        if(dirty) scheduleSave();
        message("草稿已保存 · 尚未渲染");
        return;
      }
      if (action==="revise") {
        try { localStorage.removeItem("feedback/"+key()); } catch {}
      }
      annotation?.commit();
      if(action==="publish") {
        // A verified publication belongs to the skill library, never reopen it as a draft.
        await display(null);
        try {await clearDraftHistory(value.cleanup.cleaned);}
        catch {showToast("已入库，部分本地编辑历史未清理");}
        if(value.cleanup.retained.length) message("已入库，部分草稿文件未能清理，请检查占用情况。",true);
        else message("已入库 · 已清理本技能的 "+value.cleanup.cleaned.length+" 份草稿，可在技能阅览中调用");
        loadAtomicSkills(true).catch(e=>showToast("技能已保存，目录刷新失败 "+e.message));
        await list().catch(e=>showToast("已入库，草稿列表刷新失败 "+e.message));
        return;
      }
      const prior=sample, time=position[prior];
      await display(value);
      if(action==="revise") await switchTo(prior,time);
      await list();
    } catch(e) {
      if (action==="publish" && e.message.startsWith("样片未入库，请按复核意见微调：")) {
        draft.validationFeedback=e.message.slice("样片未入库，请按复核意见微调：".length);
        showReview(draft.validationFeedback);
        message("草稿已保留 · 请查看右侧复核意见",true);
      } else message(e.message,true);
    }
    finally {if(running) finishJob(); busy=false; el("drafts").value="";}
  }
  const settingsKey="creation-model-v1";
  let models=[], selection, catalogVersion=0, loadingChoices=false, requestedChoices;
  function rememberConfig() {
    selection={
      llmProvider:el("provider").value,
      modelId:el("modelSelect").value,
      reasoningEffort:el("effort").value,
      serviceTier:el("tier").value,
    };
    el("configNote").hidden=true;
    localStorage.setItem(settingsKey,JSON.stringify(selection));
    el("model").textContent=[shortModelName(models.find(m=>m.id===selection.modelId)),el("effort").selectedOptions[0]?.text].filter(Boolean).join(" · ");
    el("model").title=el("model").textContent;
  }
  function showEfforts(config={}) {
    const model=models.find(m=>m.id===el("modelSelect").value);
    if(!model) return;
    const efforts=visibleReasoningEfforts(model);
    el("effort").replaceChildren(...efforts.map(row=>new Option(reasoningEffortOptionLabel(row),row.id)));
    el("effort").disabled=!efforts.length;
    if(!efforts.length) el("effort").add(new Option("默认",""));
    const preferred=[config.reasoningEffort,model.defaultReasoningEffort,"high"].find(id=>efforts.some(r=>r.id===id));
    if(preferred) el("effort").value=preferred;
    const tiers=model.serviceTiers || [];
    el("tier").replaceChildren(new Option("标准","standard"),...tiers.filter(row=>row.id!=="standard").map(row=>new Option(row.name||row.id,row.id)));
    if(tiers.some(r=>r.id===config.serviceTier)) el("tier").value=config.serviceTier;
    el("tier").disabled=!tiers.length;
    rememberConfig();
  }
  async function loadChoices(config,refresh=false) {
    const ticket=++catalogVersion;
    if(!config) {
      try {config=JSON.parse(localStorage.getItem(settingsKey));} catch {}
    }
    config ||= {llmProvider:"codex",modelId:"gpt-6.3-astra",reasoningEffort:"high"};
    const provider=config.llmProvider || "codex";
    requestedChoices={...config,llmProvider:provider};
    loadingChoices=true;
    el("provider").value=provider;
    models=[];
    selection=null;
    el("send").disabled=el("publish").disabled=true;
    el("model").textContent="正在连接并读取模型…";
    el("configNote").hidden=true;
    for(const id of ["modelSelect","effort","tier"]) {
      el(id).disabled=true;
      el(id).replaceChildren(new Option("—",""));
    }
    try {
      const catalog=await invoke({action:"models",llmProvider:provider,refresh});
      if(ticket!==catalogVersion) return;
      el("provider").replaceChildren(...catalog.providers.map(row=>new Option(row.name,row.id)));
      el("provider").value=provider;
      if(catalog.error || !catalog.models.length) throw Error(catalog.error || "此接口没有可用模型");
      models=catalog.models;
      el("modelSelect").replaceChildren(...models.map(m=>new Option(shortModelName(m),m.id)));
      const model=models.find(m=>m.id===config.modelId)||models.find(m=>m.isDefault)||models[0];
      el("modelSelect").value=model.id;
      el("modelSelect").disabled=false;
      showEfforts(config);
      el("send").disabled=el("publish").disabled=false;
      if((config.modelId && config.modelId!==model.id) ||
          (config.reasoningEffort && config.reasoningEffort!==selection.reasoningEffort) ||
          (config.serviceTier && config.serviceTier!==selection.serviceTier)) {
        el("configNote").textContent="原模型、推理档位或速度不可用，请核对当前选项，或刷新模型列表。";
        el("configNote").hidden=false;
      }
    } catch(e) {
      if(ticket!==catalogVersion) return;
      el("model").textContent="接口未就绪";
      el("configNote").textContent=e.message;
      el("configNote").hidden=false;
    } finally {
      if(ticket===catalogVersion) loadingChoices=false;
    }
  }
  // Login or a reconnect can finish while the workspace is already open.
  window.desktopApi.onCodexStatusChanged?.(status=>{
    if(status.canRun && S.active && !busy && !selection && !loadingChoices &&
        requestedChoices && status.llmProvider===requestedChoices.llmProvider)
      loadChoices(requestedChoices);
  });
  function build() {
    root.innerHTML=`<div class="cr-layout">
      <header class="st-topbar">
        <div class="cr-line"><strong>创 · 原子技能</strong><select id="create-drafts" aria-label="打开技能草稿"></select><button class="st-ghost" id="create-new">＋ 新建</button></div>
        <span id="create-status" role="status"></span>
        <div class="st-top-actions"><button class="st-ghost" id="create-save" hidden>保存草稿</button><button class="st-export" id="create-publish" hidden>满意，渲染并入库</button></div>
      </header>
      <div class="st-main">
        <section class="st-panel cr-left">
          <h3>技能草稿</h3>
          <div class="st-pane cr-pad">
            <label>技能名称<input id="create-name" maxlength="60" placeholder="例如　线条汇聚与镜头推进"></label>
            <section class="cr-config" id="create-sizePanel">
              <div class="cr-line"><strong>样片画幅</strong><span id="create-dimensions"></span></div>
              <select aria-label="两条样片的画幅" id="create-ratio">
                <option value="studio">跟随剪辑台</option><option value="source">原始画幅</option>
                ${Object.entries(Studio.RATIOS).map(([k,[w,h]])=>'<option value="'+k+'">'+k+'　'+w+' × '+h+'</option>').join("")}
                <option value="custom">自定义尺寸…</option>
              </select>
              <div id="create-sizeFields" hidden><input type="number" aria-label="画幅宽度" id="create-width" min="128" max="4096" step="2" required>×<input type="number" aria-label="画幅高度" id="create-height" min="128" max="4096" step="2" required><button id="create-applySize" class="st-ghost">应用</button></div>
            </section>
            <section class="cr-config" id="create-modelPanel">
              <div class="cr-line"><strong>模型设置</strong><button id="create-refreshModels" class="st-ghost" title="重新读取可用模型">刷新</button><button class="st-ghost" id="create-settings" title="打开工作台全局连接设置">配置 API</button></div>
              <label>API 接口<select id="create-provider"><option value="codex">Codex 原生账号</option><option value="minimax">MiniMax API</option><option value="custom">自定义兼容 API</option></select></label>
              <label>制作模型<select id="create-modelSelect"></select></label>
              <div class="cr-levels"><label>推理档位<select id="create-effort"></select></label><label>服务速度<select id="create-tier"></select></label></div>
              <small id="create-configNote" hidden></small>
            </section>
            <h4>参考视频</h4>
            <button class="st-ghost" id="create-sourceBtn">选择原片</button>
            <p id="create-source"></p>
            <div id="create-sourceSlot"></div>
            <p id="create-summary"></p>
            <div id="create-instructions">
              <h4>吸收流程</h4>
              <ol><li>逐句对齐与抽帧分析<small>8 帧 / 秒，每张拼图最多 30 帧</small></li>
              <li>编排两条原创样片<small>主题相近，故事和画面各自独立</small></li>
              <li>提炼技术、语义和组件指南<small>点选组件，调整参数，按颜色批注</small></li>
              <li>确认后渲染并入库<small>两条成片通过复核后进入技能阅览</small></li></ol>
            </div>
          </div>
        </section>
        <section class="st-panel cr-player">
          <h3><span id="create-playerTitle"></span></h3>
          <div class="cr-tabs" id="create-samples" hidden><button id="create-sample0"></button><button id="create-sample1"></button></div>
          <div id="create-viewport">
            <button id="create-drop"><b>＋</b>拖入要学习的视频<small>或点击选择本地文件</small></button>
            <video controls id="create-original" hidden></video>
            <div class="st-stage" id="create-stStage" hidden></div>
          </div>
          <div id="create-stAnnotationTools" class="st-annotation-tools" hidden></div>
          <div id="create-controls" hidden><input type="range" id="create-scrub" min="0" step="0.001" aria-label="播放位置">
            <div class="cr-line"><span id="create-clock"></span><button id="create-prev" title="上一帧">◀</button><button id="create-play" aria-label="播放或暂停">▶</button><button id="create-next" title="下一帧">▶▏</button>
            <button class="st-ghost" id="create-stAnnotate">✎ 批注</button></div>
          </div>
        </section>
        <section class="st-panel">
          <div class="cr-tabs"><button id="create-chatTab">吸收目标</button><button id="create-sceneTab" hidden>组件参数</button></div>
          <div class="st-pane unit-scene-pane" id="create-scene" hidden></div>
          <div class="st-pane cr-pad" id="create-chat">
            <div id="create-progress" hidden>
              <span id="create-stageText" role="status"></span><time id="create-elapsed"></time>
              <button id="create-cancel" class="st-ghost" type="button">停止</button>
            </div>
            <details id="create-reviewNotes" hidden open>
              <summary>未入库 · 画质复核意见</summary>
              <div id="create-reviewText"></div>
              <button class="st-ghost" type="button" id="create-useReview">将修改要求填入对话框</button>
            </details>
            <div id="create-history"></div>
            <div id="create-studioReviewContext" hidden></div>
            <div id="create-compose">
              <div id="create-intake"><label>希望吸收哪些效果？<textarea rows="8" id="create-focus" placeholder="例如，学习 00:03–00:08 里镜头沿线条推进、数字逐个亮起的节奏。保留明暗关系，忽略片头和字幕。"></textarea></label>
              <label><input type="checkbox" id="create-visual"> 语音对齐失败时，仅分析画面</label></div>
              <textarea id="create-feedback" rows="4" placeholder="描述这次怎么改。Ctrl+V 粘贴图片，或点选轨道组件、分色批注。"></textarea>
              <div id="create-files"></div>
              <button class="st-ghost" id="create-add">＋ 添加图片或视频</button>
              <small id="create-submitHint"></small>
              <div class="cr-line cr-submit"><span id="create-model"></span><button class="st-export" id="create-send" aria-describedby="create-submitHint">吸收</button></div>
            </div>
          </div>
        </section>
      </div>
      <section id="create-timeline" hidden>
        <div class="cr-line"><b>组件轨道</b><span>点选定位 · 拖动两端剪裁 · Ctrl 多选 · 空格播放</span>
        <label>缩放 <input type="range" id="create-zoom" min="1" max="6" value="1" step="0.25"></label></div>
        <div class="st-tl-scroller"><div id="create-tracks"></div></div>
      </section>
      <div id="create-error" role="alert" hidden></div>
      <input id="create-input" type="file" hidden accept="video/*,.mkv,.avi">
      <input id="create-extra" type="file" hidden multiple accept="video/*,.mkv,.avi,image/png,image/jpeg,image/webp">
    </div>`;


    el("ratio").onchange=()=>{
      const value=el("ratio").value;
      el("sizeFields").hidden=value!=="custom";
      if (value==="custom") return el("width").focus();
      if(value==="source") return changeSize(null);
      if(value==="studio") return changeSize({...studioCanvas(),follow:true});
      const [width,height]=Studio.RATIOS[value];
      changeSize({width,height});
    };
    el("applySize").onclick=()=>{
      if (el("width").reportValidity() && el("height").reportValidity())
        changeSize({width:el("width").valueAsNumber,height:el("height").valueAsNumber});
    };
    new ResizeObserver(fit).observe(el("viewport"));
    for (const id of ["drop","sourceBtn"]) el(id).onclick=()=>el("input").click();
    el("add").onclick=()=>el("extra").click();
    for (const id of ["input","extra"]) el(id).onchange=e=>{add(e.target.files,id==="extra");e.target.value="";};
    for (const type of ["dragover","drop","dragleave"]) root.addEventListener(type,e=>{
      e.stopPropagation(); e.preventDefault();
      root.classList.toggle("cr-drag",type==="dragover");
      if(type==="drop") add(e.dataTransfer.files,!!e.target.closest("#create-chat")||!!source && !e.target.closest("#create-viewport"));
    },true);
    document.addEventListener("paste",pasteImages);
    el("files").onclick=e=>{
      if (e.target.dataset.index==null) return;
      const [removed]=files.splice(Number(e.target.dataset.index),1);
      if (removed.preview) URL.revokeObjectURL(removed.preview);
      attachments();
      el(draft?"feedback":"focus").focus();
    };
    el("feedback").oninput=()=>{
      if (!draft || draft.published) return;
      try {
        const text=el("feedback").value;
        if(text) localStorage.setItem("feedback/"+key(),text);
        else localStorage.removeItem("feedback/"+key());
      } catch {}
    };
    el("cancel").onclick=cancelJob;
    el("send").onclick=()=>work(draft?"revise":"absorb");
    el("new").onclick=()=>work("new");
    el("provider").onchange=()=>loadChoices({llmProvider:el("provider").value});
    el("refreshModels").onclick=()=>loadChoices(selection||{llmProvider:el("provider").value},true);
    el("modelSelect").onchange=()=>showEfforts();
    el("effort").onchange=el("tier").onchange=rememberConfig;
    el("settings").onclick=()=>openSettingsModal();
    new MutationObserver(()=>{
      if(S.active && !busy && document.getElementById("settingsModalLayer").hidden)
        loadChoices(selection||{llmProvider:el("provider").value},true);
    }).observe(document.getElementById("settingsModalLayer"),{attributes:true,attributeFilter:["hidden"]});
    el("name").onchange=scheduleSave;
    el("save").onclick=()=>work("save");
    el("useReview").onclick=()=>{
      if(running || !draft?.validationFeedback) return;
      const box=el("feedback");
      const hint="请按本轮复核意见修复可见缺陷，保留已确认的风格、内容和画幅。";
      if(!box.value.includes(hint)) {
        box.value=[box.value.trim(),hint].filter(Boolean).join("\n");
        box.dispatchEvent(new Event("input",{bubbles:true}));
      }
      box.focus();
    };
    el("publish").onclick=()=>work("publish");
    el("drafts").onchange=()=>{ if(el("drafts").value) work("load"); };
    el("chatTab").onclick=()=>tab("chat");
    el("sceneTab").onclick=()=>tab("scene");
    for (const i of [0,1]) el("sample"+i).onclick=()=>switchTo(i);
    el("play").onclick=play;
    el("prev").onclick=()=>{pause();seek(position[sample]-1/30);};
    el("next").onclick=()=>{pause();seek(position[sample]+1/30);};
    el("scrub").oninput=e=>{const at=e.target.valueAsNumber;pause();seek(at);};
    el("zoom").oninput=e=>{zoom=+e.target.value;timeline();};
    el("tracks").onpointerdown=e=>{
      if (e.button!==0) return;
      pause();
      const tracks=el("tracks"), clip=e.target.closest("button");
      const move=event=>{
        const rect=tracks.getBoundingClientRect();
        seek((event.clientX-rect.left)*duration()/rect.width);
      };
      if(!running && clip && e.target.dataset.edge) {
        const edge=e.target.dataset.edge;
        let start=+clip.dataset.start, end=Math.min(duration(),+clip.dataset.end);
        const snap=t=>Math.round(t*30)/30;
        clip.setPointerCapture(e.pointerId);
        clip.onpointermove=event=>{
          const rect=tracks.getBoundingClientRect();
          const t=snap((event.clientX-rect.left)*duration()/rect.width);
          if(edge==="start") start=Math.max(0,Math.min(end-1/30,t));
          else end=Math.min(duration(),Math.max(start+1/30,t));
          clip.style.left=100*start/duration()+"%";
          clip.style.width=100*(end-start)/duration()+"%";
          seek(edge==="start"?start:end);
        };
        clip.onpointerup=()=>{
          clip.onpointermove=clip.onpointerup=null;
          editor.trim(clip.dataset.id,start,end);
        };
        clip.onpointercancel=timeline;
        return;
      }
      move(e);
      if (clip && !running) {
        editor.pick(clip.dataset.id,e.ctrlKey||e.metaKey);
        tracks.querySelectorAll("button").forEach(b=>b.classList.toggle("active",b===clip));
        tab("chat"); el("feedback").focus();
      } else {
        tracks.setPointerCapture(e.pointerId);
        tracks.onpointermove=move;
        tracks.onlostpointercapture=()=>{tracks.onpointermove=null;};
      }
    };
    window.addEventListener("keydown",e=>{
      if(!S.active||!draft||draft.published||(busy&&!running)||e.target.closest("input,textarea,select,video,[contenteditable]"))return;
      if(e.code==="Space"){e.preventDefault();play();}
      if(e.code==="ArrowLeft"||e.code==="ArrowRight"){e.preventDefault();pause();seek(position[sample]+(e.code==="ArrowLeft"?-1:1)/30);}
    });
    el("error").onclick=()=>{el("error").hidden=true;};
    api.progress(updateProgress);
    display(null);
  }
  window.creationWorkspace={ activate(active) {
    S.active=active;
    if(active) {
      if(!root.firstElementChild) build();
      if(!busy) {
        loadChoices(selection);
        const current=studioCanvas();
        if(!draft?.published && followStudio && current &&
           (current.width!==canvasChoice?.width || current.height!==canvasChoice?.height))
          changeSize({...current,follow:true});
        else showSize();
      }
      fit();
      list().catch(e=>message(e.message,true));
    } else {
      pause(); review.leave();
      el("original").pause();
    }
  }};
})();
