(() => {
  const select = document.querySelector("#unitSkillSelect");
  if (!select) return;

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "unit-picker-trigger";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", "unitSkillPickerLayer");
  trigger.innerHTML = `
    <span class="unit-picker-trigger-copy">
      <strong>选择一个风格模板</strong>
    </span>`;
  select.after(trigger);
  select.hidden = true;
  const card = select.closest("#unitSkillCard");

  const layer = document.createElement("div");
  layer.id = "unitSkillPickerLayer";
  layer.className = "unit-skill-picker-layer";
  layer.hidden = true;
  layer.innerHTML = `
    <section class="unit-skill-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="unitSkillPickerTitle">
      <header class="unit-skill-picker-header">
        <div>
          <p>原子技能视频库</p>
          <h2 id="unitSkillPickerTitle">看过效果，再选择这个单元的技能</h2>
          <span id="unitSkillPickerSummary">按分类浏览，每个技能都可以直接播放完整参考视频。</span>
        </div>
        <button class="unit-skill-picker-close" type="button" aria-label="关闭原子技能视频库">×</button>
      </header>
      <div class="unit-skill-picker-layout">
        <nav id="unitSkillCategories" class="unit-skill-categories" aria-label="原子技能分类"></nav>
        <main class="unit-skill-picker-main">
          <div class="unit-skill-picker-category-heading">
            <div><span>当前分类</span><strong id="unitSkillCategoryTitle">全部技能</strong></div>
            <select id="unitSkillSentenceGroup" aria-label="按句式筛选" hidden></select>
            <small id="unitSkillCategoryCount"></small>
          </div>
          <div id="unitSkillVideoGrid" class="unit-skill-video-grid" role="listbox" aria-label="可选择的原子技能"></div>
        </main>
      </div>
    </section>`;
  document.body.append(layer);

  const dialog = layer.querySelector(".unit-skill-picker-dialog");
  const closeButton = layer.querySelector(".unit-skill-picker-close");
  const categoryRoot = layer.querySelector("#unitSkillCategories");
  const grid = layer.querySelector("#unitSkillVideoGrid");
  const categoryTitle = layer.querySelector("#unitSkillCategoryTitle");
  const categoryCount = layer.querySelector("#unitSkillCategoryCount");
  const groupSelect = layer.querySelector("#unitSkillSentenceGroup");
  groupSelect.addEventListener("change", renderDialog);
  const summary = layer.querySelector("#unitSkillPickerSummary");
  let activeCategory = "";
  let lastFocused = null;
  let syncQueued = false;
  let renderedCategory = "";
  let renderedCardsSignature = "";
  let renderedCategoriesSignature = "";
  let studioSelection = false;
  let studioUnitKey = "";
  const activeReferenceBySkill = new Map();

  function currentUnitKey() {
    return `${currentProject()?.id || ""}/${currentUnit()?.id || ""}`;
  }

  function skillRows() {
    if (typeof state !== "undefined" && Array.isArray(state.atomicSkills)) {
      const chosenIds = selectedSkillIds();
      return state.atomicSkills.filter((skill) => skill.selectableAsPrimary !== false || chosenIds.includes(skill.id));
    }
    return [...select.options]
      .filter((option) => option.value)
      .map((option) => ({ id: option.value, title: option.textContent, category: "其他", referenceVideos: [] }));
  }

  function currentWorkflow() {
    if (typeof currentUnit !== "function") return {};
    return currentUnit()?.directWorkflow || {};
  }

  function selectedSkillId() {
    return selectedSkillIds()[0] || "";
  }

  function selectedSkillIds() {
    if (select.dataset.selectedSkillIds) return JSON.parse(select.dataset.selectedSkillIds);
    return [select.value || currentWorkflow().skillId].filter(Boolean);
  }

  function selectedSkill() {
    const id = selectedSkillId();
    return skillRows().find((skill) => String(skill.id) === id) || null;
  }

  function topCategory(skill) {
    const breadcrumb = Array.isArray(skill?.breadcrumbs) ? String(skill.breadcrumbs[0] || "").trim() : "";
    const category = String(skill?.category || "").split(/\s+\/\s+/)[0].trim();
    return breadcrumb || category || "其他";
  }

  function isProjectTailSkill(skill) {
    return Boolean(skill?.isProjectTail || skill?.scope === "project-tail" || topCategory(skill) === "片尾动画");
  }

  function skillBreadcrumb(skill) {
    if (Array.isArray(skill?.breadcrumbs) && skill.breadcrumbs.length > 1) {
      return skill.breadcrumbs.slice(0, -1).join(" / ");
    }
    return String(skill?.category || topCategory(skill));
  }

  function referenceRows(skill) {
    const references = Array.isArray(skill?.referenceVideos) ? skill.referenceVideos : [];
    const playable = references.filter((reference) => reference?.playable !== false && (reference?.url || reference?.previewUrl || reference?.path));
    if (playable.length) return skill.selectableAsPrimary === false ? playable.slice(0, 1) : playable;
    const path = String(skill?.referenceVideoPath || "").trim();
    const url = String(skill?.referenceVideoUrl || "").trim();
    return path || url ? [{ path, url, name: "参考视频", playable: true }] : [];
  }

  function previewUrl(reference) {
    if (!reference) return "";
    if (typeof atomicMediaPreviewUrl === "function") return atomicMediaPreviewUrl(reference);
    if (typeof atomicPathToPreviewUrl === "function") {
      return String(reference.previewUrl || reference.url || atomicPathToPreviewUrl(reference.path) || "");
    }
    return String(reference.previewUrl || reference.url || "");
  }

  function escape(value) {
    if (typeof escapeHtml === "function") return escapeHtml(value);
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function categories() {
    const grouped = new Map();
    for (const skill of skillRows()) {
      const category = topCategory(skill);
      if (!grouped.has(category)) grouped.set(category, []);
      grouped.get(category).push(skill);
    }
    return grouped;
  }

  function stopVideos(except = null) {
    for (const video of grid.querySelectorAll("video")) {
      if (video === except) continue;
      try { video.pause(); } catch {}
      video.closest(".unit-skill-video-frame")?.classList.remove("playing");
    }
  }

  function referenceDisplayName(reference, index = 0) {
    const raw = String(reference?.name || "").trim();
    const stem = raw.replace(/\.(?:mp4|mov|webm|m4v)$/i, "").trim();
    return stem || `风格 ${index + 1}`;
  }

  function activeReferenceIndex(skill, references) {
    const count = references.length;
    if (count <= 1) return 0;
    const saved = Number(activeReferenceBySkill.get(String(skill.id)) || 0);
    return Number.isInteger(saved) && saved >= 0 && saved < count ? saved : 0;
  }

  function formatVideoStatus({ chosen, referenceIndex, referenceCount, hasUrl }) {
    if (!hasUrl) return "暂无视频";
    if (referenceCount > 1) {
      return chosen
        ? `当前已选 · 风格 ${referenceIndex + 1} / ${referenceCount}`
        : `风格 ${referenceIndex + 1} / ${referenceCount}`;
    }
    return chosen ? "当前已选 · 可播放" : "可播放视频";
  }

  function primeFirstFrame(video) {
    const frame = video.closest(".unit-skill-video-frame");
    const reveal = () => frame?.classList.add("ready");
    const seek = () => {
      try {
        if (!video.dataset.userStarted && video.paused && Number.isFinite(video.duration) && video.duration > 0) {
          video.currentTime = Math.min(0.001, video.duration / 2);
        }
      } catch {}
      if (video.readyState >= 2) reveal();
    };
    video.addEventListener("loadedmetadata", seek);
    video.addEventListener("loadeddata", reveal);
    video.addEventListener("seeked", reveal);
    video.addEventListener("play", () => {
      stopVideos(video);
      video.dataset.userStarted = "true";
      frame?.classList.add("started");
      frame?.classList.add("playing");
    });
    video.addEventListener("pause", () => frame?.classList.remove("playing"));
    video.addEventListener("ended", () => frame?.classList.remove("playing"));
    video.addEventListener("error", () => {
      frame?.classList.add("media-error");
      const status = frame?.querySelector(".unit-skill-video-status");
      if (status) status.textContent = "视频无法播放";
    });
    if (video.readyState >= 1) seek();
  }

  function cardsSignature(skills) {
    return JSON.stringify(skills.map((skill) => ({
      id: skill.id,
      title: skill.title,
      description: skill.description,
      coverUrl: skill.coverUrl || "",
      breadcrumb: skillBreadcrumb(skill),
      references: referenceRows(skill).map((reference) => ({
        name: reference?.name || "",
        url: previewUrl(reference),
        size: Number(reference?.size || 0),
        modifiedAt: reference?.modifiedAt || reference?.updatedAt || "",
      })),
    })));
  }

  function updateSelectionState() {
    const chosenIds = selectedSkillIds();
    const byId = new Map(skillRows().map((skill) => [String(skill.id), skill]));
    for (const card of grid.querySelectorAll("[data-skill-card]")) {
      const skill = byId.get(String(card.dataset.skillCard || ""));
      const tailSkill = isProjectTailSkill(skill);
      const chosen = !tailSkill && chosenIds.includes(card.dataset.skillCard);
      card.classList.toggle("selected", chosen);
      card.setAttribute("aria-selected", String(chosen));
      const chooseButton = card.querySelector("[data-choose-unit-skill]");
      if (chooseButton) {
        if (tailSkill) {
          chooseButton.textContent = "生成并添加到片尾";
          chooseButton.disabled = false;
          chooseButton.removeAttribute("aria-current");
        } else {
          chooseButton.textContent = studioSelection ? (chosen ? "移除" : "加入选择") : (chosen ? "已选择" : "选择这个技能");
          chooseButton.disabled = select.disabled;
          if (chosen) chooseButton.setAttribute("aria-current", "true");
          else chooseButton.removeAttribute("aria-current");
        }
      }
      const status = card.querySelector(".unit-skill-video-status");
      const frame = card.querySelector(".unit-skill-video-frame");
      if (status && !frame?.classList.contains("media-error")) {
        const referenceIndex = Number(status.dataset.referenceIndex || 0);
        const referenceCount = Number(status.dataset.referenceCount || 1);
        const hasUrl = !frame?.classList.contains("unavailable");
        status.textContent = formatVideoStatus({ chosen, referenceIndex, referenceCount, hasUrl });
      }
    }
  }

  function chooseSkill(skillId) {
    if (!skillId) return;
    const skill = skillRows().find((entry) => String(entry.id) === String(skillId));
    if (isProjectTailSkill(skill)) {
      close();
      if (typeof window.EditStudio?.actions?.generateOutroTail === "function") {
        window.EditStudio.actions.generateOutroTail(skill);
      } else if (typeof window.EditStudio?.actions?.toast === "function") {
        window.EditStudio.actions.toast("请先进入剪辑工作台再添加片尾动画");
      }
      return;
    }
    if (select.disabled) return;
    if (studioSelection) {
      if (studioUnitKey !== currentUnitKey()) return close();
      const chosenIds = selectedSkillIds();
      let next;
      if (chosenIds.includes(skillId)) {
        next = chosenIds.filter((id) => id !== skillId);
      } else {
        const baseId = skillRows().find((skill) => skill.id === skillId)?.sharedSkill?.id;
        next = chosenIds.includes(baseId)
          ? chosenIds.map((id) => id === baseId ? skillId : id)
          : [...chosenIds, skillId];
      }
      select.dispatchEvent(new CustomEvent("change", { bubbles: true, detail: { skillIds: next } }));
      return;
    }
    select.value = skillId;
    sync();
    select.dispatchEvent(new Event("change", { bubbles: true }));
    close();
  }

  let videoObserver = null;
  let videoReleaseTimer = null;
  function prepareVideo(video) {
    if (!video || video.getAttribute("src")) return;
    video.src = video.dataset.previewSrc;
  }

  function switchCardReference(card, skill, nextIndex) {
    const references = referenceRows(skill);
    if (!references.length || nextIndex < 0 || nextIndex >= references.length) return;
    const reference = references[nextIndex];
    const url = previewUrl(reference);
    activeReferenceBySkill.set(String(skill.id), nextIndex);

    for (const tab of card.querySelectorAll("[data-style-index]")) {
      const active = Number(tab.dataset.styleIndex) === nextIndex;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-pressed", String(active));
    }

    const description = card.querySelector(".unit-skill-video-desc");
    if (description) {
      description.textContent = `风格 ${nextIndex + 1}：${referenceDisplayName(reference, nextIndex)}`;
    }

    const chosen = selectedSkillIds().includes(String(skill.id));
    const status = card.querySelector(".unit-skill-video-status");
    if (status) {
      status.dataset.referenceIndex = String(nextIndex);
      status.dataset.referenceCount = String(references.length);
      status.textContent = formatVideoStatus({
        chosen,
        referenceIndex: nextIndex,
        referenceCount: references.length,
        hasUrl: Boolean(url),
      });
    }

    const frame = card.querySelector(".unit-skill-video-frame");
    const video = frame?.querySelector("video");
    if (video && url) {
      stopVideos();
      delete video.dataset.userStarted;
      frame?.classList.remove("ready", "playing", "media-error", "unavailable");
      video.dataset.previewSrc = url;
      video.src = url;
      video.setAttribute("aria-label", `${skill.title}参考视频 风格 ${nextIndex + 1}`);
      try { video.load(); } catch {}
    }
  }

  function renderCards(skills) {
    videoObserver?.disconnect();
    stopVideos();
    const chosenIds = selectedSkillIds();
    const skillById = new Map(skills.map((skill) => [String(skill.id), skill]));
    const cards = [];
    for (const skill of skills) {
      const references = referenceRows(skill);
      const referenceIndex = activeReferenceIndex(skill, references);
      const reference = references[referenceIndex] || null;
      const url = previewUrl(reference);
      const chosen = chosenIds.includes(String(skill.id));
      const multipleReferences = references.length > 1;
      const styleTabs = multipleReferences
        ? `<div class="unit-skill-style-tabs" role="group" aria-label="${escape(skill.title)}风格切换">${references.map((item, idx) => {
          const label = referenceDisplayName(item, idx);
          const active = idx === referenceIndex;
          return `<button type="button" class="unit-skill-style-tab${active ? " active" : ""}" data-style-index="${idx}" aria-pressed="${active}" title="${escape(label)}">风格 ${idx + 1}</button>`;
        }).join("")}</div>`
        : "";
      const summaryCopy = multipleReferences
        ? `风格 ${referenceIndex + 1}：${referenceDisplayName(reference, referenceIndex)}`
        : (skill.description || "点击播放参考视频，查看这个技能的实际画面效果。");
      cards.push(`
        <article class="unit-skill-video-card${chosen ? " selected" : ""}" role="option" aria-selected="${chosen}" data-skill-card="${escape(skill.id)}">
          <div class="unit-skill-video-frame${url ? "" : " unavailable"}">
            ${url ? `<video muted playsinline controls preload="metadata" data-preview-src="${escape(url)}" aria-label="${escape(skill.title)}参考视频${multipleReferences ? ` 风格 ${referenceIndex + 1}` : ""}"></video><button class="unit-skill-video-play" type="button" aria-label="播放${escape(skill.title)}参考视频"><span aria-hidden="true">▶</span></button>` : `<div class="unit-skill-video-missing"><b>暂无视频</b><span>仍可选择此技能</span></div>`}
            ${url && skill.coverUrl && referenceIndex === 0 ? `<img class="unit-skill-cover" src="${escape(skill.coverUrl)}" alt="${escape(skill.title)}横版画面展示" />` : ""}
            <span class="unit-skill-video-status" data-reference-index="${referenceIndex}" data-reference-count="${Math.max(1, references.length)}">${formatVideoStatus({ chosen, referenceIndex, referenceCount: Math.max(1, references.length), hasUrl: Boolean(url) })}</span>
          </div>
          <div class="unit-skill-video-copy">
            <small>${escape(skillBreadcrumb(skill))}</small>
            <h3>${escape(skill.title)}</h3>
            <p class="unit-skill-video-desc">${escape(summaryCopy)}</p>
            ${styleTabs}
          </div>
          <button class="unit-skill-choose" type="button" data-choose-unit-skill="${escape(skill.id)}"${chosen ? " aria-current=\"true\"" : ""}>${chosen ? "已选择" : "选择这个技能"}</button>
        </article>`);
    }
    grid.innerHTML = cards.join("") || '<div class="unit-skill-picker-empty"><strong>这个分类暂时没有技能</strong><span>请选择左侧其他分类。</span></div>';
    videoObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        prepareVideo(entry.target);
        videoObserver.unobserve(entry.target);
      }
    }, { root: grid, rootMargin: "80px" });
    for (const video of grid.querySelectorAll("video")) {
      primeFirstFrame(video);
      videoObserver.observe(video);
    }
    for (const button of grid.querySelectorAll(".unit-skill-video-play")) {
      button.addEventListener("click", async () => {
        const frame = button.closest(".unit-skill-video-frame");
        const video = frame?.querySelector("video");
        if (!video) return;
        prepareVideo(video);
        if (!video.paused) {
          video.pause();
          return;
        }
        stopVideos(video);
        video.dataset.userStarted = "true";
        try { await video.play(); } catch {}
      });
    }
    for (const tab of grid.querySelectorAll("[data-style-index]")) {
      tab.addEventListener("click", () => {
        const card = tab.closest("[data-skill-card]");
        const skill = skillById.get(String(card?.dataset.skillCard || ""));
        if (!card || !skill) return;
        switchCardReference(card, skill, Number(tab.dataset.styleIndex));
      });
    }
    for (const button of grid.querySelectorAll("[data-choose-unit-skill]")) {
      button.addEventListener("click", () => chooseSkill(button.dataset.chooseUnitSkill));
    }
  }

  function renderDialog() {
    const grouped = categories();
    const current = selectedSkill();
    const categoryNames = [...grouped.keys()];
    if (!grouped.has(activeCategory)) activeCategory = current ? topCategory(current) : categoryNames[0] || "";
    const categorySkills = grouped.get(activeCategory) || [];
    const groupOf = (skill) => {
      const parts = skillBreadcrumb(skill).split(" / ");
      const index = parts.indexOf("句式技能");
      return index >= 0 ? parts[index + 1] || "" : parts.includes("综合编排") ? "综合编排" : "";
    };
    const groups = [...new Set(categorySkills.map(groupOf).filter(Boolean))];
    const optionsKey = JSON.stringify([activeCategory, groups]);
    if (groupSelect.dataset.optionsKey !== optionsKey) {
      groupSelect.replaceChildren(new Option("全部句式", ""), ...groups.map((group) => new Option(group, group)));
      groupSelect.hidden = !groups.length;
      groupSelect.dataset.optionsKey = optionsKey;
    }
    const activeSkills = groupSelect.value ? categorySkills.filter((skill) => groupOf(skill) === groupSelect.value) : categorySkills;
    const videoCount = activeSkills.reduce((count, skill) => count + Math.max(1, referenceRows(skill).length), 0);
    summary.textContent = studioSelection
      ? `已选 ${selectedSkillIds().length} 个技能`
      : current
      ? `当前已选「${current.title}」。可以播放视频比较，也可以直接切换。`
      : "按分类浏览，每个技能都可以直接播放完整参考视频。";
    categoryTitle.textContent = activeCategory || "全部技能";
    categoryCount.textContent = `${activeSkills.length} 个技能 · ${videoCount} 个可播放视频`;
    const categoriesSignature = JSON.stringify(categoryNames.map((category) => [category, grouped.get(category)?.length || 0]));
    if (categoriesSignature !== renderedCategoriesSignature) {
      categoryRoot.innerHTML = categoryNames.map((category) => {
        const rows = grouped.get(category) || [];
        const tailBadge = category === "片尾动画" ? " · 片尾" : "";
        return `<button type="button" class="${category === activeCategory ? "active" : ""}" data-unit-skill-category="${escape(category)}" aria-pressed="${category === activeCategory}"><span>${escape(category)}${tailBadge}</span><b>${rows.length}</b></button>`;
      }).join("") || '<span class="unit-skill-categories-empty">尚未读取到技能分类</span>';
      for (const button of categoryRoot.querySelectorAll("[data-unit-skill-category]")) {
        button.addEventListener("click", () => {
          activeCategory = button.dataset.unitSkillCategory;
          renderDialog();
        });
      }
      renderedCategoriesSignature = categoriesSignature;
    }
    for (const button of categoryRoot.querySelectorAll("[data-unit-skill-category]")) {
      const active = button.dataset.unitSkillCategory === activeCategory;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    const nextCardsSignature = cardsSignature(activeSkills);
    if (renderedCategory !== activeCategory || renderedCardsSignature !== nextCardsSignature) {
      renderCards(activeSkills);
      renderedCategory = activeCategory;
      renderedCardsSignature = nextCardsSignature;
    }
    updateSelectionState();
  }

  function sync() {
    const workflow = currentWorkflow();
    const skill = selectedSkill();
    const id = selectedSkillId();
    const title = String(skill?.title || (workflow.skillId === id ? workflow.title : "") || select.selectedOptions[0]?.textContent || "").trim();
    const hasSelection = Boolean(id && title && !/请选择/.test(title));
    trigger.disabled = select.disabled;
    card?.classList.toggle("picker-disabled", select.disabled);
    trigger.classList.toggle("has-selection", hasSelection);
    trigger.querySelector("strong").textContent = hasSelection ? title : "选择一个风格模板";
    trigger.setAttribute("aria-label", hasSelection ? `当前风格模板：${title}；点击重新选择` : "选择当前单元风格模板");
    if (!layer.hidden && (studioSelection ? studioUnitKey !== currentUnitKey() : select.disabled)) close();
    else if (!layer.hidden) renderDialog();
  }

  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    queueMicrotask(() => {
      syncQueued = false;
      sync();
    });
  }

  function open({ immediate = false } = {}) {
    if (select.disabled || !skillRows().length) return;
    clearTimeout(videoReleaseTimer);
    studioSelection = immediate;
    grid.setAttribute("aria-multiselectable", String(studioSelection));
    studioUnitKey = immediate ? currentUnitKey() : "";
    lastFocused = document.activeElement;
    activeCategory = selectedSkill() ? topCategory(selectedSkill()) : "";
    renderDialog();
    layer.hidden = false;
    document.body.classList.add("unit-skill-picker-open");
    trigger.setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => closeButton.focus({ preventScroll: true }));
  }

  function close() {
    if (layer.hidden) return;
    stopVideos();
    // Keep the bounded current category warm for quick reopen, then release it.
    videoReleaseTimer = setTimeout(() => {
      videoObserver?.disconnect();
      for (const video of grid.querySelectorAll("video")) {
        video.removeAttribute("src");
        try { video.load(); } catch {}
      }
      renderedCategory = "";
      renderedCardsSignature = "";
    }, 60_000);
    layer.hidden = true;
    document.body.classList.remove("unit-skill-picker-open");
    trigger.setAttribute("aria-expanded", "false");
    const focusTarget = lastFocused?.isConnected && lastFocused !== document.body ? lastFocused : trigger;
    focusTarget?.focus({ preventScroll: true });
    lastFocused = null;
    studioSelection = false;
    studioUnitKey = "";
  }

  trigger.addEventListener("click", open);
  card?.addEventListener("click", (event) => {
    if (event.target.closest(".unit-picker-trigger") || event.target.closest("select")) return;
    open();
  });
  closeButton.addEventListener("click", close);
  layer.addEventListener("mousedown", (event) => { if (event.target === layer) close(); });
  layer.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...dialog.querySelectorAll('button:not(:disabled), video[controls], [tabindex]:not([tabindex="-1"])')]
      .filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  select.addEventListener("change", sync);
  select.addEventListener("unit-skill-picker:sync", sync);
  new MutationObserver(queueSync).observe(select, { attributes: true, childList: true, subtree: true });
  window.unitSkillPicker = { open, close, sync, render: renderDialog,
    hasSkills: () => Boolean(skillRows().length),
    canOpen: () => !select.disabled && Boolean(skillRows().length),
    isOpen: () => !layer.hidden,
    selectedSkills: () => selectedSkillIds().flatMap((id) => {
      const skill = skillRows().find((entry) => String(entry.id) === id);
      if (!skill) return [];
      const references = referenceRows(skill);
      const reference = references[activeReferenceIndex(skill, references)];
      return [{ id, title: skill.title, breadcrumb: skillBreadcrumb(skill), videoUrl: previewUrl(reference), referenceName: reference?.name || "" }];
    }),
  };
  sync();
})();
