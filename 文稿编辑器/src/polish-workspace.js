'use strict';

(function registerPolishWorkspaceGlobal() {
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  function splitParagraphs(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean);
  }

  function formatShortTime(isoString) {
    const date = isoString ? new Date(isoString) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function createPolishWorkspace(deps) {
    const {
      callApi,
      getProject,
      getEditorText,
      replaceEditorText,
      insertTextAtCursor,
      getCopies,
      setCopies,
      openModal,
      closeModal,
      switchToCopiesSidebar,
      renderSidebar,
      notify,
      isBusy,
      setBusy,
    } = deps;

    const local = {
      allReferences: [],
      authors: [],
      selectedIds: new Set(),
      previewId: '',
      previewCache: new Map(),
      searchQuery: '',
      authorFilter: 'all',
      quickAddOpen: false,
      lastResult: null,
      lastResultProjectId: '',
      resultTab: 'manuscript', // 'manuscript' | 'coach' | 'structure'
      activeCopyIdByProject: new Map(),
      sidebarSubTab: 'text', // 'text' | 'coach' | 'structure'
      polishingInFlight: false,
    };

    const byId = (id) => document.getElementById(id);

    async function copyToClipboard(text, successLabel = '已复制到剪贴板') {
      const value = String(text || '');
      if (!value) return;
      try {
        await navigator.clipboard.writeText(value);
        notify(successLabel, 'success');
      } catch {
        const area = document.createElement('textarea');
        area.value = value;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
        notify(successLabel, 'success');
      }
    }

    function filteredReferences() {
      const q = local.searchQuery.trim().toLocaleLowerCase('zh-CN');
      return local.allReferences.filter((item) => {
        if (local.authorFilter === '__pinned__' && !item.alwaysInclude) return false;
        if (local.authorFilter === '__selected__' && !local.selectedIds.has(item.id)) return false;
        if (
          local.authorFilter !== 'all'
          && local.authorFilter !== '__pinned__'
          && local.authorFilter !== '__selected__'
          && item.author !== local.authorFilter
        ) {
          return false;
        }
        if (!q) return true;
        return (
          item.title.toLocaleLowerCase('zh-CN').includes(q)
          || item.author.toLocaleLowerCase('zh-CN').includes(q)
          || item.styleSummary.toLocaleLowerCase('zh-CN').includes(q)
          || item.openingPreview.toLocaleLowerCase('zh-CN').includes(q)
          || (item.tags || []).some((t) => t.toLocaleLowerCase('zh-CN').includes(q))
        );
      });
    }

    async function refreshReferenceLibrary({ resetSelectionToPinned = false } = {}) {
      const res = await callApi('listPolishReferences', {});
      local.allReferences = Array.isArray(res?.articles) ? res.articles : [];
      local.authors = Array.isArray(res?.authors) ? res.authors : [];

      const validIdSet = new Set(local.allReferences.map((a) => a.id));
      if (resetSelectionToPinned) {
        local.selectedIds = new Set(
          local.allReferences.filter((a) => a.alwaysInclude).map((a) => a.id),
        );
      } else {
        // Keep existing valid selections and ensure newly pinned ones are selected
        for (const id of [...local.selectedIds]) {
          if (!validIdSet.has(id)) local.selectedIds.delete(id);
        }
      }

      if (local.previewId && !validIdSet.has(local.previewId)) {
        local.previewId = '';
      }
      if (!local.previewId && local.allReferences.length > 0) {
        const firstSelected = local.allReferences.find((a) => local.selectedIds.has(a.id));
        const target = firstSelected || local.allReferences[0];
        if (target) selectPreviewArticle(target.id);
      }

      renderSetupModalContents();
    }

    async function selectPreviewArticle(id) {
      local.previewId = id;
      renderReferenceCards();
      const previewBody = byId('polishRefPreviewBody');
      const previewTitle = byId('polishRefPreviewTitle');
      if (!id) {
        if (previewTitle) previewTitle.textContent = '参考文稿全文预览';
        if (previewBody) {
          previewBody.innerHTML = '<div class="polish-preview-empty">点击左侧任意参考文稿卡片，可在此预览百万博主原文与行文风格要点。</div>';
        }
        return;
      }

      let detail = local.previewCache.get(id);
      if (!detail) {
        if (previewBody) {
          previewBody.innerHTML = '<div class="polish-preview-empty">正在读取参考文稿正文……</div>';
        }
        try {
          detail = await callApi('getPolishReference', { id });
          if (detail) local.previewCache.set(id, detail);
        } catch (error) {
          if (previewBody) {
            previewBody.innerHTML = `<div class="polish-preview-empty">读取失败：${escapeHtml(error?.message || error)}</div>`;
          }
          return;
        }
      }
      if (local.previewId !== id || !detail) return;
      if (previewTitle) {
        previewTitle.textContent = `${detail.title}（${detail.wordCount} 字）`;
      }
      if (previewBody) {
        previewBody.textContent = detail.text || '';
        previewBody.scrollTop = 0;
      }
    }

    function renderAuthorFilterBar() {
      const container = byId('polishAuthorFilters');
      if (!container) return;
      const pinnedCount = local.allReferences.filter((a) => a.alwaysInclude).length;
      const selectedCount = local.selectedIds.size;
      const chips = [
        { key: 'all', label: `全部文稿 (${local.allReferences.length})` },
        { key: '__pinned__', label: `★ 每次必选 (${pinnedCount})` },
        { key: '__selected__', label: `本次已勾选 (${selectedCount})` },
        ...local.authors.map((author) => ({
          key: author,
          label: `${author} (${local.allReferences.filter((a) => a.author === author).length})`,
        })),
      ];
      container.innerHTML = chips.map((chip) => `
        <button
          type="button"
          class="polish-filter-chip ${local.authorFilter === chip.key ? 'is-active' : ''}"
          data-polish-author-filter="${escapeHtml(chip.key)}"
        >${escapeHtml(chip.label)}</button>
      `).join('');
    }

    function renderReferenceCards() {
      const listEl = byId('polishRefList');
      const statsEl = byId('polishRefStatsSummary');
      const footerHintEl = byId('polishFooterSelectionHint');
      const pinnedCount = local.allReferences.filter((a) => a.alwaysInclude).length;
      const selectedCount = local.selectedIds.size;

      if (statsEl) {
        statsEl.innerHTML = `库内存有 <strong>${local.allReferences.length}</strong> 篇 · 本次已选 <strong>${selectedCount}</strong> 篇（常驻必选 ${pinnedCount} 篇）`;
      }
      if (footerHintEl) {
        footerHintEl.innerHTML = selectedCount > 0
          ? `本次仅发送已勾选的 <strong>${selectedCount}</strong> 篇参考文稿 + 内置百万博主行文规则（未勾选的 ${Math.max(0, local.allReferences.length - selectedCount)} 篇不会发送给大模型）`
          : '当前未勾选具体参考文稿，将直接按内置沉淀的<strong>百万博主四大黄金行文引擎</strong>润色与辅导';
      }

      if (!listEl) return;
      const items = filteredReferences();
      if (!items.length) {
        listEl.innerHTML = `<div class="polish-preview-empty">没有匹配的参考文稿。<br>可点击上方「导入本地文稿」或「粘贴收藏新文稿」存入文稿库。</div>`;
        return;
      }

      listEl.innerHTML = items.map((article) => {
        const checked = local.selectedIds.has(article.id);
        const previewing = local.previewId === article.id;
        return `
          <article
            class="polish-ref-card ${checked ? 'is-selected' : ''} ${previewing ? 'is-previewing' : ''}"
            data-polish-ref-card="${escapeHtml(article.id)}"
          >
            <div class="polish-ref-card__top">
              <label class="polish-ref-card__check-title" data-stop-card-preview="true">
                <input
                  type="checkbox"
                  data-toggle-ref-select="${escapeHtml(article.id)}"
                  ${checked ? 'checked' : ''}
                >
                <span class="polish-ref-card__title">${escapeHtml(article.title)}</span>
              </label>
              <button
                type="button"
                class="polish-ref-card__pin ${article.alwaysInclude ? 'is-pinned' : ''}"
                data-toggle-ref-pin="${escapeHtml(article.id)}"
                title="${article.alwaysInclude ? '已设为每次新建文稿润色时自动必选模仿，点击可取消常驻' : '设为每次必选模仿：以后每篇新文稿打开润色都会自动勾选这篇'}"
              >${article.alwaysInclude ? '★ 每次必选' : '☆ 设为必选'}</button>
            </div>
            <div class="polish-ref-card__meta">
              <span class="polish-author-pill">${escapeHtml(article.author)}</span>
              <span>${article.wordCount} 字</span>
              ${(article.tags || []).slice(0, 4).map((tag) => `<span class="polish-tag-pill">${escapeHtml(tag)}</span>`).join('')}
            </div>
            ${article.styleSummary ? `<p class="polish-ref-card__summary">${escapeHtml(article.styleSummary)}</p>` : ''}
            <div class="polish-ref-card__bottom">
              <button type="button" class="polish-ref-card__delete" data-delete-ref="${escapeHtml(article.id)}" title="从参考文稿库移除">移除</button>
            </div>
          </article>
        `;
      }).join('');
    }

    function renderSetupModalContents() {
      const drawer = byId('polishQuickAddDrawer');
      if (drawer) drawer.hidden = !local.quickAddOpen;
      renderAuthorFilterBar();
      renderReferenceCards();
    }

    async function openSetupModal() {
      const project = getProject();
      if (!project?.id) return notify('请先选择或新建一个文稿项目', 'error');
      const text = getEditorText();
      if (!text.trim()) return notify('文稿内容为空，请先写下你想表达的内容再润色', 'error');
      if (local.polishingInFlight || isBusy()) return;

      openModal(byId('polishSetupModal'));
      try {
        await refreshReferenceLibrary({ resetSelectionToPinned: true });
      } catch (error) {
        notify(`加载参考文稿库失败：${error?.message || error}`, 'error');
      }
    }

    async function handleNativeImportFiles() {
      try {
        const res = await callApi('importPolishReferenceDialog', {});
        if (!res || res.canceled) return;
        const addedCount = Array.isArray(res.added) ? res.added.length : 0;
        const dupCount = Array.isArray(res.skippedDuplicates) ? res.skippedDuplicates.length : 0;
        local.allReferences = Array.isArray(res.articles) ? res.articles : local.allReferences;
        local.authors = Array.isArray(res.authors) ? res.authors : local.authors;
        // 默认自动勾选刚刚新导入的文稿，方便本次直接使用
        for (const item of res.added || []) {
          local.selectedIds.add(item.id);
        }
        if (res.added?.[0]?.id) selectPreviewArticle(res.added[0].id);
        renderSetupModalContents();
        notify(
          `已导入 ${addedCount} 篇参考文稿到长期文稿库${dupCount ? `（跳过 ${dupCount} 篇重复文稿）` : ''}`,
          'success',
        );
      } catch (error) {
        notify(`导入参考文稿失败：${error?.message || error}`, 'error');
      }
    }

    async function handleQuickAddSave() {
      const titleInput = byId('polishQuickTitle');
      const authorInput = byId('polishQuickAuthor');
      const tagsInput = byId('polishQuickTags');
      const pinnedInput = byId('polishQuickAlwaysInclude');
      const textInput = byId('polishQuickText');

      const text = String(textInput?.value || '').trim();
      if (!text) return notify('请粘贴参考文稿正文内容', 'error');

      try {
        const res = await callApi('addPolishReferences', {
          articles: [{
            title: String(titleInput?.value || '').trim(),
            author: String(authorInput?.value || '').trim() || '自定义收藏',
            tags: String(tagsInput?.value || '').trim(),
            alwaysInclude: Boolean(pinnedInput?.checked),
            text,
          }],
        });
        local.allReferences = Array.isArray(res.articles) ? res.articles : local.allReferences;
        local.authors = Array.isArray(res.authors) ? res.authors : local.authors;
        for (const added of res.added || []) {
          local.selectedIds.add(added.id);
        }
        for (const dup of res.skippedDuplicates || []) {
          local.selectedIds.add(dup.id);
        }
        if (titleInput) titleInput.value = '';
        if (authorInput) authorInput.value = '';
        if (tagsInput) tagsInput.value = '';
        if (pinnedInput) pinnedInput.checked = false;
        if (textInput) textInput.value = '';
        local.quickAddOpen = false;
        if (res.added?.[0]?.id) selectPreviewArticle(res.added[0].id);
        renderSetupModalContents();
        notify(
          res.added?.length ? `已永久存入参考文稿库并勾选：《${res.added[0].title}》` : '该文稿已在参考文稿库中，已为你自动勾选',
          'success',
        );
      } catch (error) {
        notify(`保存参考文稿失败：${error?.message || error}`, 'error');
      }
    }

    async function toggleAlwaysInclude(id) {
      const target = local.allReferences.find((a) => a.id === id);
      if (!target) return;
      const nextValue = !target.alwaysInclude;
      try {
        const res = await callApi('updatePolishReference', {
          id,
          patch: { alwaysInclude: nextValue },
        });
        local.allReferences = Array.isArray(res?.articles) ? res.articles : local.allReferences;
        local.authors = Array.isArray(res?.authors) ? res.authors : local.authors;
        if (nextValue) {
          local.selectedIds.add(id);
        }
        renderSetupModalContents();
        notify(
          nextValue
            ? `已设为「每次必选模仿」：《${target.title}》，未来新建文稿打开润色会自动勾选`
            : `已取消「每次必选模仿」：《${target.title}》`,
          'success',
        );
      } catch (error) {
        notify(`更新必选状态失败：${error?.message || error}`, 'error');
      }
    }

    async function deleteReferenceArticle(id) {
      const target = local.allReferences.find((a) => a.id === id);
      if (!target) return;
      if (!window.confirm(`确定从参考文稿库移除《${target.title}》吗？`)) return;
      try {
        const res = await callApi('deletePolishReference', { id });
        local.allReferences = Array.isArray(res?.articles) ? res.articles : [];
        local.authors = Array.isArray(res?.authors) ? res.authors : [];
        local.selectedIds.delete(id);
        local.previewCache.delete(id);
        if (local.previewId === id) {
          local.previewId = '';
          if (local.allReferences[0]) selectPreviewArticle(local.allReferences[0].id);
          else selectPreviewArticle('');
        }
        renderSetupModalContents();
        notify(`已移除《${target.title}》`, 'info');
      } catch (error) {
        notify(`移除失败：${error?.message || error}`, 'error');
      }
    }

    async function submitPolishRun(event) {
      event?.preventDefault();
      if (local.polishingInFlight || isBusy()) return;
      const project = getProject();
      if (!project?.id) return notify('请先选择文稿项目', 'error');
      const text = getEditorText();
      if (!text.trim()) return notify('文稿内容为空，无法润色', 'error');

      const instruction = String(byId('polishInstruction')?.value || '').trim();
      const selectedReferenceIds = [...local.selectedIds];
      const polishBtn = byId('polishButton');
      const startBtn = byId('startPolishButton');

      local.polishingInFlight = true;
      setBusy(true);
      if (polishBtn) polishBtn.textContent = '润色中…';
      if (startBtn) {
        startBtn.disabled = true;
        startBtn.textContent = '正在结构化润色与生成辅导案例…';
      }
      closeModal(byId('polishSetupModal'));

      try {
        const result = await callApi('polishText', {
          projectId: project.id,
          text,
          selectedReferenceIds,
          instruction,
        });
        if (getProject()?.id !== project.id) return;
        local.lastResult = {
          ...result,
          instruction,
        };
        local.lastResultProjectId = project.id;
        local.resultTab = 'manuscript';
        renderResultModal();
        openModal(byId('polishResultModal'));
      } catch (error) {
        notify(`润色失败：${error?.message || error}`, 'error');
      } finally {
        local.polishingInFlight = false;
        setBusy(false);
        if (polishBtn) polishBtn.textContent = '润色';
        if (startBtn) {
          startBtn.disabled = false;
          startBtn.textContent = '开始结构化润色与辅导';
        }
      }
    }

    function renderCoachCardsHtml(expansionGuides) {
      const guides = Array.isArray(expansionGuides) ? expansionGuides : [];
      if (!guides.length) {
        return '<div class="polish-preview-empty">当前文稿表达结构已经非常完整，暂无额外需要补充的拓展方向。</div>';
      }
      return `<div class="polish-coach-list">${guides.map((guide, idx) => `
        <article class="polish-coach-card">
          <header class="polish-coach-card__header">
            <h3>拓展方向 ${idx + 1}：${escapeHtml(guide.title)}</h3>
            ${guide.suggestedPosition ? `<span class="polish-position-badge">建议位置：${escapeHtml(guide.suggestedPosition)}</span>` : ''}
          </header>

          <div class="polish-coach-meta-grid">
            ${guide.whyExpand ? `<div class="polish-coach-meta-item"><strong>为什么值得往这个方向拓展</strong>${escapeHtml(guide.whyExpand)}</div>` : ''}
            ${guide.writingMethod ? `<div class="polish-coach-meta-item"><strong>百万博主编写方法与钩子技巧</strong>${escapeHtml(guide.writingMethod)}</div>` : ''}
          </div>

          ${guide.referenceExcerpt && (guide.referenceExcerpt.quote || guide.referenceExcerpt.techniqueNote) ? `
            <div class="polish-blogger-excerpt">
              <div class="polish-blogger-excerpt__head">
                📖 百万博主原文特定段落示范${guide.referenceExcerpt.sourceName ? ` · 《${escapeHtml(guide.referenceExcerpt.sourceName)}》` : ''}${guide.referenceExcerpt.sectionLabel ? `（${escapeHtml(guide.referenceExcerpt.sectionLabel)}）` : ''}
              </div>
              ${guide.referenceExcerpt.quote ? `<blockquote>${escapeHtml(guide.referenceExcerpt.quote)}</blockquote>` : ''}
              ${guide.referenceExcerpt.techniqueNote ? `<p class="polish-blogger-excerpt__note"><strong>手法拆解：</strong>${escapeHtml(guide.referenceExcerpt.techniqueNote)}</p>` : ''}
            </div>
          ` : ''}

          <div class="polish-ai-example">
            <div class="polish-ai-example__head">
              <strong>✨ AI 结合你这篇文稿主题写出的实现案例</strong>
              <div class="polish-paragraph-card__actions">
                <button type="button" class="polish-link-btn" data-copy-ai-example="${idx}">复制案例</button>
                <button type="button" class="polish-link-btn" data-insert-ai-example="${idx}">插入左侧文稿光标处</button>
              </div>
            </div>
            <p class="polish-ai-example__text">${escapeHtml(guide.aiImplementationExample)}</p>
          </div>
        </article>
      `).join('')}</div>`;
    }

    function renderStructureHtml(data) {
      const adjustments = Array.isArray(data?.paragraphAdjustments) ? data.paragraphAdjustments : [];
      const borrowings = Array.isArray(data?.borrowings) ? data.borrowings : [];
      return `
        <div class="polish-structure-list">
          ${data?.restructureSummary ? `
            <div class="polish-coach-card">
              <div class="polish-coach-card__header"><h3>整体行文结构与先后次序重构说明</h3></div>
              <p class="polish-ai-example__text">${escapeHtml(data.restructureSummary)}</p>
            </div>
          ` : ''}

          ${adjustments.length ? `
            <div class="polish-coach-card">
              <div class="polish-coach-card__header"><h3>段落次序与留存钩子改造明细（${adjustments.length} 处）</h3></div>
              <div class="polish-coach-meta-grid">
                ${adjustments.map((adj) => `
                  <div class="polish-coach-meta-item">
                    <strong>${escapeHtml(adj.stage || '结构优化')}</strong>
                    <div>${escapeHtml(adj.changeDetail)}</div>
                    ${adj.narrativePurpose ? `<div style="margin-top:4px;color:#b84514;">钩子作用：${escapeHtml(adj.narrativePurpose)}</div>` : ''}
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          ${borrowings.length ? `
            <div class="polish-coach-card">
              <div class="polish-coach-card__header"><h3>所选百万博主文稿借鉴溯源（${borrowings.length} 处真实原句映射）</h3></div>
              ${borrowings.map((b) => `
                <div class="polish-blogger-excerpt">
                  <div class="polish-blogger-excerpt__head">《${escapeHtml(b.name)}》 · ${escapeHtml(b.section)}</div>
                  ${b.quote ? `<blockquote>${escapeHtml(b.quote)}</blockquote>` : ''}
                  <p class="polish-blogger-excerpt__note"><strong>提取手法：</strong>${escapeHtml(b.technique)}${b.appliedTo ? `<br><strong>迁移到本文：</strong>${escapeHtml(b.appliedTo)}` : ''}</p>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderResultModal() {
      const result = local.lastResult;
      if (!result) return;
      const subEl = byId('polishResultSubtitle');
      const tabsEl = byId('polishResultTabs');
      const bodyEl = byId('polishResultBody');

      if (subEl) {
        const refsText = result.referenceNames?.length
          ? `本次模仿风格：${result.referenceNames.join('、')}`
          : '本次采用：内置百万博主四大黄金行文引擎';
        subEl.textContent = `${refsText} · 核心表达与你的原稿高度统一，你可以直接「完全替换原文」，或「存为副本」放到右侧任务与成品窗口一边看一边改。`;
      }

      const coachCount = Array.isArray(result.expansionGuides) ? result.expansionGuides.length : 0;
      const structCount = (result.paragraphAdjustments?.length || 0) + (result.borrowings?.length || 0);
      if (tabsEl) {
        tabsEl.innerHTML = `
          <button type="button" class="polish-result-tab ${local.resultTab === 'manuscript' ? 'is-active' : ''}" data-result-tab="manuscript">
            完全润色成稿与原文对照
          </button>
          <button type="button" class="polish-result-tab ${local.resultTab === 'coach' ? 'is-active' : ''}" data-result-tab="coach">
            可拓展方向与写作辅导<span class="polish-result-tab__badge">${coachCount}</span>
          </button>
          <button type="button" class="polish-result-tab ${local.resultTab === 'structure' ? 'is-active' : ''}" data-result-tab="structure">
            结构重排与借鉴溯源<span class="polish-result-tab__badge">${structCount}</span>
          </button>
        `;
      }

      if (!bodyEl) return;
      if (local.resultTab === 'coach') {
        bodyEl.innerHTML = renderCoachCardsHtml(result.expansionGuides);
        return;
      }
      if (local.resultTab === 'structure') {
        bodyEl.innerHTML = renderStructureHtml(result);
        return;
      }

      const paragraphs = splitParagraphs(result.polishedText);
      bodyEl.innerHTML = `
        ${result.headlineHookNote ? `
          <div class="polish-hook-callout">
            <strong>叙事主线与开篇钩子设计：</strong>${escapeHtml(result.headlineHookNote)}
            ${coachCount > 0 ? `<span style="margin-left:10px;">（另诊断出 <strong>${coachCount}</strong> 个可拓展高爆点方向，点击上方「可拓展方向与写作辅导」即可查看博主原段与 AI 写出的实现案例）</span>` : ''}
          </div>
        ` : ''}
        <div class="polish-side-by-side">
          <section class="polish-manuscript-column">
            <header class="polish-column-header">
              <h3>你的当前原稿（${result.originalText.length} 字）</h3>
            </header>
            <div class="polish-manuscript-text">${escapeHtml(result.originalText)}</div>
          </section>
          <section class="polish-manuscript-column polish-manuscript-column--polished">
            <header class="polish-column-header">
              <h3>百万博主级完整润色成稿（${result.polishedText.length} 字）</h3>
              <button type="button" class="polish-link-btn" data-copy-full-polished="true">复制润色全文</button>
            </header>
            <div class="polish-paragraph-list">
              ${paragraphs.map((para, idx) => `
                <div class="polish-paragraph-card">
                  <div class="polish-paragraph-card__head">
                    <span>第 ${idx + 1} 段</span>
                    <div class="polish-paragraph-card__actions">
                      <button type="button" class="polish-link-btn" data-copy-result-para="${idx}">复制此段</button>
                      <button type="button" class="polish-link-btn" data-insert-result-para="${idx}">插入左侧光标处</button>
                    </div>
                  </div>
                  <p class="polish-paragraph-card__text">${escapeHtml(para)}</p>
                </div>
              `).join('')}
            </div>
          </section>
        </div>
      `;
    }

    async function handleSaveResultAsCopy() {
      const result = local.lastResult;
      const project = getProject();
      if (!result || !project?.id) return;
      const btn = byId('savePolishAsCopyButton');
      if (btn) btn.disabled = true;
      try {
        const saved = await callApi('savePolishCopy', {
          projectId: project.id,
          ...result,
        });
        if (Array.isArray(saved?.copies)) {
          setCopies(saved.copies);
        }
        if (saved?.copy?.id) {
          local.activeCopyIdByProject.set(project.id, saved.copy.id);
        }
        local.sidebarSubTab = 'text';
        closeModal(byId('polishResultModal'));
        switchToCopiesSidebar();
        notify('已存为润色副本并固定到右侧「任务与成品 · 副本」，可一边对照查看一边修改左侧文稿！', 'success');
      } catch (error) {
        notify(`保存润色副本失败：${error?.message || error}`, 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function handleReplaceOriginalWithResult() {
      const result = local.lastResult;
      const project = getProject();
      if (!result || !project?.id) return;
      // 同时自动存一份副本到右侧「任务与成品 · 副本」，确保不仅替换了原文，连同本次的拓展写作辅导案例也能在右侧随时查阅！
      try {
        const saved = await callApi('savePolishCopy', {
          projectId: project.id,
          ...result,
        });
        if (Array.isArray(saved?.copies)) setCopies(saved.copies);
        if (saved?.copy?.id) local.activeCopyIdByProject.set(project.id, saved.copy.id);
      } catch {
        // 即使副本备份异常也不阻断用户替换原文
      }
      await replaceEditorText(result.polishedText);
      closeModal(byId('polishResultModal'));
      renderSidebar();
      notify('已用润色成稿完全替换左侧原文（同时已在右侧「副本」保留本次润色与拓展辅导记录）', 'success');
    }

    function activeCopyForCurrentProject() {
      const project = getProject();
      const copies = getCopies();
      if (!project?.id || !copies.length) return null;
      const wantedId = local.activeCopyIdByProject.get(project.id);
      const found = copies.find((c) => c.id === wantedId) || copies[0];
      if (found) local.activeCopyIdByProject.set(project.id, found.id);
      return found;
    }

    function renderCopiesSidebar(container) {
      if (!container) return;
      const project = getProject();
      if (!project?.id) {
        container.innerHTML = `
          <div class="unit-empty">
            <div class="unit-empty__mark">副</div>
            <strong>请先选择文稿项目</strong>
            <p>选择文稿并运行「润色」后，保存的润色成稿与拓展辅导案例会储存在这里。</p>
          </div>
        `;
        return;
      }

      const copies = getCopies();
      if (!copies.length) {
        container.innerHTML = `
          <div class="unit-empty">
            <div class="unit-empty__mark">副</div>
            <strong>当前项目还没有润色副本</strong>
            <p>点击顶部工具栏「润色」，从参考文稿库挑选百万博主风格生成完整润色稿后，点击「存为副本」即可固定在此处一边对照查看、一边编辑左侧原文。</p>
            <div style="margin-top:12px;">
              <button type="button" class="button button--primary" data-sidebar-open-polish="true">打开文稿润色</button>
            </div>
          </div>
        `;
        return;
      }

      const currentCopy = activeCopyForCurrentProject();
      const paragraphs = splitParagraphs(currentCopy.polishedText);
      const coachCount = Array.isArray(currentCopy.expansionGuides) ? currentCopy.expansionGuides.length : 0;

      let subContentHtml = '';
      if (local.sidebarSubTab === 'coach') {
        subContentHtml = renderCoachCardsHtml(currentCopy.expansionGuides);
      } else if (local.sidebarSubTab === 'structure') {
        subContentHtml = renderStructureHtml(currentCopy);
      } else {
        subContentHtml = `
          ${currentCopy.headlineHookNote ? `<div class="polish-copy-meta-note"><strong>主线钩子：</strong>${escapeHtml(currentCopy.headlineHookNote)}</div>` : ''}
          <div>
            ${paragraphs.map((para, idx) => `
              <article class="polish-sidebar-para-card">
                <div class="polish-sidebar-para-head">
                  <span>润色稿 · 第 ${idx + 1} 段</span>
                  <div class="polish-paragraph-card__actions">
                    <button type="button" class="polish-link-btn" data-sidebar-copy-para="${idx}">复制</button>
                    <button type="button" class="polish-link-btn" data-sidebar-insert-para="${idx}">插入左侧光标处</button>
                  </div>
                </div>
                <p class="polish-sidebar-para-body">${escapeHtml(para)}</p>
              </article>
            `).join('')}
          </div>
        `;
      }

      container.innerHTML = `
        <div class="polish-copies-sidebar">
          <div class="polish-copies-toolbar">
            <div class="polish-copies-select-row">
              <select id="polishSidebarCopySelect" aria-label="选择要查看的润色副本">
                ${copies.map((c) => `
                  <option value="${escapeHtml(c.id)}" ${c.id === currentCopy.id ? 'selected' : ''}>
                    ${escapeHtml(c.title)}（${formatShortTime(c.createdAt)}）
                  </option>
                `).join('')}
              </select>
              <button type="button" class="polish-link-btn" data-sidebar-open-polish="true" title="重新打开文稿润色">＋ 新润色</button>
            </div>
            <div class="polish-copies-actions-row">
              <button type="button" class="polish-link-btn" data-sidebar-copy-all="true">复制整篇副本</button>
              <button type="button" class="polish-link-btn" data-sidebar-replace-editor="true">用此副本完全替换左侧原文</button>
              ${currentCopy.markdownFilePath ? `<button type="button" class="polish-link-btn" data-open-path="${escapeHtml(currentCopy.markdownFilePath)}">打开 Markdown 文件</button>` : ''}
              <button type="button" class="polish-link-btn" style="color:#a1423b;" data-sidebar-delete-copy="${escapeHtml(currentCopy.id)}">删除副本</button>
            </div>
          </div>

          <div class="polish-copies-subtabs" role="tablist">
            <button type="button" class="${local.sidebarSubTab === 'text' ? 'is-active' : ''}" data-sidebar-copy-subtab="text">
              润色全文 (${paragraphs.length}段)
            </button>
            <button type="button" class="${local.sidebarSubTab === 'coach' ? 'is-active' : ''}" data-sidebar-copy-subtab="coach">
              拓展辅导案例 (${coachCount})
            </button>
            <button type="button" class="${local.sidebarSubTab === 'structure' ? 'is-active' : ''}" data-sidebar-copy-subtab="structure">
              重构与借鉴
            </button>
          </div>

          ${subContentHtml}
        </div>
      `;
    }

    function bindModalAndSidebarEvents() {
      const setupModal = byId('polishSetupModal');
      const resultModal = byId('polishResultModal');
      const sidebarList = byId('unitTaskList');

      byId('polishImportFilesBtn')?.addEventListener('click', handleNativeImportFiles);
      byId('polishToggleQuickAddBtn')?.addEventListener('click', () => {
        local.quickAddOpen = !local.quickAddOpen;
        renderSetupModalContents();
      });
      byId('polishCancelQuickAddBtn')?.addEventListener('click', () => {
        local.quickAddOpen = false;
        renderSetupModalContents();
      });
      byId('polishConfirmQuickAddBtn')?.addEventListener('click', handleQuickAddSave);

      byId('polishSearchRefsInput')?.addEventListener('input', (e) => {
        local.searchQuery = String(e.target.value || '');
        renderReferenceCards();
      });

      byId('polishSelectVisibleRefsBtn')?.addEventListener('click', () => {
        for (const item of filteredReferences()) local.selectedIds.add(item.id);
        renderSetupModalContents();
      });

      byId('polishClearNonPinnedRefsBtn')?.addEventListener('click', () => {
        local.selectedIds = new Set(
          local.allReferences.filter((a) => a.alwaysInclude).map((a) => a.id),
        );
        renderSetupModalContents();
      });

      setupModal?.addEventListener('click', (event) => {
        const filterBtn = event.target.closest('[data-polish-author-filter]');
        if (filterBtn) {
          local.authorFilter = filterBtn.dataset.polishAuthorFilter;
          renderSetupModalContents();
          return;
        }
        const pinBtn = event.target.closest('[data-toggle-ref-pin]');
        if (pinBtn) {
          event.stopPropagation();
          toggleAlwaysInclude(pinBtn.dataset.toggleRefPin);
          return;
        }
        const delBtn = event.target.closest('[data-delete-ref]');
        if (delBtn) {
          event.stopPropagation();
          deleteReferenceArticle(delBtn.dataset.deleteRef);
          return;
        }
        if (event.target.closest('[data-stop-card-preview]')) return;
        const card = event.target.closest('[data-polish-ref-card]');
        if (card) {
          selectPreviewArticle(card.dataset.polishRefCard);
        }
      });

      setupModal?.addEventListener('change', (event) => {
        const checkbox = event.target.closest('[data-toggle-ref-select]');
        if (!checkbox) return;
        const id = checkbox.dataset.toggleRefSelect;
        if (checkbox.checked) local.selectedIds.add(id);
        else local.selectedIds.delete(id);
        selectPreviewArticle(id);
        renderAuthorFilterBar();
        renderReferenceCards();
      });

      byId('polishSetupForm')?.addEventListener('submit', submitPolishRun);

      // 结果弹窗事件
      byId('savePolishAsCopyButton')?.addEventListener('click', handleSaveResultAsCopy);
      byId('replaceOriginalWithPolishButton')?.addEventListener('click', handleReplaceOriginalWithResult);

      resultModal?.addEventListener('click', (event) => {
        const tabBtn = event.target.closest('[data-result-tab]');
        if (tabBtn) {
          local.resultTab = tabBtn.dataset.resultTab;
          renderResultModal();
          return;
        }
        if (event.target.closest('[data-copy-full-polished]')) {
          copyToClipboard(local.lastResult?.polishedText, '已复制完整润色成稿');
          return;
        }
        const copyParaBtn = event.target.closest('[data-copy-result-para]');
        if (copyParaBtn && local.lastResult) {
          const paras = splitParagraphs(local.lastResult.polishedText);
          const para = paras[Number(copyParaBtn.dataset.copyResultPara)];
          if (para) copyToClipboard(para, '已复制该润色段落');
          return;
        }
        const insertParaBtn = event.target.closest('[data-insert-result-para]');
        if (insertParaBtn && local.lastResult) {
          const paras = splitParagraphs(local.lastResult.polishedText);
          const para = paras[Number(insertParaBtn.dataset.insertResultPara)];
          if (para) {
            insertTextAtCursor(para);
            notify('已将该润色段落插入到左侧文稿光标处', 'success');
          }
          return;
        }
        const copyExBtn = event.target.closest('[data-copy-ai-example]');
        if (copyExBtn && local.lastResult) {
          const guide = local.lastResult.expansionGuides?.[Number(copyExBtn.dataset.copyAiExample)];
          if (guide?.aiImplementationExample) copyToClipboard(guide.aiImplementationExample, '已复制 AI 拓展实现案例');
          return;
        }
        const insertExBtn = event.target.closest('[data-insert-ai-example]');
        if (insertExBtn && local.lastResult) {
          const guide = local.lastResult.expansionGuides?.[Number(insertExBtn.dataset.insertAiExample)];
          if (guide?.aiImplementationExample) {
            insertTextAtCursor(guide.aiImplementationExample);
            notify('已将 AI 拓展实现案例插入左侧文稿，可根据标注替换你的真实细节', 'success');
          }
        }
      });

      // 右侧「任务与成品 -> 副本」事件
      sidebarList?.addEventListener('change', (event) => {
        if (event.target.id === 'polishSidebarCopySelect') {
          const project = getProject();
          if (project?.id) {
            local.activeCopyIdByProject.set(project.id, event.target.value);
            renderSidebar();
          }
        }
      });

      sidebarList?.addEventListener('click', async (event) => {
        if (event.target.closest('[data-sidebar-open-polish]')) {
          openSetupModal();
          return;
        }
        const subTabBtn = event.target.closest('[data-sidebar-copy-subtab]');
        if (subTabBtn) {
          local.sidebarSubTab = subTabBtn.dataset.sidebarCopySubtab;
          renderSidebar();
          return;
        }
        const activeCopy = activeCopyForCurrentProject();
        if (!activeCopy) return;

        if (event.target.closest('[data-sidebar-copy-all]')) {
          copyToClipboard(activeCopy.polishedText, '已复制整篇润色副本');
          return;
        }
        if (event.target.closest('[data-sidebar-replace-editor]')) {
          if (!window.confirm(`确定用《${activeCopy.title}》完全替换左侧当前原文吗？`)) return;
          await replaceEditorText(activeCopy.polishedText);
          notify('已用所选润色副本完全替换左侧原文', 'success');
          return;
        }
        const delCopyBtn = event.target.closest('[data-sidebar-delete-copy]');
        if (delCopyBtn) {
          const project = getProject();
          if (!project?.id) return;
          if (!window.confirm(`确定删除《${activeCopy.title}》吗？`)) return;
          try {
            const res = await callApi('deletePolishCopy', {
              projectId: project.id,
              copyId: delCopyBtn.dataset.sidebarDeleteCopy,
            });
            setCopies(Array.isArray(res?.copies) ? res.copies : []);
            renderSidebar();
            notify('已删除该润色副本', 'info');
          } catch (error) {
            notify(`删除副本失败：${error?.message || error}`, 'error');
          }
          return;
        }
        const copyParaBtn = event.target.closest('[data-sidebar-copy-para]');
        if (copyParaBtn) {
          const paras = splitParagraphs(activeCopy.polishedText);
          const para = paras[Number(copyParaBtn.dataset.sidebarCopyPara)];
          if (para) copyToClipboard(para, '已复制该段落');
          return;
        }
        const insertParaBtn = event.target.closest('[data-sidebar-insert-para]');
        if (insertParaBtn) {
          const paras = splitParagraphs(activeCopy.polishedText);
          const para = paras[Number(insertParaBtn.dataset.sidebarInsertPara)];
          if (para) {
            insertTextAtCursor(para);
            notify('已将该段插入到左侧文稿光标处', 'success');
          }
          return;
        }
        const copyExBtn = event.target.closest('[data-copy-ai-example]');
        if (copyExBtn) {
          const guide = activeCopy.expansionGuides?.[Number(copyExBtn.dataset.copyAiExample)];
          if (guide?.aiImplementationExample) copyToClipboard(guide.aiImplementationExample, '已复制 AI 拓展实现案例');
          return;
        }
        const insertExBtn = event.target.closest('[data-insert-ai-example]');
        if (insertExBtn) {
          const guide = activeCopy.expansionGuides?.[Number(insertExBtn.dataset.insertAiExample)];
          if (guide?.aiImplementationExample) {
            insertTextAtCursor(guide.aiImplementationExample);
            notify('已将 AI 拓展实现案例插入左侧文稿光标处', 'success');
          }
        }
      });
    }

    bindModalAndSidebarEvents();

    return {
      openSetupModal,
      renderCopiesSidebar,
      refreshReferenceLibrary,
      getStateSnapshot: () => ({
        totalReferences: local.allReferences.length,
        selectedReferenceIds: [...local.selectedIds],
        hasResult: Boolean(local.lastResult),
      }),
      showPolishResultForTest: (result, projectId) => {
        local.lastResult = result;
        local.lastResultProjectId = projectId || getProject()?.id || '';
        local.resultTab = 'manuscript';
        renderResultModal();
        openModal(byId('polishResultModal'));
      },
    };
  }

  window.createPolishWorkspace = createPolishWorkspace;
})();
