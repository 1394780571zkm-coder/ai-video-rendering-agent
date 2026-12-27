'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

class SelfMediaService {
  constructor({ root, articles, codexExecutable }) {
    Object.assign(this, { root, articles, codexExecutable });
    this.url = '';
    this.process = null;
    this.starting = null;
    this.lastStatus = null;
    this.stopping = false;
    this.storageToken = crypto.randomBytes(24).toString('hex');
  }

  async cleanEditorJobs(jobIds = []) {
    const ids = [...new Set((Array.isArray(jobIds) ? jobIds : [])
      .map((id) => String(id || '').trim())
      .filter((id) => /^[0-9a-f]{12}$/u.test(id)))];
    if (!ids.length) return { removedBytes: 0, removedJobs: [], failures: [] };
    if (!this.url || !this.process || this.process.exitCode !== null) return null;
    const response = await fetch(`${this.url}/api/desktop/storage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-storage-token': this.storageToken,
      },
      body: JSON.stringify({ cache: false, jobs: ids }),
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(typeof data?.detail === 'string' ? data.detail : `清理口播剪辑运行目录失败（${response.status}）。`);
    }
    return data;
  }

  async status(timeoutMs = 2500) {
    if (!this.url || !this.process || this.process.exitCode !== null) return null;
    const response = await fetch(`${this.url}/api/desktop/status`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`口播服务状态读取失败：${response.status}`);
    this.lastStatus = await response.json();
    return this.lastStatus;
  }

  async waitForHealthy(timeoutMs = 7000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const status = await this.status().catch(() => null);
      if (status) return status;
      await delay(350);
    }
    return null;
  }

  hasActivity() { return Boolean(this.starting || this.lastStatus?.editor_busy || this.lastStatus?.voice_running); }

  async ensure() {
    if (this.starting) return this.starting;
    // Claim the startup before the first asynchronous health check.
    this.starting = (async () => {
      if (await this.status().catch(() => null)) return this.url;
      if (this.process && this.process.exitCode === null && await this.waitForHealthy(2500)) return this.url;
      return this.start();
    })();
    try { return await this.starting; } finally { this.starting = null; }
  }

  async start() {
    if (this.process && this.process.exitCode === null) {
      if (await this.waitForHealthy(4500)) return this.url;
      // A dead socket is a service transition, not proof that an editor or
      // voice job is still running. Preserve a genuinely active job, but do
      // not let an orphaned process block the workbench forever.
      const activeJob = Boolean(this.lastStatus?.editor_busy || this.lastStatus?.voice_running);
      if (!(await this.stop({ force: !activeJob }))) {
        throw new Error(activeJob ? '口播任务仍在运行，请稍后重试。' : '口播服务正在恢复，请稍后重试。');
      }
    }
    this.stopping = false;
    const pythonHome = path.join(this.root, '.runtime', 'python', 'cpython-3.12-windows-x86_64-none');
    const basePython = path.join(pythonHome, 'python.exe');
    const python = path.join(this.root, '.venv', 'Scripts', 'python.exe');
    const packages = path.join(this.root, '.venv', 'Lib', 'site-packages');
    for (const required of [basePython, python, packages, path.join(this.root, 'app.py'), this.codexExecutable]) {
      if (!fs.existsSync(required)) throw new Error(`口播组件缺失：${required}`);
    }
    // Repair the venv launcher after this entire folder is moved or packaged.
    fs.writeFileSync(path.join(this.root, '.venv', 'pyvenv.cfg'), `home = ${pythonHome}\ninclude-system-site-packages = false\nversion = 3.12.13\nexecutable = ${basePython}\n`, 'utf8');
    fs.mkdirSync(this.articles, { recursive: true });
    fs.mkdirSync(path.join(this.root, 'logs'), { recursive: true });
    const port = await freePort();
    const dataRoot = process.env.SELF_MEDIA_TEST_DATA_ROOT || path.join(this.root, 'data');
    this.url = `http://127.0.0.1:${port}`;
    const env = {
      ...process.env,
      PYTHONPATH: [path.join(this.root, 'teleprompter'), this.root].join(path.delimiter),
      PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONNOUSERSITE: '1',
      SELF_MEDIA_PORT: String(port), SELF_MEDIA_APP_ROOT: this.root,
      SELF_MEDIA_ARTICLE_DIR: this.articles,
      SELF_MEDIA_CODEX_EXE: this.codexExecutable,
      SELF_MEDIA_DATA_ROOT: dataRoot,
      SELF_MEDIA_STORAGE_TOKEN: this.storageToken,
      SELF_MEDIA_TELEPROMPTER_DATA_DIR: path.join(dataRoot, 'teleprompter'),
      SELF_MEDIA_EDITOR_RUNS: path.join(dataRoot, 'editor-runs'),
      TALKCUT_FUNASR_ASR_MODEL: path.join(this.root, 'models', 'funasr', 'paraformer-vad-punc'),
      TALKCUT_FUNASR_VAD_MODEL: path.join(this.root, 'models', 'funasr', 'fsmn-vad'),
      TALKCUT_FUNASR_PUNC_MODEL: path.join(this.root, 'models', 'funasr', 'ct-punc'),
      TALKCUT_FFMPEG: path.join(this.root, 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe'),
      TALKCUT_FFPROBE: path.join(this.root, 'tools', 'ffmpeg', 'bin', 'ffprobe.exe'),
    };
    // Let the repaired venv initialize its .pth files. FunASR still imports
    // distutils, which Python 3.12 supplies through setuptools in this venv.
    delete env.PYTHONHOME;
    const logPath = path.join(this.root, 'logs', 'workbench-service.log');
    const log = fs.openSync(logPath, 'a');
    let child;
    try {
      child = spawn(python, ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', String(port)], {
        cwd: this.root, env, windowsHide: true, stdio: ['ignore', log, log],
      });
    } finally { fs.closeSync(log); }
    this.process = child;
    let startError;
    child.once('error', (error) => { startError = error; });
    child.once('exit', () => {
      if (this.process === child) { this.lastStatus = null; clearInterval(this.poller); }
    });
    const fastProbeUntil = Date.now() + 3000;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (startError) throw startError;
      if (child.exitCode !== null) throw new Error(`口播服务启动失败，请查看 ${logPath}`);
      // A connection attempted before Uvicorn binds can linger on Windows.
      const fastProbe = Date.now() < fastProbeUntil;
      const status = await this.status(fastProbe ? 250 : 2500).catch(() => null);
      if (status) {
        if (!status.ok || !status.ffmpeg_ready) {
          await this.stop({ force: true });
          throw new Error('本地语音模型或 FFmpeg 不完整，请检查口播组件目录。');
        }
        this.poller = setInterval(() => this.status().catch(() => {}), 1500);
        this.poller.unref?.();
        return this.url;
      }
      await delay(fastProbe ? 100 : 350);
    }
    await this.stop({ force: true });
    throw new Error(`口播服务启动超时，请查看 ${logPath}`);
  }

  async stop({ force = false } = {}) {
    const child = this.process;
    if (!child || child.exitCode !== null) return true;
    // Close the owned overlay and release the microphone before the process tree.
    try {
      const response = await fetch(`${this.url}/api/desktop/shutdown`, { method: 'POST', signal: AbortSignal.timeout(10000) });
      const status = await response.json();
      if (!force && (!response.ok || !status.ok)) {
        this.lastStatus = { ...this.lastStatus, ...status };
        return false;
      }
    } catch (error) {
      // An unresponsive server might still be rendering. Never kill it on a normal close.
      if (!force) return false;
    }
    clearInterval(this.poller);
    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', resolve); killer.once('exit', resolve);
      });
    } else child.kill();
    this.process = null;
    this.lastStatus = null;
    return true;
  }
}

module.exports = { SelfMediaService };
