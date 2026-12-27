# 剪辑工作台 - AI 语音识别说明

## 使用 FunASR 进行语音识别

本剪辑工作台使用 **FunASR**（阿里达摩院开源的语音识别引擎）进行口播视频的语音转文字。

### FunASR 服务配置

1. **默认端点**: `http://localhost:10095`
2. **API 路径**: `/api/v1/asr`
3. **支持语言**: 中文（zh）

### 工作流程

1. **视频导入**: 用户导入录制的口播视频
2. **音频提取**: 使用 Web Audio API 从视频中提取音频
3. **FunASR 转录**: 
   - 将音频发送到本地 FunASR 服务
   - 获取带时间戳的转录结果
4. **Claude 分析**: 
   - 将转录文本与原始文稿对比
   - 识别口误、重复、停顿等问题
   - 生成剪辑建议
5. **应用建议**: 在时间轴上标记需要剪切或保留的片段

### FunASR 服务启动

确保 FunASR 服务已启动：

```bash
# 使用 Docker 启动 FunASR 服务
docker run -d -p 10095:10095 \
  --name funasr-server \
  registry.cn-hangzhou.aliyuncs.com/funasr_repo/funasr:latest \
  /bin/bash -c "cd /workspace/FunASR/runtime/websocket && \
  nohup python server.py --port 10095 > server.log 2>&1 &"

# 或使用本地安装
cd FunASR/runtime/websocket
python server.py --port 10095
```

### API 请求格式

```javascript
const formData = new FormData();
formData.append('audio', audioBlob);
formData.append('language', 'zh');

const response = await fetch('http://localhost:10095/api/v1/asr', {
  method: 'POST',
  body: formData,
});

const result = await response.json();
// 返回: { text: "...", segments: [...] }
```

### 与 Whisper 的区别

| 特性 | FunASR | Whisper |
|------|--------|---------|
| 部署方式 | 本地服务 | 需要 API 调用或本地模型 |
| 中文识别 | 优秀（专门优化） | 良好 |
| 时间戳 | 字级别 | 片段级别 |
| 速度 | 快（本地） | 较慢（取决于模型大小） |
| 成本 | 免费 | API 收费/本地需要 GPU |

### 配置自定义端点

在应用设置中可以配置自定义的 FunASR 服务端点：

```javascript
const aiProcessor = new AIProcessor();
aiProcessor.initialize({
  funasrEndpoint: 'http://your-funasr-server:10095',
  apiKey: 'your-claude-api-key',
  model: 'claude-3-5-sonnet-20241022',
});
```

### 故障排查

**问题**: FunASR 连接失败  
**解决**: 
- 检查 FunASR 服务是否启动
- 确认端口 10095 未被占用
- 检查防火墙设置

**问题**: 转录质量不佳  
**解决**: 
- 确保音频清晰无噪音
- 检查麦克风质量
- 调整 FunASR 服务的识别参数

### 性能优化

- 视频文件建议先压缩音频再转录
- 长视频可以分段处理
- 批量处理时可以启动多个 FunASR 实例

### 相关文件

- `ai-processor.js` - AI 处理器（包含 FunASR 集成）
- `editing-workbench.js` - 主逻辑
- `editing-workbench.html` - 界面

### 未来增强

- [ ] 支持实时转录
- [ ] 多语言支持
- [ ] 说话人分离
- [ ] 情感识别
