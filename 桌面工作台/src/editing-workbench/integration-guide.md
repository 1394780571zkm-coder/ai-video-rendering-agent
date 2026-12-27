# 剪辑工作台集成指南

本文档说明如何将剪辑工作台集成到主应用程序中。

## 架构概述

```
主应用 (Electron)
├── 文稿助手 (manuscript-assistant)
├── 录制工作室 (recording-studio) 
└── 剪辑工作台 (editing-workbench) ← 本模块
```

## 集成步骤

### 1. Electron 主进程集成

在主进程中注册剪辑工作台窗口：

```javascript
// main.js 或 electron-main.js
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

let editingWorkbenchWindow = null;

// 创建剪辑工作台窗口
function createEditingWorkbench() {
  if (editingWorkbenchWindow) {
    editingWorkbenchWindow.focus();
    return;
  }

  editingWorkbenchWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1200,
    minHeight: 700,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    title: '剪辑工作台',
  });

  editingWorkbenchWindow.loadFile(
    path.join(__dirname, 'src/editing-workbench/editing-workbench.html')
  );

  editingWorkbenchWindow.on('closed', () => {
    editingWorkbenchWindow = null;
  });
}

// IPC 事件处理
ipcMain.handle('open-editing-workbench', () => {
  createEditingWorkbench();
});

// 从录制工作室跳转
ipcMain.handle('open-editing-with-recording', (event, recordingData) => {
  createEditingWorkbench();
  
  // 等待窗口加载完成
  editingWorkbenchWindow.webContents.once('did-finish-load', () => {
    editingWorkbenchWindow.webContents.send('load-recording', recordingData);
  });
});

// 保存项目
ipcMain.handle('save-editing-project', async (event, projectData) => {
  const { dialog } = require('electron');
  
  const { filePath } = await dialog.showSaveDialog({
    title: '保存剪辑项目',
    defaultPath: `${projectData.name}.editing-project`,
    filters: [
      { name: '剪辑项目', extensions: ['editing-project'] },
      { name: 'JSON', extensions: ['json'] },
    ],
  });

  if (filePath) {
    const fs = require('fs').promises;
    await fs.writeFile(filePath, JSON.stringify(projectData, null, 2));
    return { success: true, filePath };
  }

  return { success: false };
});

// 加载项目
ipcMain.handle('load-editing-project', async () => {
  const { dialog } = require('electron');
  
  const { filePaths } = await dialog.showOpenDialog({
    title: '打开剪辑项目',
    filters: [
      { name: '剪辑项目', extensions: ['editing-project', 'json'] },
    ],
    properties: ['openFile'],
  });

  if (filePaths.length > 0) {
    const fs = require('fs').promises;
    const content = await fs.readFile(filePaths[0], 'utf8');
    return { success: true, data: JSON.parse(content) };
  }

  return { success: false };
});

// 导出视频
ipcMain.handle('export-video', async (event, exportOptions) => {
  const { dialog } = require('electron');
  
  const { filePath } = await dialog.showSaveDialog({
    title: '导出视频',
    defaultPath: `${exportOptions.projectName}_edited.mp4`,
    filters: [
      { name: 'MP4视频', extensions: ['mp4'] },
      { name: 'MOV视频', extensions: ['mov'] },
      { name: 'AVI视频', extensions: ['avi'] },
    ],
  });

  if (filePath) {
    // 这里需要调用视频处理服务
    // 可以使用 FFmpeg 或其他视频处理库
    return { success: true, filePath };
  }

  return { success: false };
});
```

### 2. Preload 脚本

```javascript
// preload.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // 打开剪辑工作台
  openEditingWorkbench: () => ipcRenderer.invoke('open-editing-workbench'),
  
  // 从录制工作室带数据打开
  openEditingWithRecording: (recordingData) => 
    ipcRenderer.invoke('open-editing-with-recording', recordingData),
  
  // 保存项目
  saveEditingProject: (projectData) => 
    ipcRenderer.invoke('save-editing-project', projectData),
  
  // 加载项目
  loadEditingProject: () => 
    ipcRenderer.invoke('load-editing-project'),
  
  // 导出视频
  exportVideo: (exportOptions) => 
    ipcRenderer.invoke('export-video', exportOptions),
  
  // 接收录制数据
  onLoadRecording: (callback) => 
    ipcRenderer.on('load-recording', (event, data) => callback(data)),
});
```

### 3. 从录制工作室跳转

在录制工作室完成录制后，可以直接跳转到剪辑工作台：

```javascript
// recording-studio.js
async function finishRecording() {
  const recordingData = {
    videoUrl: recordedVideoUrl,
    audioUrl: recordedAudioUrl,
    duration: recordingDuration,
    manuscript: currentManuscript,
    timestamp: Date.now(),
  };

  // 保存到本地存储
  localStorage.setItem('last_recording', JSON.stringify(recordingData));

  // 跳转到剪辑工作台
  await window.electronAPI.openEditingWithRecording(recordingData);
}
```

### 4. 在剪辑工作台接收数据

```javascript
// editing-workbench.js (已实现)
constructor() {
  // ... 其他初始化代码

  // 监听录制数据
  if (window.electronAPI && window.electronAPI.onLoadRecording) {
    window.electronAPI.onLoadRecording((recordingData) => {
      this.loadRecording(recordingData);
    });
  }
}

loadRecording(recordingData) {
  // 加载视频
  this.videoPlayer.src = recordingData.videoUrl;
  this.previewOverlay.style.display = 'none';
  
  // 加载文稿
  if (recordingData.manuscript) {
    this.loadManuscript(recordingData.manuscript);
  }
  
  // 更新项目信息
  this.project.name = `录制_${new Date().toLocaleString()}`;
  this.updateProjectInfo();
}
```

### 5. 主菜单集成

在主应用菜单中添加剪辑工作台入口：

```javascript
// menu.js
const { Menu } = require('electron');

const template = [
  {
    label: '文件',
    submenu: [
      {
        label: '新建剪辑项目',
        accelerator: 'CmdOrCtrl+N',
        click: () => {
          // 打开剪辑工作台
          ipcMain.emit('open-editing-workbench');
        },
      },
      {
        label: '打开剪辑项目',
        accelerator: 'CmdOrCtrl+O',
        click: () => {
          // 打开文件选择对话框
        },
      },
    ],
  },
  {
    label: '工作台',
    submenu: [
      {
        label: '文稿助手',
        click: () => { /* 打开文稿助手 */ },
      },
      {
        label: '录制工作室',
        click: () => { /* 打开录制工作室 */ },
      },
      {
        label: '剪辑工作台',
        click: () => {
          ipcMain.emit('open-editing-workbench');
        },
      },
    ],
  },
];

const menu = Menu.buildFromTemplate(template);
Menu.setApplicationMenu(menu);
```

## 工作流集成

### 完整工作流

```
1. 文稿助手
   ↓ 创建文稿
   
2. 录制工作室
   ↓ 录制视频 + FunASR实时转录
   
3. 剪辑工作台 ← 当前
   ↓ AI分析 + 智能剪辑
   
4. 导出成品
```

### 数据流转

```javascript
// 1. 文稿助手 → 录制工作室
const manuscript = {
  units: [...],
  metadata: {...},
};
window.electronAPI.openRecorderWithManuscript(manuscript);

// 2. 录制工作室 → 剪辑工作台
const recording = {
  videoUrl: '...',
  manuscript: manuscript,
  transcription: funasrResult,
};
window.electronAPI.openEditingWithRecording(recording);

// 3. 剪辑工作台 → 导出
const editedVideo = {
  projectName: '...',
  timeline: {...},
  effects: [...],
};
window.electronAPI.exportVideo(editedVideo);
```

## FunASR 服务配置

剪辑工作台与录制工作室共享 FunASR 服务。在主进程启动时确保服务运行：

```javascript
// main.js
const { spawn } = require('child_process');
let funasrProcess = null;

function startFunASRService() {
  // 检查服务是否已运行
  const http = require('http');
  http.get('http://localhost:10095/health', (res) => {
    if (res.statusCode === 200) {
      console.log('FunASR服务已运行');
      return;
    }
  }).on('error', () => {
    // 服务未运行，启动它
    console.log('启动FunASR服务...');
    
    funasrProcess = spawn('python', [
      'FunASR/runtime/websocket/server.py',
      '--port', '10095'
    ]);

    funasrProcess.stdout.on('data', (data) => {
      console.log(`FunASR: ${data}`);
    });
  });
}

app.on('ready', () => {
  startFunASRService();
  createMainWindow();
});

app.on('quit', () => {
  if (funasrProcess) {
    funasrProcess.kill();
  }
});
```

## Claude API 配置

提供设置界面让用户配置 API 密钥：

```javascript
// settings.js
function saveAIConfig(config) {
  localStorage.setItem('ai_config', JSON.stringify({
    apiKey: config.apiKey,
    apiEndpoint: config.apiEndpoint || 'https://api.anthropic.com/v1/messages',
    model: config.model || 'claude-3-5-sonnet-20241022',
    funasrEndpoint: config.funasrEndpoint || 'http://localhost:10095',
  }));
}

function loadAIConfig() {
  const stored = localStorage.getItem('ai_config');
  return stored ? JSON.parse(stored) : null;
}
```

## 视频处理服务

剪辑工作台需要视频处理服务来应用剪辑。推荐使用 FFmpeg：

```javascript
// video-processor.js (主进程)
const ffmpeg = require('fluent-ffmpeg');

ipcMain.handle('apply-cuts', async (event, { inputPath, cuts, outputPath }) => {
  return new Promise((resolve, reject) => {
    let command = ffmpeg(inputPath);

    // 应用剪切点
    cuts.forEach((cut, index) => {
      command = command
        .setStartTime(cut.startTime)
        .setDuration(cut.duration);
    });

    command
      .output(outputPath)
      .on('end', () => resolve({ success: true }))
      .on('error', (err) => reject(err))
      .run();
  });
});
```

## 测试

### 单元测试

```bash
npm test
```

### 集成测试

1. 启动 FunASR 服务
2. 启动主应用
3. 导入测试视频
4. 运行 AI 分析
5. 验证剪辑建议
6. 导出视频

## 故障排查

### 常见问题

1. **剪辑工作台无法打开**
   - 检查文件路径是否正确
   - 查看控制台错误日志

2. **视频无法加载**
   - 检查视频格式是否支持
   - 验证文件路径访问权限

3. **AI分析失败**
   - 验证 FunASR 服务是否运行
   - 检查 Claude API 密钥是否有效
   - 查看网络连接

4. **导出失败**
   - 确认 FFmpeg 已安装
   - 检查输出路径写权限
   - 验证磁盘空间

## 性能优化

1. **视频预览**: 使用较低分辨率
2. **时间轴渲染**: 使用虚拟滚动
3. **大文件处理**: 流式处理
4. **AI分析**: 后台处理，显示进度

## 下一步

- [ ] 实现实际的视频剪切功能
- [ ] 添加更多视频效果
- [ ] 实现协同编辑
- [ ] 优化性能
