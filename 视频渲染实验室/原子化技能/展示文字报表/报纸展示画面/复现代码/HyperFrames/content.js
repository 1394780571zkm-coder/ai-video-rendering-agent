window.NEWSPAPER = {
  "canvas": {
    "width": 1920,
    "height": 1080
  },
  "duration": 10,
  "image": "assets/images/classic-cleared.png",
  "contentOrigin": "依据用户报纸原子化技能需求与补充要求撰写的说明性样例",
  "groups": {
    "body": {
      "fontSize": 22,
      "fontFamily": "NewspaperLocal",
      "source": "local",
      "clearedAcrossWholePage": true
    },
    "heading": {
      "fontSize": 30,
      "fontFamily": "NewspaperLocal",
      "source": "local",
      "clearedAcrossWholePage": true
    }
  },
  "rasterTextGroups": [
    {
      "id": "masthead",
      "description": "左上刊头",
      "estimatedFontSize": 115
    },
    {
      "id": "hero",
      "description": "左侧红色主标题",
      "estimatedFontSize": 140
    },
    {
      "id": "subtitle",
      "description": "左侧主标题下副标题",
      "estimatedFontSize": 55
    },
    {
      "id": "banner",
      "description": "右侧红色横条大字",
      "estimatedFontSize": 65
    }
  ],
  "imageAudit": {
    "approvedClearedBase": true,
    "description": "AI编辑清空整页全部小标题及正文，仅保留四组大字和照片。照片内纸张属于图像纹理。"
  },
  "blocks": [
    {
      "id": "top-left",
      "text": "报纸的版面来自文稿，也回应上下文。先建立整页印象，再用镜头靠近关键文字，让内容的层次自然显现。",
      "group": "body",
      "box": {
        "x": 620,
        "y": 26,
        "width": 415,
        "height": 105
      }
    },
    {
      "id": "top-right",
      "text": "文章提供内容，图像让名词变得具体。标题、照片与正文共同构成阅读顺序。需要精读的文字，按整页同字号统一清空并重新排字，让每一栏拥有一致的字形与印刷节奏。",
      "group": "body",
      "box": {
        "x": 1080,
        "y": 26,
        "width": 800,
        "height": 106
      }
    },
    {
      "id": "right-a-title",
      "text": "版面来自内容",
      "group": "heading",
      "box": {
        "x": 1035,
        "y": 174,
        "width": 278,
        "height": 48
      }
    },
    {
      "id": "right-a",
      "text": "把用户的文字放在内容的起点。原文充足时直接编排，篇幅不足时围绕已有信息扩写，让段落在同一主题之中展开。",
      "group": "body",
      "box": {
        "x": 1035,
        "y": 230,
        "width": 278,
        "height": 196
      }
    },
    {
      "id": "right-b-title",
      "text": "名词成为图像",
      "group": "heading",
      "box": {
        "x": 1340,
        "y": 174,
        "width": 270,
        "height": 48
      }
    },
    {
      "id": "right-b",
      "text": "文章提到的物件可以成为照片，场景也可以成为拼贴。图片回应文字里的具体对象，与标题和正文一起组成报纸。",
      "group": "body",
      "box": {
        "x": 1340,
        "y": 230,
        "width": 270,
        "height": 196
      }
    },
    {
      "id": "right-c-title",
      "text": "精读保持一致",
      "group": "heading",
      "box": {
        "x": 1637,
        "y": 174,
        "width": 255,
        "height": 48
      }
    },
    {
      "id": "right-c",
      "text": "某个字号需要被读清或标注时，全页同字号文字统一清空。再用本地字体重新排入所有对应栏目，保持字形一致。",
      "group": "body",
      "box": {
        "x": 1637,
        "y": 230,
        "width": 255,
        "height": 196
      }
    },
    {
      "id": "bottom-a-title",
      "text": "整页建立印象",
      "group": "heading",
      "box": {
        "x": 23,
        "y": 798,
        "width": 249,
        "height": 50
      }
    },
    {
      "id": "bottom-a",
      "text": "报纸的纹理、色彩与图文密度共同形成第一眼的感受。装饰大字承担主题，栏线组织内容，让整页像一张可以阅读的报纸。",
      "group": "body",
      "box": {
        "x": 23,
        "y": 853,
        "width": 249,
        "height": 196
      }
    },
    {
      "id": "bottom-b-title",
      "text": "镜头靠近原文",
      "group": "heading",
      "box": {
        "x": 300,
        "y": 798,
        "width": 203,
        "height": 50
      }
    },
    {
      "id": "bottom-b",
      "text": "当叙述来到关键句，镜头从全页缓缓靠近局部。文字跟随纸面一起放大，阅读的焦点也随之从整体转向具体内容。",
      "group": "body",
      "box": {
        "x": 300,
        "y": 853,
        "width": 203,
        "height": 196
      }
    },
    {
      "id": "bottom-c-title",
      "text": "标注跟随文字",
      "group": "heading",
      "box": {
        "x": 535,
        "y": 798,
        "width": 209,
        "height": 50
      }
    },
    {
      "id": "bottom-c",
      "text": "划线和圈注从实际文字位置出发。即使段落换行，标注仍沿着对应行展开，强调的对象始终是文章里的那句话。",
      "group": "body",
      "box": {
        "x": 535,
        "y": 853,
        "width": 209,
        "height": 196
      }
    },
    {
      "id": "bottom-d-title",
      "text": "为解释腾出空间",
      "group": "heading",
      "box": {
        "x": 780,
        "y": 798,
        "width": 215,
        "height": 50
      }
    },
    {
      "id": "bottom-d",
      "text": "原文下方的文字先移动，再把解释放进留出的空位。提取重点时保留它原来的位置关系，让阅读路径清楚可见。",
      "group": "body",
      "box": {
        "x": 780,
        "y": 853,
        "width": 215,
        "height": 196
      }
    },
    {
      "id": "lead",
      "text": "需要精读的文字，整页同字号统一重排。\n字形一致，镜头靠近之后才能清楚阅读。",
      "group": "body",
      "box": {
        "x": 1045,
        "y": 575,
        "width": 815,
        "height": 105
      }
    },
    {
      "id": "lower-left",
      "text": "文字的样式应当在整张报纸中保持一致。一个栏目需要编辑时，同字号的其他栏目也需要一起处理。重新排版之后，正文仍保有自然的栏宽、行距与纸张质感。",
      "group": "body",
      "box": {
        "x": 1045,
        "y": 705,
        "width": 390,
        "height": 192
      }
    },
    {
      "id": "lower-right",
      "text": "标注的起点来自真实文字，批注窗口跟随纸面一起运动。段落移动会留下空间，解释在这个空位展开。整页与局部之间，内容始终保持连贯。",
      "group": "body",
      "box": {
        "x": 1480,
        "y": 705,
        "width": 390,
        "height": 192
      }
    }
  ],
  "actions": [
    {
      "type": "highlight",
      "block": "lead",
      "target": "整页同字号统一重排",
      "at": 3.1,
      "lineRects": [
        {
          "x": 1221,
          "y": 580,
          "width": 198,
          "height": 22
        }
      ]
    }
  ],
  "camera": {
    "x": 1450,
    "y": 745,
    "scale": 1.55,
    "at": 1.6
  },
  "returnAt": 8.5
};
