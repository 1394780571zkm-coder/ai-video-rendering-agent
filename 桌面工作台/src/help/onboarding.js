'use strict';
(() => {
  const $ = s => document.querySelector(s);
  const data = window.ONBOARDING_DATA;
  const seenDecks = new Set();

  // State: view = 'quest' | 'hub' | 'feature-slide'
  let view = 'quest';
  let questIndex = 0;
  let activeDeck = null;
  let deckIndex = 0;

  // Draw cute animated pixel black cat avatar (reusing same sprite aesthetic as 黑猫先生)
  function startMiniCat() {
    const canvas = $('#catCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const P = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    let tick = 0;
    function draw() {
      ctx.clearRect(0, 0, 52, 44);
      const bob = Math.sin(tick * 0.14) > 0.3 ? 1 : 0;
      const blink = tick % 72 > 68;
      // Ears
      P(12, 6 + bob, 6, 8, '#1a1721');
      P(34, 6 + bob, 6, 8, '#1a1721');
      P(14, 8 + bob, 3, 4, '#f0a6b2');
      P(35, 8 + bob, 3, 4, '#f0a6b2');
      // Head & Body
      P(10, 12 + bob, 32, 20, '#1a1721');
      P(14, 30 + bob, 24, 10, '#231f2d');
      // Collar + Bell
      P(14, 31 + bob, 24, 3, '#d94d14');
      P(24, 31 + bob, 4, 4, '#ffd159');
      // Eyes
      if (blink) {
        P(16, 21 + bob, 6, 2, '#ffcf52');
        P(30, 21 + bob, 6, 2, '#ffcf52');
      } else {
        P(16, 18 + bob, 6, 6, '#ffcf52');
        P(30, 18 + bob, 6, 6, '#ffcf52');
        P(19, 19 + bob, 2, 4, '#14111a');
        P(33, 19 + bob, 2, 4, '#14111a');
        P(17, 19 + bob, 1, 1, '#fff');
        P(31, 19 + bob, 1, 1, '#fff');
      }
      // Nose & cheeks
      P(25, 24 + bob, 2, 2, '#f3a1ad');
      P(13, 25 + bob, 3, 2, '#f09aa744');
      P(36, 25 + bob, 3, 2, '#f09aa744');
      // Tail wag
      const tailX = Math.sin(tick * 0.18) > 0 ? 39 : 41;
      P(37, 34, 6, 4, '#1a1721');
      P(tailX, 26, 4, 10, '#1a1721');
      tick += 1;
    }
    draw();
    setInterval(draw, 110);
  }

  function renderHighlights(highlights) {
    const layer = $('#highlightLayer');
    layer.replaceChildren();
    if (!Array.isArray(highlights) || !highlights.length) return;
    highlights.forEach(hl => {
      const box = document.createElement('div');
      box.className = 'hl-box';
      box.style.left = hl.x + '%';
      box.style.top = hl.y + '%';
      box.style.width = hl.w + '%';
      box.style.height = hl.h + '%';
      layer.append(box);

      if (hl.label) {
        const tag = document.createElement('div');
        tag.className = 'hl-tag';
        tag.textContent = hl.label;
        if (hl.x > 64) {
          tag.style.right = Math.max(1.5, 100 - (hl.x + hl.w)) + '%';
        } else {
          tag.style.left = Math.max(1.5, hl.x) + '%';
        }
        const placeAbove = hl.pos ? hl.pos === 'top' : hl.y > 16;
        if (placeAbove && hl.y > 10) {
          tag.style.bottom = (100 - hl.y + 1.6) + '%';
        } else if (hl.y + hl.h < 88) {
          tag.style.top = (hl.y + hl.h + 1.6) + '%';
        } else {
          // Box spans almost full height: place label neatly inside top edge of the box
          tag.style.top = (hl.y + 1.8) + '%';
        }
        layer.append(tag);
      }
    });
  }

  function renderDots(total, currentIdx, onPick) {
    const dots = $('#stepDots');
    dots.replaceChildren();
    for (let i = 0; i < total; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'step-dot' + (i === currentIdx ? ' active' : '');
      btn.setAttribute('aria-label', '第 ' + (i + 1) + ' 页');
      btn.onclick = () => onPick(i);
      dots.append(btn);
    }
    $('#progressFill').style.width = (((currentIdx + 1) / total) * 100) + '%';
  }

  function renderSlide(slide, idx, total, workspaceName, onPick) {
    const frame = $('#stageFrame');
    frame.classList.remove('animate-in');
    void frame.offsetWidth;
    frame.classList.add('animate-in');

    const mediaBox = $('#mediaBox');
    const img = $('#slideImage');
    const finale = $('#finaleCard');
    if (slide.isFinale) {
      mediaBox.hidden = true;
      finale.hidden = false;
    } else {
      finale.hidden = true;
      mediaBox.hidden = false;
      img.src = slide.image;
      renderHighlights(slide.highlights);
    }

    $('#stepBadge').textContent = slide.stepLabel;
    $('#workspaceBadge').textContent = slide.workspace || workspaceName || '';
    $('#slideTitle').textContent = slide.title;
    $('#slideDialogue').textContent = slide.dialogue;
    $('#slideAuthorNote').textContent = slide.authorNote;
    renderDots(total, idx, onPick);
  }

  function renderFeatureGrid() {
    const grid = $('#featureGrid');
    grid.replaceChildren();
    data.featureDecks.forEach(deck => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'feature-card';
      card.dataset.deckId = deck.id;
      const seen = seenDecks.has(deck.id);
      card.innerHTML =
        '<div class="feature-card-top">' +
          '<span class="feature-badge"></span>' +
          '<h3></h3>' +
          '<span class="slide-count"></span>' +
        '</div>' +
        '<p class="feature-vision"></p>' +
        '<span class="feature-cta">播放专属 PPT · 了解创建想法与用法 →</span>';
      card.querySelector('.feature-badge').textContent = deck.badge;
      card.querySelector('h3').textContent = deck.name;
      const countEl = card.querySelector('.slide-count');
      countEl.textContent = seen ? '已浏览 ✓' : deck.slides.length + ' 页 PPT';
      if (seen) countEl.classList.add('seen');
      card.querySelector('.feature-vision').textContent = deck.creatorVision;
      card.onclick = () => openFeatureDeck(deck.id);
      grid.append(card);
    });
  }

  function openFeatureDeck(deckId) {
    const found = data.featureDecks.find(d => d.id === deckId);
    if (!found) return;
    activeDeck = found;
    deckIndex = 0;
    view = 'feature-slide';
    render();
  }

  function render() {
    const isHub = view === 'hub';
    $('#pptView').hidden = isHub;
    $('#hubView').hidden = !isHub;
    $('#bottomBar').hidden = isHub;
    $('#tabQuest').classList.toggle('active', view === 'quest');
    $('#tabHub').classList.toggle('active', view === 'hub' || view === 'feature-slide');

    if (view === 'quest') {
      $('#headerTitle').textContent = '黑猫先生 · 新手教学关卡';
      $('#headerSub').textContent = '跟着真实案例一步步走通作者推荐的黄金创作流程';
      $('#deckBackWrap').hidden = true;
      const slides = data.mainQuest;
      const slide = slides[questIndex];
      renderSlide(slide, questIndex, slides.length, slide.workspace, i => { questIndex = i; render(); });
      $('#prevBtn').disabled = questIndex === 0;
      $('#nextBtn').textContent = questIndex === slides.length - 1 ? '开始我的创作' : '下一步 →';
    } else if (view === 'feature-slide' && activeDeck) {
      $('#headerTitle').textContent = '功能页面详解 · ' + activeDeck.name;
      $('#headerSub').textContent = activeDeck.tagline;
      $('#deckBackWrap').hidden = false;
      const slides = activeDeck.slides;
      if (deckIndex === slides.length - 1) seenDecks.add(activeDeck.id);
      renderSlide(slides[deckIndex], deckIndex, slides.length, activeDeck.name, i => { deckIndex = i; render(); });
      $('#prevBtn').disabled = deckIndex === 0;
      $('#nextBtn').textContent = deckIndex === slides.length - 1 ? '返回功能列表' : '下一步 →';
    } else {
      $('#headerTitle').textContent = '黑猫先生 · 各功能页面深度解读';
      $('#headerSub').textContent = '选择任意功能页面，播放 PPT 了解作者的设计初衷与全部用法';
      renderFeatureGrid();
    }
  }

  function next() {
    if (view === 'quest') {
      if (questIndex < data.mainQuest.length - 1) {
        questIndex += 1;
        render();
      } else {
        window.onboarding.finish('completed');
      }
    } else if (view === 'feature-slide' && activeDeck) {
      if (deckIndex < activeDeck.slides.length - 1) {
        deckIndex += 1;
        render();
      } else {
        seenDecks.add(activeDeck.id);
        view = 'hub';
        render();
      }
    }
  }

  function prev() {
    if (view === 'quest' && questIndex > 0) {
      questIndex -= 1;
      render();
    } else if (view === 'feature-slide' && deckIndex > 0) {
      deckIndex -= 1;
      render();
    }
  }

  $('#tabQuest').onclick = () => { view = 'quest'; render(); };
  $('#tabHub').onclick = () => { view = 'hub'; render(); };
  $('#prevBtn').onclick = prev;
  $('#nextBtn').onclick = next;
  $('#skipBtn').onclick = () => window.onboarding.finish('skipped');
  $('#closeBtn').onclick = () => window.onboarding.finish('skipped');
  $('#finaleMoreBtn').onclick = () => { view = 'hub'; render(); };
  $('#finaleStartBtn').onclick = () => window.onboarding.finish('completed');
  $('#hubToQuestBtn').onclick = () => { view = 'quest'; questIndex = 0; render(); };
  $('#hubStartBtn').onclick = () => window.onboarding.finish('completed');
  $('#backToHubBtn').onclick = () => { view = 'hub'; render(); };

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      window.onboarding.finish('skipped');
    } else if (e.key === 'ArrowRight' || (e.key === ' ' && view !== 'hub')) {
      e.preventDefault();
      next();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prev();
    }
  });

  window.onboarding.listen(payload => {
    if (payload?.mode === 'hub') {
      view = 'hub';
    } else if (payload?.mode === 'deck' && payload?.deckId) {
      openFeatureDeck(payload.deckId);
      return;
    } else {
      view = 'quest';
      questIndex = 0;
    }
    render();
  });

  startMiniCat();
  const params = new URLSearchParams(window.location.search);
  const initMode = params.get('mode');
  const initDeck = params.get('deckId');
  if (initMode === 'hub') {
    view = 'hub';
  } else if (initMode === 'deck' && initDeck) {
    const found = data.featureDecks.find(d => d.id === initDeck);
    if (found) { activeDeck = found; deckIndex = 0; view = 'feature-slide'; }
  }
  render();
})();
