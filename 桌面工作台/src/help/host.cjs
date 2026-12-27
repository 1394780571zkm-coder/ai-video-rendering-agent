'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {app, BrowserWindow, screen, ipcMain} = require('electron');
const {loadKnowledge, localAnswer, retrieve, askModel, modes} = require('./knowledge.cjs');
const spotlight = require('./spotlight.cjs');

const world = (wc, code) => wc.executeJavaScriptInIsolatedWorld(5318, [{code}]);
const active = 'document.querySelector(".rail-nav.active")?.id.replace("WorkspaceBtn","")';

// Return availability flags for known controls only, without collecting page text or field values.
function availability(targets) {
  return targets.flatMap(([id, selectors]) => selectors.flatMap((selector, step) => {
    const el = [...document.querySelectorAll(selector)].find(node => node.checkVisibility({visibilityProperty: true, opacityProperty: true}));
    return el ? [{id, step: step + 1, disabled: el.matches(':disabled,[aria-disabled=true]') || !!el.closest('[inert]')}] : [];
  }));
}

const hints = {
  studio: '请先导入口播、完成黄条剪辑和回写，或打开对应工具面板。已完成这步可点「下一步」跳过。',
  writer: '请先打开目标文稿、完成上一步（如划选文字），或关闭挡住目标的窗口。',
  read: '请等待提词服务启动，并确认已切换到对应提词模式。',
  cover: '请等待封面页加载，确认已同步目标文稿或完成上一步。开启一键生成后可跳过分步出图。',
  atomic: '请确认已选中相应任务，或返回上一步打开连接设置。已完成的步骤可跳过。',
  creation: '新建时选择参考原片，编辑时请先打开技能草稿。已完成这步可跳过。'
};

function install({getWindow, server, getView}) {
  let pet, onboardingWin, guide, request, previous, plans = new Map(), serial = 0;
  const main = () => getWindow()?.webContents;
  const onboardingStatePath = () => path.join(app.getPath('userData'), 'onboarding-state.json');
  function readOnboardingState() {
    try {
      return JSON.parse(fs.readFileSync(onboardingStatePath(), 'utf8'));
    } catch {
      return { completed: false, skipped: false, version: 1 };
    }
  }
  function saveOnboardingState(reason) {
    try {
      const prev = readOnboardingState();
      const next = {
        ...prev,
        completed: prev.completed || reason === 'completed',
        skipped: prev.skipped || reason === 'skipped',
        lastAction: reason || 'closed',
        updatedAt: new Date().toISOString(),
        version: 1
      };
      fs.mkdirSync(path.dirname(onboardingStatePath()), { recursive: true });
      fs.writeFileSync(onboardingStatePath(), JSON.stringify(next, null, 2), 'utf8');
    } catch {}
  }
  function openOnboarding(options = { mode: 'quest' }) {
    const owner = getWindow();
    if (!owner || owner.isDestroyed()) return;
    if (onboardingWin && !onboardingWin.isDestroyed()) {
      onboardingWin.show();
      onboardingWin.focus();
      onboardingWin.webContents.send('help:onboarding-mode', options);
      return;
    }
    const bounds = owner.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const width = Math.min(1160, Math.max(900, area.width - 48));
    const height = Math.min(740, Math.max(600, area.height - 48));
    const x = Math.round(area.x + (area.width - width) / 2);
    const y = Math.round(area.y + (area.height - height) / 2);
    onboardingWin = new BrowserWindow({
      width, height, x, y,
      parent: owner,
      modal: true,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      show: false,
      skipTaskbar: true,
      title: '黑猫先生 · 新手教学关卡',
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'onboarding-preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    });
    const win = onboardingWin;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.once('closed', () => {
      if (onboardingWin === win) onboardingWin = null;
    });
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.show();
        win.focus();
      }
    });
    const query = {};
    if (options?.mode) query.mode = String(options.mode);
    if (options?.deckId) query.deckId = String(options.deckId);
    win.loadFile(path.join(__dirname, 'onboarding.html'), { query });
  }
  function maybeAutoOpenOnboarding() {
    const force = process.env.WORKBENCH_FORCE_ONBOARDING === '1';
    const isAutomatedTest = !force && Boolean(
      process.env.CODEX_WORKBENCH_E2E_DISABLE_ATOMIC_RECOVERY === '1' ||
      process.env.WRITER_E2E_WORKSPACE_ROOT ||
      process.env.SELF_MEDIA_TEST_DATA_ROOT ||
      process.env.WORKBENCH_MONITOR_LOG_ROOT
    );
    if (isAutomatedTest) return false;
    const state = readOnboardingState();
    if (state.completed || state.skipped) return false;
    openOnboarding({ mode: 'quest' });
    return true;
  }
  const notify = data => { if (pet && !pet.isDestroyed()) pet.webContents.send('help:status', data); };
  const inside = (area, b) => ({
    x: Math.round(Math.max(area.x, Math.min(b.x, area.x + area.width - b.width))),
    y: Math.round(Math.max(area.y, Math.min(b.y, area.y + area.height - b.height)))
  });
  function clear() {
    const old = guide;
    guide = null;
    if (!old) return;
    clearTimeout(old.timer);
    if (old.wc && !old.wc.isDestroyed()) world(old.wc, 'globalThis.workbenchGuide?.dispose()').catch(() => {});
  }
  function end(message = '已退出引导') { clear(); notify({message}); }
  function moveAside(rect, view) {
    if (!rect || !pet?.isVisible() || pet.isDestroyed()) return;
    const host = getWindow().getContentBounds(), offset = view?.getBounds() || {x: 0, y: 0};
    const b = pet.getBounds(), area = screen.getDisplayMatching(host).workArea;
    const overlaps = ({x, y}) => [0, 4].some(i => {
      if (rect[i] == null) return false;
      const left = host.x + offset.x + rect[i], top = host.y + offset.y + rect[i + 1];
      return x + b.width > left - 8 && x < left + rect[i + 2] + 8 && y + b.height > top - 8 && y < top + rect[i + 3] + 8;
    });
    if (!overlaps(b)) return;
    for (const x of [area.x + 16, area.x + area.width - b.width - 16]) {
      if (!overlaps({x, y: b.y})) { pet.setPosition(x, b.y); return; }
    }
  }
  async function locate(id, index) {
    const plan = plans.get(id);
    if (!plan || !Number.isInteger(index) || index < 0) return;
    clear();
    if (index >= plan.length) return end('引导已完成，可随时点击步骤重新定位。');
    const current = guide = {id, index}, step = plan[index], mode = step.mode;
    const win = getWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    notify({id, index});
    // Only trusted navigation controls are ever clicked programmatically.
    const nav = JSON.stringify(mode + 'WorkspaceBtn');
    const ok = await world(main(), `(()=>{const b=document.getElementById(${nav});if (!b || document.querySelector('dialog:modal')) return false; if(!b.classList.contains('active')) b.click();return b.classList.contains('active')})()`);
    if (guide !== current) return;
    if (!ok) return end('请先处理主窗口中的对话框，再点击步骤继续。');
    const start = Date.now();
    async function tick() {
      if (guide !== current) return;
      try {
        const selected = await world(main(), active);
        if (guide !== current) return;
        if (selected !== mode) return end('工作区已切换，点击步骤可继续引导。');
        const view = getView(mode);
        const embedded = ['writer', 'cover', 'read'].includes(mode);
        const wc = embedded ? view?.webContents : main();
        if (!wc || wc.isDestroyed() || wc.isLoadingMainFrame() || !/^(file|https?):/.test(wc.getURL())) {
          if (Date.now() - start > 30000) return end('页面未就绪，请检查工作区后重试。');
        } else if (!current.wc) {
          current.wc = wc;
          const data = {index, total: plan.length, workspace: modes[mode], selector: step.selector, text: step.text, missing: hints[mode]};
          await world(wc, '(' + spotlight.toString() + ')(' + JSON.stringify(data) + ')');
        } else {
          const status = await world(wc, 'globalThis.workbenchGuide?.status()');
          if (guide !== current) return;
          if (!status) current.wc = null;
          else if (status.action === 'stop') return end();
          else if (status.action) return run(id, index + (status.action === 'back' ? -1 : 1));
          else moveAside(status.rect, view);
        }
      } catch {
        if (guide !== current) return;
        if (Date.now() - start > 10000) return end('定位暂时不可用，请重新点击步骤。');
        current.wc = null;
      }
      if (guide === current) current.timer = setTimeout(tick, 245);
    }
    void tick();
  }
  function run(id, index) {
    locate(id, index).catch(() => end('请先打开工作台再试。'));
  }
  ipcMain.on('help:open', (event) => {
    if (event.sender !== main() || event.senderFrame !== event.sender.mainFrame) return;
    if (pet && !pet.isDestroyed()) {
      pet.show(); pet.focus(); notify({expand: true}); return;
    }
    const owner = getWindow();
    const area = screen.getDisplayMatching(owner.getBounds()).workArea;
    const height = Math.min(646, area.height - 14);
    pet = new BrowserWindow({
      width: 396, height, x: area.x + area.width - 418, y: area.y + area.height - height - 10,
      transparent: true, frame: false, hasShadow: false, resizable: false, show: false, skipTaskbar: true, alwaysOnTop: true,
      title: '黑猫先生 · 软件使用助手', backgroundColor: '#00000000',
      webPreferences: {preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false}
    });
    const window = pet;
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    window.webContents.on('will-navigate', event => event.preventDefault());
    const destroy = () => { if (!window.isDestroyed()) window.destroy(); };
    owner.once('closed', destroy);
    window.once('closed', () => {
      owner.off('closed', destroy);
      request?.abort(); clear(); plans.clear(); previous = null; pet = null;
    });
    window.once('ready-to-show', () => window.show());
    window.loadFile(path.join(__dirname, 'pet.html'));
  });
  function trusted(e) { return e.sender === pet?.webContents && e.senderFrame === e.sender.mainFrame; }
  ipcMain.handle('help:topics', async e => {
    if (!trusted(e)) return [];
    const {entries, curated} = await loadKnowledge();
    return entries.slice(0, curated).map(entry => entry.title);
  });
  ipcMain.on('help:open-onboarding', (e, options) => {
    const fromMain = e.sender === main() && e.senderFrame === e.sender.mainFrame;
    if (!trusted(e) && !fromMain) return;
    openOnboarding(options && typeof options === 'object' ? options : { mode: 'quest' });
  });
  ipcMain.on('help:onboarding-done', (e, reason) => {
    if (!onboardingWin || onboardingWin.isDestroyed() || e.sender !== onboardingWin.webContents || e.senderFrame !== e.sender.mainFrame) return;
    saveOnboardingState(reason === 'completed' ? 'completed' : 'skipped');
    const win = onboardingWin;
    onboardingWin = null;
    win.close();
    const owner = getWindow();
    if (owner && !owner.isDestroyed()) owner.focus();
  });
  ipcMain.on('help:control', (e, cmd, value) => {
    if (!trusted(e)) return;
    if (cmd === 'close') pet.close();
    if (cmd === 'stop') end();
    if (cmd === 'cancel') request?.abort();
    if (cmd === 'clear') { request?.abort(); plans.clear(); previous = null; end(''); }
    if (cmd === 'pass') pet.setIgnoreMouseEvents(!!value, {forward: true});
    if (cmd === 'move' && Number.isFinite(value?.x) && Number.isFinite(value?.y)) {
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      const pos = inside(area, {...pet.getBounds(), x: value.x, y: value.y});
      pet.setPosition(pos.x, pos.y);
    }
    if (cmd === 'locate' && plans.has(value?.id)) run(value.id, value.index);
  });
  ipcMain.handle('help:ask', async (e, payload) => {
    if (!trusted(e)) return;
    const question = String(payload?.question || '').trim().slice(0, 600);
    request?.abort();
    clear();
    const controller = request = new AbortController();
    const book = await loadKnowledge();
    const mode = await world(main(), active);
    const overview = /软件.*(怎么用|如何用|有哪些功能|有什么功能|能做什么)|怎么用.*软件|^怎么用[？?]?$|^完整创作流程$|^完整流程$/.test(question);
    const golden = book.manual.find(m => m.id === 'workflow.golden-path');
    const match = overview ? {ranked: [], entry: null, manual: golden, needGuide: false} : localAnswer(book.entries, question, mode);
    const local = match.ranked;
    let entries = match.entry ? [match.entry] : [];
    let note = entries[0]?.note || match.manual?.summary || '';
    let designIntent = entries[0]?.designIntent || match.manual?.designIntent || '';
    let needGuide = Boolean(match.needGuide && entries.some(item => item.steps?.length));
    let source = '黑猫手册';

    if (overview && golden) {
      note = golden.summary;
      designIntent = golden.designIntent;
      needGuide = false;
      source = '作者完整流程';
    }

    const confirmedMaterial = match.entry?.title === '划选文字记录想法与素材';
    const confirmedControl = match.entry?.kind === 'control';
    const relevant = retrieve(book, question, mode, previous);

    if (payload.ai && question && !overview && !confirmedMaterial && !confirmedControl && (relevant.entries.length || relevant.modules.length)) {
      let timer;
      try {
        const wc = getView(mode)?.webContents || main();
        const targets = book.entries.flatMap((entry, id) => entry.mode === mode ? [[id, entry.steps.map(s => s.selector)]] : []);
        book.visible = await world(wc, '(' + availability.toString() + ')(' + JSON.stringify(targets) + ')').catch(() => []);
        controller.signal.throwIfAborted();
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => controller.abort(), 30000);
          controller.signal.addEventListener('abort', () => reject(Error('cancelled')), {once: true});
        });
        const result = await Promise.race([askModel(server, book, question, mode, previous, controller.signal), timeout]);
        entries = result.entries;
        note = result.note;
        designIntent = result.designIntent || '';
        needGuide = result.needGuide;
        source = '黑猫先生 AI';
      } catch {
        source = '已切换到黑猫手册';
      } finally {
        clearTimeout(timer);
      }
    }

    if (controller !== request || !trusted(e)) return;
    request = null;
    previous = source === '黑猫先生 AI' ? {question, topics: entries.map(item => item.title)} : undefined;
    const steps = entries.flatMap(entry => entry.steps.map(s => ({...s, mode: entry.mode})));
    const id = ++serial;
    plans.set(id, steps);
    while (plans.size > 20) plans.delete(plans.keys().next().value);

    const manualGuideChoices = (match.manual?.guideTitles || []).filter(title => book.entries.some(item => item.title === title));
    const fallbackChoices = [
      ...manualGuideChoices,
      ...(local.length ? local : book.entries.slice(0, book.curated).filter(item => overview || item.mode === mode))
        .filter(item => !entries.includes(item))
        .map(item => item.title)
    ];

    return {
      id,
      source,
      designIntent,
      autoGuide: Boolean(needGuide && steps.length > 0),
      note: note || (local.length
        ? '找到了多个可能相关的功能。请从下面选择具体功能，或补充说明你正在哪个工作区操作。'
        : '黑猫先生目前在作者教程和按钮知识库里没确认到这个具体操作。可以补充说明你想实现什么效果、在哪个页面，或点下方常见指南查看。'),
      steps: steps.map(s => ({workspace: modes[s.mode], text: s.text})),
      choices: [...new Set(fallbackChoices)].filter(title => !entries.some(item => item.title === title)).slice(0, entries.length ? 3 : 8)
    };
  });
  return { openOnboarding, maybeAutoOpenOnboarding };
}

module.exports = {install};
