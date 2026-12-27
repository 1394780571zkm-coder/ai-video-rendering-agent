window.CHAPING_SCENE = {
  "title": "暗黑悬浮弹幕气泡与实时纠错终端 · 旗舰参考成片",
  "duration": 10,
  "fps": 30,
  "segments": [
    {
      "type": "dialogueAndAiCleanup",
      "start": 0,
      "end": 10,
      "transition": "fade",
      "props": {
        "dotWord": "BREW",
        "hudLeft": "SIGNAL TELEMETRY // EXTRACTION CLEANUP",
        "hudRight": "LIVE FOURIER DE-NOISE",
        "termTitle": "智能手冲参数纠偏终端",
        "bubbles": [
          {
            "meta": "2026.10.05  IP:上海",
            "text": "手冲党坚持纯手工控温，全凭手感",
            "tone": "mint",
            "side": "left",
            "x": 165,
            "y": 122,
            "ry": 14,
            "rz": -1.4
          },
          {
            "meta": "2026.10.07  IP:杭州",
            "text": "早起手抖浇偏一点，整杯直接发涩",
            "tone": "white",
            "side": "right",
            "x": 895,
            "y": 242,
            "ry": -15,
            "rz": 1.2
          },
          {
            "meta": "2026.10.13  IP:成都",
            "text": "AI 咖啡机连水温曲线都能实时纠偏",
            "tone": "white",
            "side": "left",
            "x": 265,
            "y": 505,
            "ry": 13,
            "rz": -0.9
          },
          {
            "meta": "2026.10.15  IP:深圳",
            "text": "以前练控水手法，现在练精准参数",
            "tone": "white",
            "side": "right",
            "x": 1015,
            "y": 658,
            "ry": -16,
            "rz": 1.4
          },
          {
            "meta": "2026.10.18  IP:北京",
            "text": "关键是稳定复现每一杯黄金萃取",
            "tone": "mint",
            "side": "left",
            "x": 145,
            "y": 748,
            "ry": 15,
            "rz": -1.2
          }
        ],
        "waveTags": [
          {
            "label": "水温过低",
            "x": 520,
            "y": 112,
            "lineH": 132
          },
          {
            "label": "流速不稳",
            "x": 860,
            "y": 396,
            "lineH": -116
          },
          {
            "label": "闷蒸超时",
            "x": 1210,
            "y": 112,
            "lineH": 132
          }
        ],
        "rawTokens": [
          {
            "text": "96度",
            "drop": true
          },
          {
            "text": "偏苦",
            "drop": true
          },
          {
            "text": "粗磨",
            "drop": true
          },
          {
            "text": "算了",
            "drop": true
          },
          {
            "text": "92度",
            "drop": false
          },
          {
            "text": "中细磨",
            "drop": false
          },
          {
            "text": "黄金萃取",
            "drop": false
          }
        ],
        "finalSentence": "92度中细磨，黄金萃取。"
      }
    }
  ]
};
