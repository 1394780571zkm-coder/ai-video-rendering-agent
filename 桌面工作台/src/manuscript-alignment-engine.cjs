'use strict';

// 文稿智能对齐引擎：将原始文稿的承载内容映射到实际口播文本
// 处理多念/少念/自由发挥的情况

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

/**
 * 执行文稿智能对齐
 * @param {Object} options 选项
 * @param {string} options.projectRoot 项目根目录
 * @param {Array} options.originalUnits 原始文稿单元数组
 * @param {string} options.actualText 实际口播文本（校对后）
 * @param {Function} options.gptCaller GPT调用函数
 * @returns {Promise<Object>} 对齐结果
 */
async function alignManuscriptToNarration(options) {
  const { projectRoot, originalUnits, actualText, gptCaller } = options;

  if (!originalUnits || !actualText || !gptCaller) {
    throw new Error('缺少必要参数');
  }

  // 构建对齐prompt
  const prompt = buildAlignmentPrompt(originalUnits, actualText);

  // 调用GPT进行语义对齐
  const gptResponse = await gptCaller(prompt);

  // 解析GPT响应
  const alignmentResult = parseAlignmentResponse(gptResponse);

  // 生成左右对照数据
  const comparisonData = generateComparisonData(
    originalUnits,
    actualText,
    alignmentResult
  );

  // 保存对齐结果
  await saveAlignmentResult(projectRoot, {
    mappings: alignmentResult.mappings,
    unmatchedOriginal: alignmentResult.unmatchedOriginal,
    unmatchedActual: alignmentResult.unmatchedActual,
    comparisonData,
  });

  return {
    ...alignmentResult,
    comparisonData,
  };
}

/**
 * 构建对齐prompt
 */
function buildAlignmentPrompt(originalUnits, actualText) {
  // 提取原始文稿文本和承载内容
  const originalTexts = originalUnits.map(unit => ({
    id: unit.id,
    text: unit.text,
    hasAttachments: (unit.attachments && unit.attachments.length > 0),
    attachmentCount: unit.attachments ? unit.attachments.length : 0,
  }));

  return `你是一个文稿语义对齐专家。用户在文稿中写了原文，并在某些句子上附加了想法、资料和图片。
现在用户录制口播时，可能会多念、少念或改变某些句子。
你的任务是：将原文中的每个句子（及其承载内容）映射到实际口播的对应文本段。

# 原始文稿（每个单元可能承载了附件）
${JSON.stringify(originalTexts, null, 2)}

# 实际口播文本
${actualText}

# 任务要求
1. 为每个原始文稿单元找到实际口播中对应的文本范围（字符位置）
2. 如果用户多念/少念了某些字，仍要找到最接近的对应关系
3. 如果原文稿的某个单元在口播中完全不存在（用户漏念），标记为unmatched
4. 如果口播中有原文稿不存在的内容（用户自由发挥），标记为newSegment

# 输出格式（JSON）
\`\`\`json
{
  "mappings": [
    {
      "originalUnitId": "u001",
      "actualTextRange": { "start": 0, "end": 50 },
      "confidence": 0.95,
      "method": "auto",
      "note": "完全匹配"
    },
    {
      "originalUnitId": "u002",
      "actualTextRange": { "start": 50, "end": 120 },
      "confidence": 0.85,
      "method": "auto",
      "note": "用户多念了几个字"
    }
  ],
  "unmatchedOriginal": [
    {
      "originalUnitId": "u003",
      "reason": "用户完全漏念此句"
    }
  ],
  "unmatchedActual": [
    {
      "actualTextRange": { "start": 200, "end": 250 },
      "text": "这段是用户自由发挥的内容",
      "reason": "原文稿中不存在"
    }
  ]
}
\`\`\`

只输出JSON，不要其他解释。`;
}

/**
 * 解析GPT的对齐响应
 */
function parseAlignmentResponse(gptResponse) {
  try {
    const jsonMatch = gptResponse.match(/```json\s*([\s\S]*?)\s*```/);
    const jsonStr = jsonMatch ? jsonMatch[1] : gptResponse;

    const parsed = JSON.parse(jsonStr);

    return {
      mappings: parsed.mappings || [],
      unmatchedOriginal: parsed.unmatchedOriginal || [],
      unmatchedActual: parsed.unmatchedActual || [],
    };
  } catch (err) {
    console.error('解析GPT对齐响应失败:', err);
    throw new Error('GPT响应格式错误');
  }
}

/**
 * 生成左右对照数据（用于UI展示）
 */
function generateComparisonData(originalUnits, actualText, alignmentResult) {
  // 左侧：原始文稿单元
  const leftPanelItems = originalUnits.map(unit => {
    const mapping = alignmentResult.mappings.find(m => m.originalUnitId === unit.id);
    const isMatched = Boolean(mapping);
    const isUnmatched = alignmentResult.unmatchedOriginal.some(u => u.originalUnitId === unit.id);

    return {
      id: unit.id,
      text: unit.text,
      attachments: unit.attachments || [],
      status: isMatched ? 'matched' : (isUnmatched ? 'unmatched' : 'pending'),
      confidence: mapping?.confidence || 0,
      actualTextRange: mapping?.actualTextRange || null,
    };
  });

  // 右侧：实际口播文本（分段）
  const rightPanelSegments = [];

  // 根据mapping切分实际文本
  const sortedMappings = [...alignmentResult.mappings].sort((a, b) =>
    a.actualTextRange.start - b.actualTextRange.start
  );

  let lastEnd = 0;

  for (const mapping of sortedMappings) {
    const { start, end } = mapping.actualTextRange;

    // 检查是否有未匹配的段落（在两个mapping之间）
    if (start > lastEnd) {
      const unmatchedSegment = alignmentResult.unmatchedActual.find(
        u => u.actualTextRange.start >= lastEnd && u.actualTextRange.end <= start
      );

      if (unmatchedSegment) {
        rightPanelSegments.push({
          id: `segment_${rightPanelSegments.length + 1}`,
          text: actualText.substring(unmatchedSegment.actualTextRange.start, unmatchedSegment.actualTextRange.end),
          range: unmatchedSegment.actualTextRange,
          status: 'unmatched',
          mappedToUnitId: null,
        });
      }
    }

    // 添加已匹配的段落
    rightPanelSegments.push({
      id: `segment_${rightPanelSegments.length + 1}`,
      text: actualText.substring(start, end),
      range: { start, end },
      status: 'matched',
      mappedToUnitId: mapping.originalUnitId,
      confidence: mapping.confidence,
    });

    lastEnd = end;
  }

  // 处理最后的未匹配部分
  if (lastEnd < actualText.length) {
    rightPanelSegments.push({
      id: `segment_${rightPanelSegments.length + 1}`,
      text: actualText.substring(lastEnd),
      range: { start: lastEnd, end: actualText.length },
      status: 'unmatched',
      mappedToUnitId: null,
    });
  }

  return {
    leftPanel: leftPanelItems,
    rightPanel: rightPanelSegments,
  };
}

/**
 * 手动调整映射关系
 * @param {string} projectRoot 项目根目录
 * @param {string} originalUnitId 原始单元ID
 * @param {Object} newRange 新的文本范围 { start, end }
 */
async function adjustMapping(projectRoot, originalUnitId, newRange) {
  const result = await loadAlignmentResult(projectRoot);

  if (!result) {
    throw new Error('未找到对齐结果');
  }

  // 查找或创建映射
  let mapping = result.mappings.find(m => m.originalUnitId === originalUnitId);

  if (mapping) {
    mapping.actualTextRange = newRange;
    mapping.method = 'manual';
    mapping.confidence = 1.0;
  } else {
    result.mappings.push({
      originalUnitId,
      actualTextRange: newRange,
      confidence: 1.0,
      method: 'manual',
      note: '用户手动调整',
    });
  }

  // 从unmatchedOriginal中移除
  result.unmatchedOriginal = result.unmatchedOriginal.filter(
    u => u.originalUnitId !== originalUnitId
  );

  // 保存
  await saveAlignmentResult(projectRoot, result);

  return result;
}

/**
 * 确认对齐，生成新的文稿数据
 * @param {string} projectRoot 项目根目录
 * @param {Array} originalUnits 原始单元数组
 * @param {string} actualText 实际口播文本
 * @returns {Promise<Array>} 新的单元数组
 */
async function finalizeAlignment(projectRoot, originalUnits, actualText) {
  const result = await loadAlignmentResult(projectRoot);

  if (!result) {
    throw new Error('未找到对齐结果');
  }

  const newUnits = [];

  // 为每个mapping创建新单元
  for (const mapping of result.mappings) {
    const originalUnit = originalUnits.find(u => u.id === mapping.originalUnitId);

    if (!originalUnit) continue;

    const { start, end } = mapping.actualTextRange;
    const actualUnitText = actualText.substring(start, end);

    // 创建新单元，继承原单元的附件
    newUnits.push({
      id: originalUnit.id,
      text: actualUnitText, // 使用实际念出来的文本
      attachments: originalUnit.attachments || [], // 继承附件
      sourceMapping: {
        originalUnitId: originalUnit.id,
        originalText: originalUnit.text,
        method: mapping.method,
        confidence: mapping.confidence,
      },
    });
  }

  // 处理未匹配的实际文本（新增单元）
  for (const unmatched of result.unmatchedActual) {
    const { start, end } = unmatched.actualTextRange;
    const text = actualText.substring(start, end);

    newUnits.push({
      id: `u_new_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      text,
      attachments: [],
      sourceMapping: {
        originalUnitId: null,
        method: 'new',
        reason: unmatched.reason,
      },
    });
  }

  // 保存最终的新文稿
  await saveFinalManuscript(projectRoot, newUnits);

  return newUnits;
}

/**
 * 保存对齐结果
 */
async function saveAlignmentResult(projectRoot, result) {
  const narrationDir = path.join(projectRoot, '口播来源');
  await fsp.mkdir(narrationDir, { recursive: true });

  const resultFile = path.join(narrationDir, 'alignment-result.json');

  const data = {
    version: 1,
    alignedAt: new Date().toISOString(),
    ...result,
  };

  await atomicWrite(resultFile, JSON.stringify(data, null, 2));
}

/**
 * 加载对齐结果
 */
async function loadAlignmentResult(projectRoot) {
  const resultFile = path.join(projectRoot, '口播来源', 'alignment-result.json');

  try {
    const content = await fsp.readFile(resultFile, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

/**
 * 保存最终文稿
 */
async function saveFinalManuscript(projectRoot, newUnits) {
  const resultFile = path.join(projectRoot, '口播来源', 'final-manuscript.json');

  const data = {
    version: 1,
    finalizedAt: new Date().toISOString(),
    units: newUnits,
  };

  await atomicWrite(resultFile, JSON.stringify(data, null, 2));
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
  alignManuscriptToNarration,
  adjustMapping,
  finalizeAlignment,
  loadAlignmentResult,
  generateComparisonData,
};
