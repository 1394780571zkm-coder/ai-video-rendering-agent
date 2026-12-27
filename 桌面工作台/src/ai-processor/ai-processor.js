// AI剪辑处理模块
class AIProcessor {
  constructor() {
    this.apiKey = null;
    this.baseURL = 'https://api.openai.com/v1';
    this.model = 'gpt-4';
  }

  /**
   * 初始化配置
   */
  initialize(config) {
    this.apiKey = config.apiKey;
    if (config.baseURL) this.baseURL = config.baseURL;
    if (config.model) this.model = config.model;
  }

  /**
   * 分析视频音频，生成转录和剪辑点
   */
  async analyzeRecording(recordingPath, manuscript) {
    try {
      // 1. 提取音频并转录
      const transcription = await this.transcribeAudio(recordingPath);

      // 2. 对比文稿，找出口误和冗余
      const analysis = await this.compareWithManuscript(transcription, manuscript);

      // 3. 生成剪辑建议
      const editSuggestions = await this.generateEditSuggestions(analysis);

      return {
        transcription,
        analysis,
        editSuggestions,
        timestamp: Date.now(),
      };
    } catch (error) {
      console.error('分析录制失败:', error);
      throw error;
    }
  }

  /**
   * 转录音频
   */
  async transcribeAudio(recordingPath) {
    // 使用Whisper API转录音频
    try {
      const audioBuffer = await this.extractAudio(recordingPath);

      const formData = new FormData();
      formData.append('file', new Blob([audioBuffer]), 'audio.mp3');
      formData.append('model', 'whisper-1');
      formData.append('language', 'zh');
      formData.append('response_format', 'verbose_json');
      formData.append('timestamp_granularities', JSON.stringify(['word', 'segment']));

      const response = await fetch(`${this.baseURL}/audio/transcriptions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
        },
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`转录失败: ${response.status} ${response.statusText}`);
      }

      const result = await response.json();

      return {
        text: result.text,
        words: result.words || [],
        segments: result.segments || [],
        duration: result.duration,
      };
    } catch (error) {
      console.error('转录音频失败:', error);
      throw error;
    }
  }

  /**
   * 提取音频（使用FFmpeg或Web Audio API）
   */
  async extractAudio(recordingPath) {
    // 简化版：直接读取视频文件
    // 实际应用中需要使用FFmpeg提取音频
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;

      fetch(recordingPath)
        .then(res => res.blob())
        .then(blob => reader.readAsArrayBuffer(blob))
        .catch(reject);
    });
  }

  /**
   * 对比文稿分析
   */
  async compareWithManuscript(transcription, manuscript) {
    const manuscriptText = manuscript.units.map(u => u.text).join('\n');

    const prompt = `你是一个专业的视频剪辑助手。请对比以下口播转录文本和参考文稿，找出以下问题：

1. **口误**：说错的词、发音不清楚的地方
2. **重复**：重复说的句子或词语
3. **停顿**：不自然的停顿、语气词（"嗯"、"啊"等）
4. **偏离**：与文稿不符的内容
5. **优秀片段**：表达特别好的地方

# 参考文稿
${manuscriptText}

# 实际转录
${transcription.text}

# 转录时间轴
${JSON.stringify(transcription.segments, null, 2)}

请以JSON格式返回分析结果，包含以下字段：
\`\`\`json
{
  "issues": [
    {
      "type": "口误|重复|停顿|偏离",
      "severity": "high|medium|low",
      "startTime": 12.5,
      "endTime": 15.3,
      "transcribedText": "实际说的内容",
      "expectedText": "应该说的内容",
      "description": "问题描述",
      "suggestedAction": "删除|重录|保留"
    }
  ],
  "highlights": [
    {
      "startTime": 45.2,
      "endTime": 52.1,
      "text": "优秀片段的文本",
      "reason": "为什么这段好"
    }
  ],
  "overallQuality": {
    "score": 85,
    "clarity": 90,
    "fluency": 80,
    "accuracy": 85
  },
  "summary": "整体评价和建议"
}
\`\`\``;

    try {
      const response = await fetch(`${this.baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            {
              role: 'system',
              content: '你是一个专业的视频剪辑分析助手，擅长识别口播中的问题并提供剪辑建议。',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.3,
        }),
      });

      if (!response.ok) {
        throw new Error(`分析失败: ${response.status} ${response.statusText}`);
      }

      const result = await response.json();
      const analysis = JSON.parse(result.choices[0].message.content);

      return analysis;
    } catch (error) {
      console.error('对比文稿失败:', error);
      throw error;
    }
  }

  /**
   * 生成剪辑建议
   */
  async generateEditSuggestions(analysis) {
    const suggestions = [];

    // 处理每个问题，生成剪辑点
    for (const issue of analysis.issues) {
      if (issue.suggestedAction === '删除') {
        suggestions.push({
          type: 'cut',
          startTime: issue.startTime,
          endTime: issue.endTime,
          reason: issue.description,
          priority: this.getPriority(issue.severity),
          autoApply: issue.severity === 'high', // 高优先级自动应用
        });
      } else if (issue.suggestedAction === '重录') {
        suggestions.push({
          type: 'mark-for-rerecord',
          startTime: issue.startTime,
          endTime: issue.endTime,
          reason: issue.description,
          priority: this.getPriority(issue.severity),
          autoApply: false,
        });
      }
    }

    // 标记优秀片段
    for (const highlight of analysis.highlights || []) {
      suggestions.push({
        type: 'highlight',
        startTime: highlight.startTime,
        endTime: highlight.endTime,
        reason: highlight.reason,
        priority: 1,
        autoApply: false,
      });
    }

    // 按时间排序
    suggestions.sort((a, b) => a.startTime - b.startTime);

    return suggestions;
  }

  /**
   * 获取优先级数值
   */
  getPriority(severity) {
    switch (severity) {
      case 'high': return 3;
      case 'medium': return 2;
      case 'low': return 1;
      default: return 1;
    }
  }

  /**
   * 应用剪辑建议（生成剪辑后的视频）
   */
  async applyEditSuggestions(recordingPath, suggestions, options = {}) {
    try {
      // 过滤出要应用的建议
      const appliedSuggestions = suggestions.filter(s =>
        options.autoApplyAll || s.autoApply || options.selectedIds?.includes(s.id)
      );

      // 生成剪辑时间轴
      const timeline = this.generateTimeline(appliedSuggestions);

      // 调用视频处理服务（实际应该调用后端FFmpeg服务）
      const editedVideoPath = await this.processVideo(recordingPath, timeline);

      return {
        success: true,
        editedVideoPath,
        appliedSuggestions,
        timeline,
      };
    } catch (error) {
      console.error('应用剪辑建议失败:', error);
      throw error;
    }
  }

  /**
   * 生成剪辑时间轴
   */
  generateTimeline(suggestions) {
    const timeline = [];
    let currentTime = 0;

    // 获取所有要剪切的片段
    const cuts = suggestions
      .filter(s => s.type === 'cut')
      .sort((a, b) => a.startTime - b.startTime);

    for (const cut of cuts) {
      // 添加保留的片段
      if (currentTime < cut.startTime) {
        timeline.push({
          type: 'keep',
          startTime: currentTime,
          endTime: cut.startTime,
        });
      }

      // 添加删除的片段（用于记录，实际不输出）
      timeline.push({
        type: 'cut',
        startTime: cut.startTime,
        endTime: cut.endTime,
      });

      currentTime = cut.endTime;
    }

    // 添加最后的保留片段
    timeline.push({
      type: 'keep',
      startTime: currentTime,
      endTime: Infinity, // 到结尾
    });

    return timeline;
  }

  /**
   * 处理视频（简化版，实际应调用后端FFmpeg）
   */
  async processVideo(recordingPath, timeline) {
    // 这里应该调用后端服务使用FFmpeg处理视频
    // 简化版：直接返回原视频路径
    console.log('处理视频:', recordingPath, timeline);

    // 实际应该执行类似如下的FFmpeg命令：
    // ffmpeg -i input.mp4 -filter_complex "[0:v]trim=start=0:end=10,setpts=PTS-STARTPTS[v0];[0:a]atrim=start=0:end=10,asetpts=PTS-STARTPTS[a0];..." -map [v] -map [a] output.mp4

    return recordingPath.replace('.webm', '_edited.mp4');
  }

  /**
   * 生成字幕文件（SRT格式）
   */
  async generateSubtitles(transcription, outputFormat = 'srt') {
    const subtitles = [];

    for (let i = 0; i < transcription.segments.length; i++) {
      const segment = transcription.segments[i];

      if (outputFormat === 'srt') {
        subtitles.push(this.formatSRTEntry(i + 1, segment));
      } else if (outputFormat === 'vtt') {
        subtitles.push(this.formatVTTEntry(segment));
      }
    }

    return subtitles.join('\n\n');
  }

  /**
   * 格式化SRT字幕条目
   */
  formatSRTEntry(index, segment) {
    const start = this.formatTimestamp(segment.start);
    const end = this.formatTimestamp(segment.end);

    return `${index}\n${start} --> ${end}\n${segment.text}`;
  }

  /**
   * 格式化VTT字幕条目
   */
  formatVTTEntry(segment) {
    const start = this.formatTimestamp(segment.start, true);
    const end = this.formatTimestamp(segment.end, true);

    return `${start} --> ${end}\n${segment.text}`;
  }

  /**
   * 格式化时间戳
   */
  formatTimestamp(seconds, isVTT = false) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 1000);

    const separator = isVTT ? '.' : ',';

    return `${this.pad(hours)}:${this.pad(minutes)}:${this.pad(secs)}${separator}${this.pad(ms, 3)}`;
  }

  pad(num, length = 2) {
    return num.toString().padStart(length, '0');
  }

  /**
   * 智能分段建议
   */
  async suggestChapters(transcription, manuscript) {
    const prompt = `基于以下口播转录和文稿，建议视频分段点（章节）：

# 文稿
${manuscript.units.map(u => u.text).join('\n')}

# 转录
${transcription.text}

请分析内容的逻辑结构，建议合理的分段点。每个章节应该是一个完整的主题或观点。

以JSON格式返回：
\`\`\`json
{
  "chapters": [
    {
      "title": "章节标题",
      "startTime": 0,
      "endTime": 45.5,
      "summary": "本章节内容概要"
    }
  ]
}
\`\`\``;

    try {
      const response = await fetch(`${this.baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: '你是一个视频分段专家。' },
            { role: 'user', content: prompt },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.5,
        }),
      });

      const result = await response.json();
      return JSON.parse(result.choices[0].message.content);
    } catch (error) {
      console.error('生成分段建议失败:', error);
      throw error;
    }
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AIProcessor;
} else {
  window.AIProcessor = AIProcessor;
}
