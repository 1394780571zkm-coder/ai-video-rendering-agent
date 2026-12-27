window.GRID_STORY = {
  "title": "美团十五年：从团购网站到科技零售平台",
  "fps": 30,
  "resolution": [
    1920,
    1080
  ],
  "world": {
    "width": 4720,
    "height": 2500,
    "minorGrid": 160
  },
  "projection": {
    "mode": "tilted-plane",
    "perspective": 1100,
    "rotateX": 11,
    "rotateY": 18,
    "rotateZ": -1.1,
    "scale": 0.86,
    "translateY": 22,
    "edgeDepth": 18
  },
  "overviewDuration": 6,
  "scenes": [
    {
      "id": "2010-start",
      "duration": 7,
      "year": "2010",
      "keyword": "起点",
      "title": "王兴与早期团队",
      "description": "从一支小团队出发，美团网在北京正式上线",
      "sourceLabel": "美团技术团队《美团十年》",
      "accent": "#f33849",
      "transition": "cut-open",
      "node": {
        "x": 120,
        "y": 180
      },
      "labelDock": "right",
      "labelRect": {
        "x": 1040,
        "y": 0,
        "w": 320,
        "h": 562
      },
      "descriptionRect": {
        "x": 0,
        "y": 562,
        "w": 1000,
        "h": 76
      },
      "camera": {
        "focusX": 800,
        "focusY": 499,
        "scale": 1.25
      },
      "media": {
        "kind": "image",
        "src": "assets/media/2010_王兴与早期团队_官方.jpg",
        "ratio": "16:9",
        "fit": "cover",
        "objectPosition": "50% 58%",
        "rect": {
          "x": 0,
          "y": 0,
          "w": 1000,
          "h": 562
        }
      }
    },
    {
      "id": "2013-delivery",
      "duration": 7,
      "year": "2013",
      "keyword": "外卖",
      "title": "进入高频生活",
      "description": "美团外卖创建，服务从团购延伸到一日三餐",
      "sourceLabel": "美团官方资料图｜业务示意",
      "accent": "#f33849",
      "transition": "camera-pan-and-coexist",
      "node": {
        "x": 1590,
        "y": 170
      },
      "labelDock": "left",
      "labelRect": {
        "x": 0,
        "y": 0,
        "w": 320,
        "h": 667
      },
      "descriptionRect": {
        "x": 360,
        "y": 667,
        "w": 1000,
        "h": 76
      },
      "camera": {
        "focusX": 2270,
        "focusY": 541,
        "scale": 1.15
      },
      "media": {
        "kind": "image",
        "src": "assets/media/2025_骑手保障_官方.jpg",
        "ratio": "3:2",
        "fit": "cover",
        "objectPosition": "50% 50%",
        "rect": {
          "x": 360,
          "y": 0,
          "w": 1000,
          "h": 667
        }
      }
    },
    {
      "id": "2015-merger",
      "duration": 7,
      "year": "2015",
      "keyword": "合并",
      "title": "两套平台汇流",
      "description": "美团与大众点评合并，本地生活平台加速整合",
      "sourceLabel": "2015.10｜官方技术资料",
      "accent": "#f33849",
      "transition": "camera-pan-and-open",
      "node": {
        "x": 3100,
        "y": 150
      },
      "labelDock": "left",
      "labelRect": {
        "x": 0,
        "y": 0,
        "w": 290,
        "h": 619
      },
      "descriptionRect": {
        "x": 330,
        "y": 619,
        "w": 1100,
        "h": 76
      },
      "camera": {
        "focusX": 3815,
        "focusY": 497,
        "scale": 1.15
      },
      "media": {
        "kind": "report",
        "ratio": "16:9",
        "rect": {
          "x": 330,
          "y": 0,
          "w": 1100,
          "h": 619
        },
        "eyebrow": "STRATEGIC MERGER / 2015.10",
        "headline": "美团 × 大众点评",
        "subhead": "共同成立新公司，连接更广阔的本地生活服务",
        "lines": [
          "用户与商户体系开始融合",
          "数据平台与业务能力逐步汇流",
          "从团购竞争走向综合服务平台"
        ]
      }
    },
    {
      "id": "2018-listing",
      "duration": 7,
      "year": "2018",
      "keyword": "上市",
      "title": "登陆港交所",
      "description": "九月二十日挂牌，资本市场见证新的增长阶段",
      "sourceLabel": "HKEX｜2018.09.20",
      "accent": "#f33849",
      "transition": "close-old-then-open",
      "node": {
        "x": 1740,
        "y": 1260
      },
      "labelDock": "left",
      "labelRect": {
        "x": 0,
        "y": 0,
        "w": 290,
        "h": 619
      },
      "descriptionRect": {
        "x": 330,
        "y": 619,
        "w": 1100,
        "h": 76
      },
      "camera": {
        "focusX": 2455,
        "focusY": 1607,
        "scale": 1.15
      },
      "media": {
        "kind": "listing",
        "ratio": "16:9",
        "rect": {
          "x": 330,
          "y": 0,
          "w": 1100,
          "h": 619
        },
        "market": "THE STOCK EXCHANGE OF HONG KONG",
        "code": "03690.HK",
        "date": "20 SEP 2018",
        "figures": [
          "MEITUAN DIANPING",
          "PUBLIC LISTING",
          "HONG KONG"
        ]
      }
    },
    {
      "id": "2024-scale",
      "duration": 7,
      "year": "2024",
      "keyword": "规模",
      "title": "即时零售成形",
      "description": "用户、商户与即时配送，共同组成庞大服务网络",
      "sourceLabel": "美团 2024 年度业绩",
      "accent": "#f33849",
      "transition": "shrink-old-open-new",
      "node": {
        "x": 80,
        "y": 1230
      },
      "labelDock": "left",
      "labelRect": {
        "x": 0,
        "y": 0,
        "w": 300,
        "h": 720
      },
      "descriptionRect": {
        "x": 340,
        "y": 720,
        "w": 1280,
        "h": 76
      },
      "camera": {
        "focusX": 890,
        "focusY": 1628,
        "scale": 1.02
      },
      "media": {
        "kind": "chart",
        "ratio": "16:9",
        "rect": {
          "x": 340,
          "y": 0,
          "w": 1280,
          "h": 720
        },
        "metrics": [
          {
            "label": "年度营收",
            "value": "3376",
            "unit": "亿元"
          },
          {
            "label": "年度交易用户",
            "value": "7.7",
            "unit": "亿"
          },
          {
            "label": "活跃商户",
            "value": "1450",
            "unit": "万"
          },
          {
            "label": "即时配送日峰值",
            "value": "9800",
            "unit": "万单"
          }
        ],
        "bars": [
          {
            "label": "营收同比增长",
            "value": 22
          },
          {
            "label": "交易网络覆盖",
            "value": 77
          },
          {
            "label": "即时配送峰值",
            "value": 98
          }
        ]
      }
    },
    {
      "id": "2025-evolution",
      "duration": 7,
      "year": "2025",
      "keyword": "进化",
      "title": "零售加科技",
      "description": "从第一单到技术投入，美团继续重构本地零售",
      "sourceLabel": "美团 2025 年度业绩",
      "accent": "#f33849",
      "transition": "multi-window-coexist",
      "node": {
        "x": 3170,
        "y": 1200
      },
      "labelDock": "left",
      "labelRect": {
        "x": 0,
        "y": 0,
        "w": 280,
        "h": 664
      },
      "descriptionRect": {
        "x": 320,
        "y": 664,
        "w": 1180,
        "h": 76
      },
      "camera": {
        "focusX": 3920,
        "focusY": 1570,
        "scale": 1.05
      },
      "media": {
        "kind": "compare",
        "ratio": "16:9",
        "rect": {
          "x": 320,
          "y": 0,
          "w": 1180,
          "h": 664
        },
        "image": {
          "src": "assets/media/2010_美团第一单_官方.png",
          "fit": "cover",
          "objectPosition": "50% 12%",
          "label": "2010｜第一单网页"
        },
        "headline": "十五年后的长期投入",
        "metrics": [
          {
            "label": "年度营收",
            "value": "3649",
            "unit": "亿元"
          },
          {
            "label": "研发投入",
            "value": "260",
            "unit": "亿元"
          }
        ],
        "tags": [
          "即时零售",
          "配送网络",
          "无人配送",
          "AI 与技术"
        ]
      }
    }
  ]
};
