window.__nounNetworkInput = {
  "narrationText": "不论是早期的虚拟机、云服务，还是现在的 AI，都需要 CPU 来做协调调度。尤其是如今大家都在搞 AI 智能体，智能体的工具调用，终端、文档、浏览器和自动化工具，都需要调用 CPU 执行。",
  "narrationDurationSec": 10.8,
  "showLabels": false,
  "items": [
    {
      "id": "server",
      "noun": "虚拟机",
      "topicGroup": "infrastructure",
      "row": "bottom",
      "image": "./assets/nouns/server-rack.png",
      "x": 420,
      "y": 740,
      "size": 420,
      "at": 1.35,
      "exitAt": 5.85,
      "from": "bottom",
      "role": "item"
    },
    {
      "id": "cloud",
      "noun": "云服务",
      "topicGroup": "infrastructure",
      "row": "bottom",
      "image": "./assets/nouns/cloud-cluster.png",
      "x": 1500,
      "y": 740,
      "size": 420,
      "at": 2.35,
      "exitAt": 5.85,
      "from": "bottom",
      "role": "item"
    },
    {
      "id": "accelerator",
      "noun": "AI 加速器",
      "topicGroup": "infrastructure",
      "row": "bottom",
      "image": "./assets/nouns/ai-accelerator.png",
      "x": 960,
      "y": 740,
      "size": 420,
      "at": 3.35,
      "exitAt": 5.85,
      "from": "bottom",
      "role": "item"
    },
    {
      "id": "cpu",
      "noun": "CPU",
      "topicGroup": "core",
      "image": "./assets/nouns/cpu-anchor.png",
      "x": 960,
      "y": 280,
      "size": 440,
      "at": 4.25,
      "from": "top",
      "role": "anchor",
      "moveAt": 7.75,
      "toX": 960,
      "toY": 510,
      "toSize": 340
    },
    {
      "id": "terminal-app",
      "noun": "终端智能体",
      "topicGroup": "applications",
      "row": "bottom",
      "image": "./assets/nouns/terminal-cloud-app.png",
      "x": 450,
      "y": 860,
      "size": 360,
      "at": 6.05,
      "from": "bottom",
      "role": "item"
    },
    {
      "id": "automation-app",
      "noun": "自动化智能体",
      "topicGroup": "applications",
      "row": "bottom",
      "image": "./assets/nouns/automation-app.png",
      "x": 960,
      "y": 860,
      "size": 360,
      "at": 6.27,
      "from": "bottom",
      "role": "item"
    },
    {
      "id": "agent",
      "noun": "AI 智能体",
      "topicGroup": "applications",
      "row": "bottom",
      "image": "./assets/nouns/agent-mascot.png",
      "x": 1470,
      "y": 860,
      "size": 360,
      "at": 6.49,
      "from": "bottom",
      "role": "item"
    },
    {
      "id": "terminal",
      "noun": "终端",
      "topicGroup": "tools",
      "row": "top",
      "image": "./assets/nouns/terminal-token.png",
      "x": 390,
      "y": 190,
      "size": 300,
      "at": 7.95,
      "from": "top",
      "role": "item"
    },
    {
      "id": "document",
      "noun": "文档",
      "topicGroup": "tools",
      "row": "top",
      "image": "./assets/nouns/document-token.png",
      "x": 770,
      "y": 190,
      "size": 300,
      "at": 8.1,
      "from": "top",
      "role": "item"
    },
    {
      "id": "browser",
      "noun": "浏览器",
      "topicGroup": "tools",
      "row": "top",
      "image": "./assets/nouns/browser-token.png",
      "x": 1150,
      "y": 190,
      "size": 300,
      "at": 8.25,
      "from": "top",
      "role": "item"
    },
    {
      "id": "wrench",
      "noun": "工具",
      "topicGroup": "tools",
      "row": "top",
      "image": "./assets/nouns/wrench-token.png",
      "x": 1530,
      "y": 190,
      "size": 300,
      "at": 8.4,
      "from": "top",
      "role": "item"
    }
  ],
  "relations": [
    {
      "from": "cpu",
      "to": "terminal",
      "at": 8.98
    },
    {
      "from": "cpu",
      "to": "document",
      "at": 9.02
    },
    {
      "from": "cpu",
      "to": "browser",
      "at": 9.06
    },
    {
      "from": "cpu",
      "to": "wrench",
      "at": 9.1
    },
    {
      "from": "cpu",
      "to": "terminal-app",
      "at": 9.14
    },
    {
      "from": "cpu",
      "to": "automation-app",
      "at": 9.18
    },
    {
      "from": "cpu",
      "to": "agent",
      "at": 9.22
    }
  ]
};
