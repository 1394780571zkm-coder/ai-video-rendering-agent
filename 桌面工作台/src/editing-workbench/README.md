# 剪辑工作台 - 文稿对照系统

基于AI的视频编辑工作流程，第一阶段：文稿对照系统的完整实现。

## 📋 目录

- [功能概述](#功能概述)
- [系统架构](#系统架构)
- [快速开始](#快速开始)
- [核心功能](#核心功能)
- [技术实现](#技术实现)
- [工作流程](#工作流程)
- [API文档](#api文档)

## 功能概述

文稿对照系统是剪辑工作台的第一个核心模块，实现了：

### ✅ 已完成功能

1. **语音识别集成**
   - 使用FunASR进行实时语音转文字
   - 支持时间戳标注
   - 置信度评估

2. **智能文稿对照**
   - 自动对齐识别文本与原始文稿
   - 基于语义相似度的匹配算法
   - 实时可视化对照界面

3. **交互式对照面板**
   - 左右分栏显示原始文稿与识别结果
   - SVG连线可视化匹配关系
   - 支持手动调整对照结果

4. **功能门控系统**
   - 完成文稿对照后解锁高级功能
   - 渐进式功能开放
   - 视觉反馈动画

### 🚧 待开发功能

- 粗剪模式
- 单元化管理
- 原子化技能系统
- 动画渲染引擎

## 系统架构

```
editing-workbench/
├── manuscript-alignment-core.js      # 核心对照算法
├── manuscript-alignment-ui.js        # UI组件
├── manuscript-alignment-manager.js   # 对照管理器
├── editing-workbench-main.js         # 主入口
├── styles.css                        # 完整样式
├── test.html                         # 测试页面
└── README.md                         # 本文档
```

### 模块职责

```
┌─────────────────────────────────────┐
│   EditingWorkbench (Main)           │
│   - 项目管理                         │
│   - 功能协调                         │
│   - 状态维护                         │
└────────┬────────────────────────────┘
         │
         ├─► ManuscriptAlignmentManager
         │   - 对照流程控制
         │   - UI管理
         │   - 数据持久化
         │
         ├─► ManuscriptAlignmentCore
         │   - 对照算法
         │   - 文本处理
         │   - 匹配计算
         │
         └─► AIProcessor
             - FunASR集成
             - 语音识别
```

## 快速开始

### 1. 环境准备

```bash
# 确保已安装Node.js和现代浏览器
node --version  # v14+
```

### 2. 启动测试

```bash
# 直接在浏览器中打开
open test.html

# 或者使用HTTP服务器
python -m http.server 8000
# 访问 http://localhost:8000/test.html
```

### 3. 测试流程

1. **页面加载** - 自动注入测试数据
2. **点击"文稿对照"** - 打开对照面板
3. **导入文稿** - 测试数据已自动填充
4. **开始对照** - 执行自动对照算法
5. **查看结果** - 可视化查看匹配关系
6. **确认对照** - 完成并解锁后续功能

## 核心功能

### 1. 文稿对照算法

使用多维度匹配策略：

```javascript
// 完全匹配（最高优先级）
if (spokenText === originalText) {
  score = 1.0;
}

// 包含关系匹配
if (spokenText.includes(originalText)) {
  score = 0.8;
}

// 相似度匹配（基于字符重叠）
const similarity = calculateSimilarity(spokenText, originalText);
if (similarity > 0.6) {
  score = similarity * 0.7;
}
```

### 2. 可视化对照界面

#### 左栏：原始文稿
- Markdown渲染
- 按段落/章节分组
- 突出显示已匹配内容

#### 中间：连线区域
- SVG绘制匹配关系
- 颜色编码匹配质量
- 交互式hover效果

#### 右栏：识别结果
- 按句子展示
- 显示时间戳
- 标注置信度

### 3. 功能门控

```javascript
// 初始状态：高级功能锁定
setupFeatureGates() {
  advancedFeatures.forEach(feature => {
    feature.disabled = !this.project.alignedManuscript;
  });
}

// 完成对照：解锁所有功能
unlockFullFeatures() {
  advancedFeatures.forEach(feature => {
    feature.disabled = false;
    feature.classList.add('unlocked'); // 动画效果
  });
}
```

## 技术实现

### 1. 核心算法

#### 文本分割
```javascript
splitIntoUnits(text) {
  // Markdown章节识别
  const headers = text.match(/^#{1,6}\s+.+$/gm);
  
  // 段落分割
  const paragraphs = text.split(/\n\n+/);
  
  // 句子分割
  const sentences = text.match(/[^。！？]+[。！？]/g);
  
  return { headers, paragraphs, sentences };
}
```

#### 相似度计算
```javascript
calculateSimilarity(text1, text2) {
  const chars1 = new Set(text1);
  const chars2 = new Set(text2);
  
  const intersection = [...chars1].filter(c => chars2.has(c)).length;
  const union = new Set([...chars1, ...chars2]).size;
  
  return intersection / union;
}
```

#### 对照映射
```javascript
alignManuscript() {
  const spokenUnits = this.processSpokenText();
  const originalUnits = this.processOriginalText();
  
  spokenUnits.forEach(spoken => {
    let bestMatch = null;
    let bestScore = 0;
    
    originalUnits.forEach(original => {
      const score = this.calculateMatchScore(spoken, original);
      if (score > bestScore && score > 0.6) {
        bestMatch = original;
        bestScore = score;
      }
    });
    
    if (bestMatch) {
      this.createMapping(spoken, bestMatch, bestScore);
    }
  });
}
```

### 2. UI组件

#### SVG连线渲染
```javascript
renderMappingLines() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  
  this.mappings.forEach(mapping => {
    const line = this.createBezierCurve(
      mapping.spokenUnit.position,
      mapping.originalUnit.position,
      mapping.score
    );
    svg.appendChild(line);
  });
}
```

#### 动态高度同步
```javascript
syncScrolling() {
  this.leftColumn.addEventListener('scroll', () => {
    this.updateLinePositions();
  });
  
  this.rightColumn.addEventListener('scroll', () => {
    this.updateLinePositions();
  });
}
```

### 3. 数据结构

#### 识别单元
```javascript
{
  id: 'spoken_001',
  text: '大家好，欢迎来到今天的课程',
  startTime: 0.0,
  endTime: 3.5,
  confidence: 0.95,
  matchedTo: 'original_intro_001'
}
```

#### 原始单元
```javascript
{
  id: 'original_intro_001',
  text: '欢迎大家来到今天的课程',
  type: 'paragraph',
  section: '开场白',
  matchedFrom: ['spoken_001']
}
```

#### 映射关系
```javascript
{
  spokenId: 'spoken_001',
  originalId: 'original_intro_001',
  score: 0.92,
  type: 'similarity',
  verified: true
}
```

## 工作流程

### 标准流程

```
1. 导入视频
   ↓
2. FunASR语音识别
   ↓
3. 导入原始文稿
   ↓
4. 自动对照算法
   ↓
5. 人工审核调整
   ↓
6. 确认对照结果
   ↓
7. 解锁后续功能
```

### 数据流转

```
Video File
  ↓ [FunASR]
ASR Result (sentences + timestamps)
  ↓ [splitIntoUnits]
Spoken Units
  ↓ [alignManuscript]
Mapping Data
  ↓ [confirmAlignment]
Aligned Manuscript
  ↓
Unlock Advanced Features
```

## API文档

### ManuscriptAlignmentManager

#### 构造函数
```javascript
new ManuscriptAlignmentManager(workbench)
```

#### 方法

##### openPanel()
打开对照面板

```javascript
workbench.manuscriptAlignment.openPanel();
```

##### closePanel()
关闭对照面板

```javascript
workbench.manuscriptAlignment.closePanel();
```

##### startAlignment()
开始自动对照流程

```javascript
await workbench.manuscriptAlignment.startAlignment();
```

##### confirmAlignment()
确认对照结果并解锁功能

```javascript
workbench.manuscriptAlignment.confirmAlignment();
```

### ManuscriptAlignmentCore

#### 构造函数
```javascript
new ManuscriptAlignmentCore(spokenText, originalText)
```

#### 方法

##### align()
执行对照算法

```javascript
const result = core.align();
// 返回: { mappings, spokenUnits, originalUnits, stats }
```

##### calculateSimilarity(text1, text2)
计算文本相似度

```javascript
const score = core.calculateSimilarity('你好世界', '你好');
// 返回: 0.66
```

### ManuscriptAlignmentUI

#### 构造函数
```javascript
new ManuscriptAlignmentUI(container)
```

#### 方法

##### render(data)
渲染对照界面

```javascript
ui.render({
  spokenUnits: [...],
  originalUnits: [...],
  mappings: [...]
});
```

##### updateStats(stats)
更新统计信息

```javascript
ui.updateStats({
  totalSpoken: 10,
  totalOriginal: 8,
  matched: 7
});
```

## 测试数据

### ASR结果示例

```javascript
{
  sentences: [
    {
      text: '大家好，欢迎来到今天的课程',
      start_time: 0,
      end_time: 3.5,
      confidence: 0.95
    },
    // ... more sentences
  ],
  duration: 35.5,
  language: 'zh'
}
```

### 原始文稿示例

```markdown
# 人工智能发展史

## 开场白
欢迎大家来到今天的课程，我们将一起探讨人工智能的发展历程。

## 起源
人工智能的概念最早诞生于1956年的达特茅斯会议...
```

## 开发路线图

### Phase 1: 文稿对照 ✅ (当前)
- [x] FunASR集成
- [x] 对照算法
- [x] 可视化界面
- [x] 功能门控

### Phase 2: 粗剪模式
- [ ] 标记系统
- [ ] 快捷键操作
- [ ] 实时预览

### Phase 3: 单元化管理
- [ ] 内容单元化
- [ ] 单元编辑
- [ ] 单元重组

### Phase 4: 原子化技能
- [ ] 技能定义
- [ ] 技能执行
- [ ] 技能组合

### Phase 5: 动画渲染
- [ ] 动画引擎
- [ ] 效果库
- [ ] 实时渲染

## 注意事项

### 浏览器兼容性

推荐使用：
- Chrome 90+
- Firefox 88+
- Edge 90+
- Safari 14+

### 性能优化

- 大型文稿建议分段处理
- SVG连线数量建议 < 100条
- 实时渲染使用requestAnimationFrame

### 已知问题

1. **长文稿性能** - 超过1000句可能出现卡顿
2. **中文分词** - 当前使用简单字符匹配
3. **手动调整** - 暂不支持拖拽修改映射

### 解决方案

1. 使用虚拟滚动优化长列表
2. 集成jieba分词库
3. 添加拖拽API

## 贡献指南

欢迎提交：
- Bug报告
- 功能建议
- 代码改进
- 文档完善

## 许可证

MIT License

## 联系方式

- 项目地址：`桌面工作台/src/editing-workbench/`
- 文档更新：2024

---

**下一步计划**: 实现粗剪模式，支持快速标记保留/删除区域
