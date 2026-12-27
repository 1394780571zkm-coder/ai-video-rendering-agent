'use strict';

// 文本校对模块：使用GPT校对FunASR识别结果
// 结合用户原始文稿进行智能校对

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

/**
 * 校对口播文本
 * @param {Object} options 选项
 * @param {string} options.projectRoot 项目根目录
 * @param {string} options.asrText FunASR识别的原始文本
 * @param {string} options.originalManuscript 用户原始文稿
 * @param {Function} options.gptCaller GPT调用函数
 * @returns {Promise<Object>} 校对结果
 */
async function proofreadNarration(options) {
  const { projectRoot, asrText, originalManuscript, gptCaller } = options;

  if (!asrText || !gptCaller) {
    throw new Error('缺少必要参数');
  }

  // 构建校对prompt
  const prompt = buildProofreadPrompt(asrText, originalManuscript);

  // 调用GPT
  const gptResponse = await gptCaller(prompt);

  // 解析GPT响应
  const proofreadResult = parseProofreadResponse(gptResponse);

  // 保存校对结果
  await saveProofreadResult(projectRoot, {
    asrText,
    correctedText: proofreadResult.correctedText,
    corrections: proofreadResult.corrections,
    newSegments: proofreadResult.newSegments, // 用户多念的部分
    missingSegments: proofreadResult.missingSegments, // 用户漏念的部分
  });

  return proofreadResult;
}

/**
 * 构建校对prompt
 */
function buildProofreadPrompt(asrText, originalManuscript) {
  return `你是一个专业的语音识别校对助手。请校对以下内容：

# 原始文稿（用户写作的）
${originalManuscript || '（无原始文稿）'}

# ASR识别文本（实际录制时念出来的）
${asrText}

# 任务要求
1. 校对ASR识别中的错别字、同音字错误
2. 参考原始文稿，但以ASR识别的实际内容为准
3. 识别用户多念的内容（原稿中没有的）
4. 识别用户漏念的内容（原稿中有但ASR中没有的）

# 输出格式（JSON）
请输出以下JSON格式：

\`\`\`json
{
  "correctedText": "校对后的完整文本",
  "corrections": [
    {
      "original": "错误的字",
      "corrected": "正确的字",
      "position": 10,
      "reason": "同音字错误"
    }
  ],
  "newSegments": [
    {
      "text": "这段是用户多念的内容",
      "position": 50,
      "reason": "原稿中不存在"
    }
  ],
  "missingSegments": [
    {
      "text": "这段是用户漏念的内容",
      "originalPosition": 30,
      "reason": "原稿中有但用户未念"
    }
  ]
}
\`\`\`

只输出JSON，不要其他解释。`;
}

/**
 * 解析GPT响应
 */
function parseProofreadResponse(gptResponse) {
  try {
    // 提取JSON部分
    const jsonMatch = gptResponse.match(/```json\s*([\s\S]*?)\s*```/);
    const jsonStr = jsonMatch ? jsonMatch[1] : gptResponse;

    const parsed = JSON.parse(jsonStr);

    return {
      correctedText: parsed.correctedText || '',
      corrections: parsed.corrections || [],
      newSegments: parsed.newSegments || [],
      missingSegments: parsed.missingSegments || [],
    };
  } catch (err) {
    console.error('解析GPT响应失败:', err);
    throw new Error('GPT响应格式错误');
  }
}

/**
 * 保存校对结果
 */
async function saveProofreadResult(projectRoot, result) {
  const narrationDir = path.join(projectRoot, '口播来源');
  await fsp.mkdir(narrationDir, { recursive: true });

  const resultFile = path.join(narrationDir, 'proofread-result.json');

  const data = {
    version: 1,
    proofreadAt: new Date().toISOString(),
    ...result,
  };

  await atomicWrite(resultFile, JSON.stringify(data, null, 2));
}

/**
 * 加载校对结果
 */
async function loadProofreadResult(projectRoot) {
  const resultFile = path.join(projectRoot, '口播来源', 'proofread-result.json');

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
 * 原子写入文件
 */
async function atomicWrite(filePath, content) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const tempFile = `${filePath}.${process.pid}.tmp`;
  await fsp.writeFile(tempFile, content, 'utf8');
  await fsp.rename(tempFile, filePath);
}

module.exports = {
  proofreadNarration,
  loadProofreadResult,
  saveProofreadResult,
};
