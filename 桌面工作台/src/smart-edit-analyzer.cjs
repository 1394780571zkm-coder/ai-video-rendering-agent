'use strict';

// 智能剪辑分析器：分析口播原片，识别需要删除的片段（口胡、念错、停顿等）
// 基于FunASR识别结果和语义分析

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

/**
 * 分析口播原片，生成剪辑标记区域
 * @param {Object} options 分析选项
 * @param {string} options.projectRoot 项目根目录
 * @param {Array} options.transcription FunASR识别结果（带时间戳的字符数组）
 * @param {Function} options.aiAnalyzer AI分析函数（调用GPT）
 * @returns {Promise<Array>} 剪辑区域数组
 */
async function analyzeForSmartEdit(options) {
  const { projectRoot, transcription, aiAnalyzer } = options;

  if (!transcription || !transcription.characters || transcription.characters.length === 0) {
    throw new Error('缺少有效的转录数据');
  }

  const characters = transcription.characters;

  // 第一步：基于规则的初步标记
  const rulesBasedRegions = detectProblemsWithRules(characters);

  // 第二步：AI语义分析（可选，需要调用GPT）
  let aiRegions = [];
  if (aiAnalyzer && typeof aiAnalyzer === 'function') {
    aiRegions = await aiAnalyzer(transcription.text, characters);
  }

  // 合并两种标记结果
  const allRegions = mergeRegions([...rulesBasedRegions, ...aiRegions]);

  // 生成最终的黄/蓝区域列表
  const editRegions = generateEditRegions(allRegions, characters);

  // 保存标记结果
  await saveEditMarkers(projectRoot, editRegions);

  return editRegions;
}

/**
 * 基于规则检测问题片段
 * 检测：长时间停顿、重复词语、语气词（"呃"、"啊"、"嗯"）等
 */
function detectProblemsWithRules(characters) {
  const problems = [];
  const fillerWords = ['呃', '啊', '嗯', '那个', '就是', '然后'];

  for (let i = 0; i < characters.length; i++) {
    const char = characters[i];
    const nextChar = characters[i + 1];

    // 检测1：长时间停顿（超过800ms）
    if (nextChar) {
      const pauseMs = nextChar.startMs - char.endMs;
      if (pauseMs > 800) {
        problems.push({
          type: 'long_pause',
          startMs: char.endMs,
          endMs: nextChar.startMs,
          severity: pauseMs > 1500 ? 'high' : 'medium',
          reason: `停顿${Math.round(pauseMs)}ms`,
        });
      }
    }

    // 检测2：语气词
    if (fillerWords.includes(char.char)) {
      problems.push({
        type: 'filler_word',
        startMs: char.startMs,
        endMs: char.endMs,
        severity: 'low',
        reason: `语气词: ${char.char}`,
      });
    }

    // 检测3：重复词语（连续3个相同的字）
    if (i >= 2) {
      const prev1 = characters[i - 1];
      const prev2 = characters[i - 2];
      if (char.char === prev1.char && char.char === prev2.char) {
        problems.push({
          type: 'repetition',
          startMs: prev1.startMs,
          endMs: char.endMs,
          severity: 'medium',
          reason: `重复: ${char.char}${char.char}${char.char}`,
        });
      }
    }

    // 检测4：置信度过低（ASR不确定）
    if (char.confidence < 0.6) {
      problems.push({
        type: 'low_confidence',
        startMs: char.startMs,
        endMs: char.endMs,
        severity: 'low',
        reason: `识别不确定(${Math.round(char.confidence * 100)}%)`,
      });
    }
  }

  return problems;
}

/**
 * 合并重叠的区域
 */
function mergeRegions(regions) {
  if (regions.length === 0) return [];

  // 按开始时间排序
  regions.sort((a, b) => a.startMs - b.startMs);

  const merged = [];
  let current = { ...regions[0] };

  for (let i = 1; i < regions.length; i++) {
    const next = regions[i];

    // 如果区域重叠或相距很近（<300ms），则合并
    if (next.startMs <= current.endMs + 300) {
      current.endMs = Math.max(current.endMs, next.endMs);
      current.severity = current.severity === 'high' || next.severity === 'high' ? 'high' : current.severity;
      current.reason += ` + ${next.reason}`;
    } else {
      merged.push(current);
      current = { ...next };
    }
  }

  merged.push(current);
  return merged;
}

/**
 * 生成编辑区域（黄色=删除，蓝色=保留）
 */
function generateEditRegions(problems, characters) {
  if (characters.length === 0) {
    return [];
  }

  const totalDuration = characters[characters.length - 1].endMs;
  const regions = [];

  // 只标记severity为medium或high的区域为黄色（建议删除）
  const toDelete = problems.filter(p => p.severity === 'high' || p.severity === 'medium');

  // 生成区域数组
  let lastEndMs = 0;

  for (const problem of toDelete) {
    // 前面的蓝色区域（保留）
    if (problem.startMs > lastEndMs) {
      regions.push({
        id: `region_${regions.length + 1}`,
        type: 'keep',
        color: 'blue',
        startMs: lastEndMs,
        endMs: problem.startMs,
        editable: false,
      });
    }

    // 黄色区域（建议删除）
    regions.push({
      id: `region_${regions.length + 1}`,
      type: 'delete',
      color: 'yellow',
      startMs: problem.startMs,
      endMs: problem.endMs,
      reason: problem.reason,
      severity: problem.severity,
      editable: true, // 可调整边界
    });

    lastEndMs = problem.endMs;
  }

  // 最后的蓝色区域
  if (lastEndMs < totalDuration) {
    regions.push({
      id: `region_${regions.length + 1}`,
      type: 'keep',
      color: 'blue',
      startMs: lastEndMs,
      endMs: totalDuration,
      editable: false,
    });
  }

  // 如果没有任何问题，整个片段都是蓝色
  if (regions.length === 0) {
    regions.push({
      id: 'region_1',
      type: 'keep',
      color: 'blue',
      startMs: 0,
      endMs: totalDuration,
      editable: false,
    });
  }

  return regions;
}

/**
 * 保存编辑标记到文件
 */
async function saveEditMarkers(projectRoot, regions) {
  const narrationDir = path.join(projectRoot, '口播来源');
  await fsp.mkdir(narrationDir, { recursive: true });

  const markersFile = path.join(narrationDir, 'edit-markers.json');

  const data = {
    version: 1,
    createdAt: new Date().toISOString(),
    regions,
  };

  await atomicWrite(markersFile, JSON.stringify(data, null, 2));
}

/**
 * 加载已保存的编辑标记
 */
async function loadEditMarkers(projectRoot) {
  const markersFile = path.join(projectRoot, '口播来源', 'edit-markers.json');

  try {
    const content = await fsp.readFile(markersFile, 'utf8');
    const data = JSON.parse(content);
    return data.regions || [];
  } catch (err) {
    if (err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

/**
 * 更新区域边界（用户手动调整）
 * @param {string} projectRoot 项目根目录
 * @param {string} regionId 区域ID
 * @param {Object} updates 更新内容 { startMs?, endMs? }
 */
async function updateRegionBounds(projectRoot, regionId, updates) {
  const regions = await loadEditMarkers(projectRoot);

  if (!regions) {
    throw new Error('未找到编辑标记数据');
  }

  const region = regions.find(r => r.id === regionId);
  if (!region) {
    throw new Error(`未找到区域: ${regionId}`);
  }

  if (!region.editable) {
    throw new Error('该区域不可编辑');
  }

  // 更新边界
  if (typeof updates.startMs === 'number') {
    region.startMs = updates.startMs;
  }
  if (typeof updates.endMs === 'number') {
    region.endMs = updates.endMs;
  }

  // 保存更新
  await saveEditMarkers(projectRoot, regions);

  return regions;
}

/**
 * 执行实际剪辑：删除黄色区域，合并蓝色区域
 * @returns {Promise<Object>} 剪辑后的结果 { keptSegments, deletedSegments }
 */
async function executeEdit(projectRoot) {
  const regions = await loadEditMarkers(projectRoot);

  if (!regions) {
    throw new Error('未找到编辑标记数据');
  }

  const keptSegments = regions.filter(r => r.type === 'keep');
  const deletedSegments = regions.filter(r => r.type === 'delete');

  // 保存剪辑结果
  const resultFile = path.join(projectRoot, '口播来源', 'edit-result.json');

  const result = {
    editedAt: new Date().toISOString(),
    keptSegments,
    deletedSegments,
  };

  await atomicWrite(resultFile, JSON.stringify(result, null, 2));

  return result;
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

module.exports = {
  analyzeForSmartEdit,
  loadEditMarkers,
  updateRegionBounds,
  executeEdit,
  saveEditMarkers,
};
