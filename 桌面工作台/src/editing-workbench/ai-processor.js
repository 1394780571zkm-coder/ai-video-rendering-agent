// AI处理器 - 使用FunASR进行语音识别
class AIProcessor {
  constructor() {
    this.apiKey = '';
    this.apiEndpoint = 'https://api.anthropic.com/v1/messages';
    this.funasrEndpoint = 'http://localhost:10095'; // FunASR本地服务端点
    this.model = 'claude-3-5-sonnet-20241022';
  }

  /**
   * 初始化AI配置
   */
  initialize(config) {
    if (config.apiKey) this.apiKey = config.apiKey;
    if (config.apiEndpoint) this.apiEndpoint = config.apiEndpoint;
    if (config.model) this.model = config.model;
    if (config.funasrEndpoint) this.funasrEndpoint = config.funasrEndpoint;
  }

  /**
   * 使用FunASR转录音频
   */
  async transcribeWithFunASR(audioBlob) {
    try {
      const formData = new FormData();
      formData.append('audio', audioBlob);
      formData.append('language', 'zh'); // 中文

      const response = await fetch(`${this.funasrEndpoint}/api/v1/asr`, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`FunASR转录失败: ${response.statusText}`);
      }

      const result = await response.json();

      // FunASR返回格式: { text: "...", segments: [...] }
      return {
        text: result.text || '',
        segments: result.segments || [],
        language: 'zh',
      };
    } catch (error) {
      console.error('FunASR转录错误:', error);
      throw new Error(`语音转文字失败: ${error.message}`);
    }
  }

  /**
   * 提取视频音频
   */
  async extractAudioFromVideo(videoUrl) {
    try {
      // 使用Web Audio API提取音频
      const response = await fetch(videoUrl);
      const arrayBuffer = await response.arrayBuffer();

      const audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

      // 转换为WAV格式
      const wavBlob = await this.audioBufferToWav(audioBuffer);

      return wavBlob;
    } catch (error) {
      console.error('提取音频失败:', error);
      throw new Error(`音频提取失败: ${error.message}`);
    }
  }

  /**
   * AudioBuffer转WAV
   */
  async audioBufferToWav(audioBuffer) {
    const numberOfChannels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const length = audioBuffer.length * numberOfChannels * 2;

    const buffer = new ArrayBuffer(44 + length);
    const view = new DataView(buffer);

    // WAV文件头
    this.writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + length, true);
    this.writeString(view, 8, 'WAVE');
    this.writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numberOfChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numberOfChannels * 2, true);
    view.setUint16(32, numberOfChannels * 2, true);
    view.setUint16(34, 16, true);
    this.writeString(view, 36, 'data');
    view.setUint32(40, length, true);

    // 写入音频数据
    const channels = [];
    for (let i = 0; i < numberOfChannels; i++) {
      channels.push(audioBuffer.getChannelData(i));
    }

    let offset = 44;
    for (let i = 0; i < audioBuffer.length; i++) {
      for (let channel = 0; channel < numberOfChannels; channel++) {
        const sample = Math.max(-1, Math.min(1, channels[channel][i]));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
        offset += 2;
      }
    }

    return new Blob([buffer], { type: 'audio/wav' });
  }

  writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }

  /**
   * 分析录制内容
   */
  async analyzeRecording(videoUrl, manuscript) {
    try {
      // 1. 提取音频
      const audioBlob = await this.extractAudioFromVideo(videoUrl);

      // 2. 使用FunASR转录
      const transcription = await this.transcribeWithFunASR(audioBlob);

      // 3. 使用Claude分析
      const analysis = await this.analyzeWithClaude(transcription, manuscript);

      return {
        transcription,
        analysis,
        editSuggestions: this.generateEditSuggestions(analysis, transcription),
      };
    } catch (error) {
      console.error('分析录制失败:', error);
      throw error;
    }
  }

  /**
   * 使用Claude分析转录内容
   */
  async analyzeWithClaude(transcription, manuscript) {
    if (!this.apiKey) {
      throw new Error('未配置Claude API密钥');
    }

    const prompt = this.buildAnalysisPrompt(transcription, manuscript);

    try {
      const response = await fetch(this.apiEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 4096,
          messages: [
            {
              role: 'user',
              content: prompt,
            },
          ],
        }),
      });

      if (!response.ok) {
        throw new Error(`Claude API请求失败: ${response.statusText}`);
      }

      const result = await response.json();
      const analysisText = result.content[0].text;

      // 解析JSON响应
      return this.parseAnalysisResponse(analysisText);
    } catch (error) {
      console.error('Claude分析失败:', error);
      throw new Error(`AI分析失败: ${error.message}`);
    }
  }

  /**
   * 构建分析提示词
   */
  buildAnalysisPrompt(transcription, manuscript) {
    const manuscriptText = manuscript.units ? manuscript.units.map(u => u.text).join('\n') : '';

    return `你是一个专业的视频剪辑助手。请分析以下录制的口播内容，并与原始文稿对比，给出剪辑建议。

原始文稿：
${manuscriptText || '（无文稿）'}

实际口播转录（带时间戳）：
${JSON.stringify(transcription.segments, null, 2)}

请分析以下方面并以JSON格式返回：

1. **整体质量评估**
   - 流畅度 (1-10分)
   - 清晰度 (1-10分)
   - 语速适中性 (1-10分)
   - 与文稿一致性 (1-10分)

2. **问题识别**
   - 口误、重复、停顿过长的位置（精确到秒）
   - 与文稿不一致的地方
   - 噪音或音质问题

3. **剪辑建议**
   - 建议删除的片段（开始时间、结束时间、原因）
   - 建议保留的优秀片段
   - 需要重录的部分

返回格式：
{
  "overallQuality": {
    "fluency": 8,
    "clarity": 9,
    "pace": 7,
    "consistency": 8,
    "score": 8.0
  },
  "issues": [
    {
      "type": "repetition|filler|pause|noise|inconsistency",
      "startTime": 12.5,
      "endTime": 15.2,
      "severity": "high|medium|low",
      "description": "问题描述"
    }
  ],
  "suggestions": [
    {
      "type": "cut|keep|retake",
      "startTime": 12.5,
      "endTime": 15.2,
      "reason": "建议原因"
    }
  ]
}`;
  }

  /**
   * 解析分析响应
   */
  parseAnalysisResponse(text) {
    try {
      // 尝试提取JSON
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }

      // 如果没有JSON，返回默认结构
      return {
        overallQuality: {
          fluency: 7,
          clarity: 7,
          pace: 7,
          consistency: 7,
          score: 7.0,
        },
        issues: [],
        suggestions: [],
      };
    } catch (error) {
      console.error('解析分析响应失败:', error);
      throw new Error('无法解析AI分析结果');
    }
  }

  /**
   * 生成剪辑建议
   */
  generateEditSuggestions(analysis, transcription) {
    const suggestions = [];

    // 从问题生成剪切建议
    analysis.issues.forEach(issue => {
      if (issue.severity === 'high') {
        suggestions.push({
          type: 'cut',
          startTime: issue.startTime,
          endTime: issue.endTime,
          reason: issue.description,
          priority: 3, // 高优先级
        });
      } else if (issue.severity === 'medium') {
        suggestions.push({
          type: 'cut',
          startTime: issue.startTime,
          endTime: issue.endTime,
          reason: issue.description,
          priority: 2, // 中优先级
        });
      }
    });

    // 从建议生成保留/重录建议
    analysis.suggestions.forEach(suggestion => {
      if (suggestion.type === 'keep') {
        suggestions.push({
          type: 'highlight',
          startTime: suggestion.startTime,
          endTime: suggestion.endTime,
          reason: suggestion.reason,
          priority: 1, // 低优先级（仅标记）
        });
      } else if (suggestion.type === 'cut') {
        suggestions.push({
          type: 'cut',
          startTime: suggestion.startTime,
          endTime: suggestion.endTime,
          reason: suggestion.reason,
          priority: 2,
        });
      }
    });

    // 按时间排序
    suggestions.sort((a, b) => a.startTime - b.startTime);

    return suggestions;
  }

  /**
   * 应用剪辑建议
   */
  async applyEditSuggestions(videoUrl, suggestions, options = {}) {
    // 这里需要调用FFmpeg或其他视频处理服务
    // 简化版：返回建议应用结果
    console.log('应用剪辑建议:', suggestions);

    return {
      success: true,
      appliedCount: suggestions.length,
      message: '剪辑建议已标记（实际应用需要视频处理服务）',
    };
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AIProcessor;
}
