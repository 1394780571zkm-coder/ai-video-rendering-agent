'use strict';

// 口播工作流状态管理
// 用于检测和管理从"作"页面进入剪辑台的解锁状态
// 不影响现有的独立剪辑功能

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

/**
 * 获取项目的口播工作流状态
 * @param {string} projectRoot 项目根目录
 * @returns {Promise<Object|null>} 状态对象或null
 */
async function getNarrationWorkflowState(projectRoot) {
  if (!projectRoot || !fs.existsSync(projectRoot)) {
    return null;
  }

  const stateFile = path.join(projectRoot, '口播来源', 'narration-import-state.json');

  try {
    const content = await fsp.readFile(stateFile, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      // 文件不存在，表示还未导入口播
      return null;
    }
    throw err;
  }
}

/**
 * 检查剪辑台是否已解锁
 * @param {string} projectRoot 项目根目录
 * @returns {Promise<Object>} 解锁状态
 */
async function checkUnlockState(projectRoot) {
  const narrationState = await getNarrationWorkflowState(projectRoot);

  // 如果没有导入记录，返回未解锁状态
  if (!narrationState) {
    return {
      unlocked: false,
      fromWriterWorkspace: false,  // 是否从"作"页面进入
      showImportPrompt: false,      // 是否显示导入提示
      existingFeaturesEnabled: true, // 现有功能始终可用
      progress: {
        imported: false,
        edited: false,
        proofread: false,
        matched: false,
        percent: 0,
      },
    };
  }

  // 检查是否完成了所有步骤
  const unlocked = Boolean(
    narrationState.asrCompleted &&
    narrationState.editCompleted &&
    narrationState.proofreadCompleted &&
    narrationState.matchingCompleted
  );

  // 计算进度
  const steps = [
    narrationState.asrCompleted,
    narrationState.editCompleted,
    narrationState.proofreadCompleted,
    narrationState.matchingCompleted,
  ];
  const completedSteps = steps.filter(Boolean).length;
  const percent = Math.round((completedSteps / steps.length) * 100);

  return {
    unlocked,
    fromWriterWorkspace: true,
    showImportPrompt: !unlocked,
    existingFeaturesEnabled: true,
    progress: {
      imported: narrationState.asrCompleted || false,
      edited: narrationState.editCompleted || false,
      proofread: narrationState.proofreadCompleted || false,
      matched: narrationState.matchingCompleted || false,
      percent,
    },
    narrationFile: narrationState.targetFile,
    importTime: narrationState.importTime,
  };
}

/**
 * 更新工作流状态
 * @param {string} projectRoot 项目根目录
 * @param {Object} updates 更新的字段
 */
async function updateWorkflowState(projectRoot, updates) {
  const stateFile = path.join(projectRoot, '口播来源', 'narration-import-state.json');

  let state = {};

  // 读取现有状态
  try {
    const content = await fsp.readFile(stateFile, 'utf8');
    state = JSON.parse(content);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }

  // 合并更新
  const newState = {
    ...state,
    ...updates,
    lastUpdateTime: new Date().toISOString(),
  };

  // 原子写入
  await atomicWrite(stateFile, JSON.stringify(newState, null, 2));

  return newState;
}

/**
 * 标记智能剪辑完成
 */
async function markEditCompleted(projectRoot) {
  return updateWorkflowState(projectRoot, {
    editCompleted: true,
    editTime: new Date().toISOString(),
  });
}

/**
 * 标记文本校对完成
 */
async function markProofreadCompleted(projectRoot) {
  return updateWorkflowState(projectRoot, {
    proofreadCompleted: true,
    proofreadTime: new Date().toISOString(),
  });
}

/**
 * 标记内容匹配完成
 */
async function markMatchingCompleted(projectRoot) {
  return updateWorkflowState(projectRoot, {
    matchingCompleted: true,
    matchingTime: new Date().toISOString(),
  });
}

/**
 * 获取进度描述文本
 */
function getProgressText(progress) {
  if (progress.percent === 100) {
    return '✓ 剪辑台已解锁，所有功能可用';
  }

  const steps = [];
  if (!progress.imported) steps.push('☐ 导入口播原片');
  if (!progress.edited) steps.push('☐ 完成智能剪辑');
  if (!progress.proofread) steps.push('☐ 校对文本内容');
  if (!progress.matched) steps.push('☐ 匹配原文稿素材');

  return `剪辑台解锁进度: ${progress.percent}%\n${steps.join('\n')}`;
}

/**
 * 检查项目是否有文稿
 * @param {string} projectRoot 项目根目录
 * @returns {Promise<boolean>} 是否有文稿
 */
async function hasWriterContent(projectRoot) {
  try {
    // 检查是否存在.writer目录（文稿写作助手的标志）
    const writerDir = path.join(projectRoot, '.writer');
    if (!fs.existsSync(writerDir)) {
      return false;
    }

    // 检查是否有单元文件
    const unitsDir = path.join(projectRoot, 'units');
    if (!fs.existsSync(unitsDir)) {
      return false;
    }

    const units = await fsp.readdir(unitsDir);
    return units.length > 0;
  } catch (err) {
    return false;
  }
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
 * 注册主进程API
 */
function register({ ipcMain }) {
  // 获取解锁状态
  ipcMain.handle('narration-workflow:get-state', async (event, projectRoot) => {
    try {
      return await checkUnlockState(projectRoot);
    } catch (err) {
      console.error('获取口播工作流状态失败:', err);
      return {
        unlocked: false,
        fromWriterWorkspace: false,
        showImportPrompt: false,
        existingFeaturesEnabled: true,
        error: err.message,
      };
    }
  });

  // 更新状态
  ipcMain.handle('narration-workflow:update-state', async (event, projectRoot, updates) => {
    try {
      return await updateWorkflowState(projectRoot, updates);
    } catch (err) {
      console.error('更新口播工作流状态失败:', err);
      throw err;
    }
  });

  // 标记智能剪辑完成
  ipcMain.handle('narration-workflow:mark-edit-completed', async (event, projectRoot) => {
    return markEditCompleted(projectRoot);
  });

  // 标记文本校对完成
  ipcMain.handle('narration-workflow:mark-proofread-completed', async (event, projectRoot) => {
    return markProofreadCompleted(projectRoot);
  });

  // 标记内容匹配完成
  ipcMain.handle('narration-workflow:mark-matching-completed', async (event, projectRoot) => {
    return markMatchingCompleted(projectRoot);
  });

  // 检查是否有文稿内容
  ipcMain.handle('narration-workflow:has-writer-content', async (event, projectRoot) => {
    return hasWriterContent(projectRoot);
  });
}

module.exports = {
  getNarrationWorkflowState,
  checkUnlockState,
  updateWorkflowState,
  markEditCompleted,
  markProofreadCompleted,
  markMatchingCompleted,
  getProgressText,
  hasWriterContent,
  register,
};
