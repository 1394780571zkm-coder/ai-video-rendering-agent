'use strict';

// 口播导入模块:处理视频/音频导入、FunASR识别、生成逐字时间轴

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

/**
 * 导入口播原片
 * @param {Object} options 导入选项
 * @param {string} options.sourceFile 源文件路径
 * @param {string} options.projectRoot 项目根目录
 * @param {Function} options.onProgress 进度回调
 * @returns {Promise<Object>} 导入结果
 */
async function importNarration(options) {
  const { sourceFile, projectRoot, onProgress = () => {} } = options;

  if (!fs.existsSync(sourceFile)) {
    throw new Error(`找不到源文件: ${sourceFile}`);
  }

  // 验证文件格式
  const ext = path.extname(sourceFile).toLowerCase();
  const validVideo = ['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.avi'];
  const validAudio = ['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg'];

  if (!validVideo.includes(ext) && !validAudio.includes(ext)) {
    throw new Error(`不支持的文件格式: ${ext}`);
  }

  const mediaKind = validVideo.includes(ext) ? 'video' : 'audio';

  onProgress({ stage: 'copying', percent: 0, message: '正在复制文件...' });

  // 创建目标目录
  const narrationDir = path.join(projectRoot, '口播来源');
  await fsp.mkdir(narrationDir, { recursive: true });

  // 计算文件哈希(用于去重和版本管理)
  const fileHash = await calculateFileHash(sourceFile);
  const fileName = `口播原片${ext}`;
  const targetFile = path.join(narrationDir, fileName);

  // 复制文件
  await fsp.copyFile(sourceFile, targetFile);

  onProgress({ stage: 'probing', percent: 20, message: '正在分析媒体信息...' });

  // 获取媒体信息
  const mediaInfo = await probeMedia(targetFile);

  onProgress({ stage: 'transcribing', percent: 30, message: '正在进行语音识别...' });

  // 执行FunASR识别
  const transcription = await transcribeWithFunASR(targetFile, onProgress);

  onProgress({ stage: 'saving', percent: 90, message: '正在保存结果...' });

  // 保存导入状态
  const importState = {
    importTime: new Date().toISOString(),
    originalFile: sourceFile,
    targetFile,
    fileHash,
    mediaKind,
    duration: mediaInfo.duration,
    asrCompleted: true,
    transcription: {
      text: transcription.text,
      characters: transcription.characters,
    },
    editCompleted: false,
    proofreadCompleted: false,
    matchingCompleted: false,
  };

  const stateFile = path.join(narrationDir, 'narration-import-state.json');
  await atomicWrite(stateFile, JSON.stringify(importState, null, 2));

  onProgress({ stage: 'complete', percent: 100, message: '导入完成!' });

  return importState;
}

/**
 * 计算文件SHA-256哈希
 */
async function calculateFileHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);

    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * 使用ffprobe获取媒体信息
 */
async function probeMedia(filePath) {
  const workspaceRoot = findWorkspaceRoot();
  if (!workspaceRoot) throw new Error('找不到工作区');

  const ffprobePath = path.join(workspaceRoot, '自媒体口播神器', 'tools', 'ffmpeg', 'bin', 'ffprobe.exe');

  if (!fs.existsSync(ffprobePath)) {
    throw new Error('找不到ffprobe工具');
  }

  return new Promise((resolve, reject) => {
    const args = [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'json',
      filePath,
    ];

    const proc = spawn(ffprobePath, args);
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (chunk) => { stdout += chunk; });
    proc.stderr.on('data', (chunk) => { stderr += chunk; });

    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`ffprobe failed: ${stderr}`));
      }

      try {
        const info = JSON.parse(stdout);
        const duration = parseFloat(info.format.duration) * 1000; // 转为毫秒
        resolve({ duration });
      } catch (err) {
        reject(new Error(`解析ffprobe输出失败: ${err.message}`));
      }
    });
  });
}

/**
 * 使用FunASR进行语音识别
 */
async function transcribeWithFunASR(audioFile, onProgress = () => {}) {
  // TODO: 集成实际的FunASR服务
  // 这里需要调用本地的FunASR服务或API

  // 临时模拟实现
  console.log('调用FunASR识别:', audioFile);

  // 模拟进度
  for (let i = 30; i <= 80; i += 10) {
    await new Promise(resolve => setTimeout(resolve, 200));
    onProgress({
      stage: 'transcribing',
      percent: i,
      message: `正在识别... ${i-30}%`
    });
  }

  // TODO: 实际实现应该返回真实的FunASR结果
  return {
    text: '这是测试识别文本',
    characters: [
      { char: '这', startMs: 0, endMs: 200, confidence: 0.95 },
      { char: '是', startMs: 200, endMs: 400, confidence: 0.98 },
      { char: '测', startMs: 400, endMs: 600, confidence: 0.92 },
      { char: '试', startMs: 600, endMs: 800, confidence: 0.94 },
    ],
  };
}

/**
 * 原子写入文件
 */
async function atomicWrite(filePath, content) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const tempFile = `${filePath}.${process.pid}.tmp`;
  await fsp.writeFile(tempFile, content, 'utf8');
  await fsp.rename(tempFile, filePath);
}

/**
 * 查找工作区根目录
 */
function findWorkspaceRoot() {
  // 向上查找包含特定标记的目录
  let current = __dirname;
  for (let i = 0; i < 10; i++) {
    const parent = path.dirname(current);
    if (parent === current) break;

    // 检查是否存在标志性目录
    if (fs.existsSync(path.join(parent, '自媒体口播神器'))) {
      return parent;
    }

    current = parent;
  }

  return null;
}

/**
 * 检查导入状态
 */
async function getImportState(projectRoot) {
  const stateFile = path.join(projectRoot, '口播来源', 'narration-import-state.json');

  try {
    const content = await fsp.readFile(stateFile, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

module.exports = {
  importNarration,
  getImportState,
  probeMedia,
};
