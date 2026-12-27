'use strict';
const { WebContentsView, dialog, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { SelfMediaService } = require('./self-media-service.cjs');
const { resolveCodexExecutable } = require('./codex-app-server.cjs');

function createSelfMediaWorkspace({ window, workspaceRoot, serviceRoot }) {
  const articles = path.join(process.env.WRITER_E2E_WORKSPACE_ROOT || workspaceRoot, '口播原稿');
  const service = new SelfMediaService({ root: serviceRoot, articles, codexExecutable: resolveCodexExecutable() });
  let pageLoad;
  let revision = 0;
  let currentMode = '';
  let retryTimer = null;
  let prewarmTimer = null;
  let activeDocument = null;
  let view, bounds;
  const knownServiceOrigins = new Set();

  function rememberServiceOrigin(baseUrl) {
    if (baseUrl) {
      try { knownServiceOrigins.add(new URL(baseUrl).origin); } catch (_) {}
    }
  }

  function warmTeleprompterEngine(baseUrl) {
    if (!baseUrl || service.stopping || service.lastStatus?.editor_busy) return;
    fetch(`${baseUrl}/teleprompter/api/teleprompter/follow/preload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ use_gpu: true }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});
  }

  // Warm the local server, then pre-warm the ONNX voice model & standby overlay in the background.
  let warming;
  window.webContents.once('did-finish-load', () => {
    if (window.isDestroyed() || service.process || service.starting || service.stopping) return;
    warming = service.ensure().then((base) => {
      rememberServiceOrigin(base);
      clearTimeout(prewarmTimer);
      prewarmTimer = setTimeout(() => {
        prewarmTimer = null;
        if (!window.isDestroyed() && service.process && service.process.exitCode === null) {
          warmTeleprompterEngine(base);
        }
      }, 900);
      prewarmTimer.unref?.();
      return base;
    }).catch((error) => {
      // A foreground open will retry and display any persistent error.
      console.warn('念稿服务预启动失败', error.message);
    }).finally(() => { warming = null; });
  });

  function ensureView() {
    if (view) return;
    view = new WebContentsView({ webPreferences: {
      preload: path.join(__dirname, 'self-media-preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    } });
    view.setBackgroundColor('#080808');
    view.setVisible(false);
    window.contentView.addChildView(view);
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.on('will-navigate', (event, url) => {
      if (!service.url || new URL(url).origin !== service.url) event.preventDefault();
    });
    if (bounds) view.setBounds(bounds);
  }

  const nativeMethods = {
    get_active_document() {
      return activeDocument;
    },
    async pick_script_file() {
      fs.mkdirSync(articles, { recursive: true });
      const result = await dialog.showOpenDialog(window, { title: '选择正确口播原稿', defaultPath: articles, properties: ['openFile'], filters: [{ name: '口播原稿', extensions: ['md', 'txt'] }] });
      return result.canceled ? '' : result.filePaths[0];
    },
    async reconnect_service() {
      const base = await service.ensure();
      rememberServiceOrigin(base);
      warmTeleprompterEngine(base);
      if (view && !view.webContents.isDestroyed() && currentMode === 'read') {
        const target = `${base}/teleprompter/`;
        if (view.webContents.getURL() !== target) {
          await view.webContents.loadURL(target);
          if (activeDocument && !view.webContents.isDestroyed()) {
            view.webContents.send('self-media:active-document-changed', activeDocument);
          }
        }
      }
      return { url: base };
    },
  };

  ipcMain.removeHandler('self-media:native');
  ipcMain.handle('self-media:native', (event, method, args) => {
    if (!view || view.webContents !== event.sender || !Object.hasOwn(nativeMethods, method)) {
      throw new Error('口播桌面请求来源无效。');
    }
    let senderOrigin = '';
    try { senderOrigin = new URL(event.senderFrame.url).origin; } catch (_) {}
    const validCurrentOrigin = Boolean(service.url && senderOrigin === service.url);
    const validKnownOrigin = method === 'reconnect_service' && knownServiceOrigins.has(senderOrigin);
    if (!validCurrentOrigin && !validKnownOrigin) {
      throw new Error('口播桌面请求来源无效。');
    }
    return nativeMethods[method](...(Array.isArray(args) ? args : []));
  });

  const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function loadTeleprompter() {
    if (pageLoad) return pageLoad;
    pageLoad = (async () => {
      const url = view.webContents.getURL();
      const showProgress = !service.lastStatus && (!url || url.startsWith('data:'));
      const [base] = await Promise.all([
        service.ensure(),
        showProgress && view.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<body style="background:#080808;color:white;font:18px sans-serif;padding:48px">正在准备念稿…</body>')),
      ]);
      rememberServiceOrigin(base);
      warmTeleprompterEngine(base);
      const child = service.process;
      if (child && !child._teleprompterExitBound) {
        child._teleprompterExitBound = true;
        child.once('exit', () => {
          if (!service.stopping && currentMode === 'read' && !window.isDestroyed()) {
            scheduleModeRetry(revision);
          }
        });
      }
      const target = `${base}/teleprompter/`;
      if (view.webContents.getURL() !== target) await view.webContents.loadURL(target);
      return target;
    })().finally(() => { pageLoad = null; });
    return pageLoad;
  }

  function scheduleModeRetry(failedRevision) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (revision === failedRevision && currentMode === 'read') void setMode('read');
    }, 1500);
  }

  async function setMode(mode) {
    clearTimeout(retryTimer);
    retryTimer = null;
    currentMode = mode;
    const currentRevision = ++revision;
    const visible = mode === 'read';
    if (visible) ensureView();
    view?.setVisible(visible);
    if (!visible) return { visible: false };
    view.webContents.focus();
    try {
      const target = await loadTeleprompter();
      if (currentRevision !== revision) return { visible: false, url: target };
      if (activeDocument && !view.webContents.isDestroyed()) {
        view.webContents.send('self-media:active-document-changed', activeDocument);
      }
      view.webContents.focus();
      return { visible: true, url: target };
    } catch (error) {
      if (currentRevision !== revision) return { visible: false, error: error.message };
      await view.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="background:#080808;color:white;font:16px sans-serif;padding:48px"><h2>口播工作区暂时无法启动</h2><p>${escapeHtml(error.message)}</p><p>正在自动重连，文稿内容会保留。</p></body>`));
      if (currentRevision === revision) scheduleModeRetry(currentRevision);
      return { visible: currentRevision === revision, error: error.message };
    }
  }

  function setActiveDocument(context) {
    activeDocument = context ? { ...context } : null;
    if (view && !view.webContents.isDestroyed()) view.webContents.send('self-media:active-document-changed', activeDocument);
    return activeDocument;
  }

  return { service, setMode, setActiveDocument, get view() { return view; },
    get warming() { return warming; },
    setBounds(next) { bounds = next; view?.setBounds(bounds); } };
}

module.exports = { createSelfMediaWorkspace };
