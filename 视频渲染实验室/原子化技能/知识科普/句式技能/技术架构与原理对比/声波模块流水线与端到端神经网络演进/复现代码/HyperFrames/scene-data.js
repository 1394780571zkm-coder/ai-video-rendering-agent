window.CHAPING_SCENE = {
  "title": "端到端智驾感知与神经网络演进 · 旗舰参考成片",
  "duration": 12,
  "fps": 30,
  "segments": [
    {
      "type": "techArchitectureNeural",
      "start": 0,
      "end": 12,
      "transition": "fade",
      "props": {
        "heroCode": "FSD",
        "heroSub": "端到端智驾感知核心",
        "hudLeft": "AUTONOMOUS ARCHITECTURE // END-TO-END EVOLUTION",
        "hudPhases": [
          "LIVE SENSOR DECODING",
          "CASCADE PIPELINE VS END-TO-END",
          "ON-DEVICE NPU · DECISION LOCK"
        ],
        "heroSpec": "120HZ REAL-TIME ROAD SCENE PROBABILITY ENGINE",
        "signalTitle": "SENSOR STREAM",
        "signalFormat": "LIDAR · 120HZ",
        "sensorSub": "120HZ LOCKED",
        "sensorSnr": "LAT 8MS",
        "probTitle": "多目标轨迹概率解码 · PROBABILITY",
        "legacyBadge": "早期分模块流水线 · 误差逐级放大",
        "errTags": [
          "+4% 感知漏检",
          "+13% 规划迟滞",
          "+31% 级联抖动"
        ],
        "neuralBadge": "端到端神经网络 · 统一联合优化",
        "npuTag": "ON-DEVICE NPU",
        "npuTitle": "车端轻量化压缩",
        "npuDie": "NPU DIE · INT4",
        "npuLat": "12MS LOCAL",
        "npuZero": "ZERO CLOUD LATENCY",
        "offlineBadge": "✓ 离网毫秒决策",
        "cloudOffLabel": "无需云端回传",
        "contextTag": "CONTEXTUAL DECISION",
        "contextTitle": "大模型复杂路况联合判别",
        "scoreTitle": "ACTION SCORING",
        "sensorIcon": "radar",
        "probs": [
          {
            "text": "前方慢车并线",
            "pct": 21,
            "win": false
          },
          {
            "text": "行人鬼探头制动",
            "pct": 68,
            "win": true
          },
          {
            "text": "旁车误报阴影",
            "pct": 11,
            "win": false
          }
        ],
        "modules": [
          "感知检测",
          "路径规划",
          "规控执行"
        ],
        "forkWords": [
          {
            "word": "加速",
            "score": "0.08",
            "win": false
          },
          {
            "word": "礼让",
            "score": "0.97",
            "win": true
          },
          {
            "word": "变道",
            "score": "0.05",
            "win": false
          }
        ],
        "slotPrefix": "遇斑马线",
        "slotAnswer": "礼让",
        "slotSuffix": "平稳刹停"
      }
    }
  ]
};
