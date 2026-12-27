window.NOUN_INTRO_DATA = {
  "canvas": {
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "duration": 13.5
  },
  "core": {
    "label": "移动信号",
    "secondary": "无线传输的入口",
    "mode": "dual",
    "icon": "signal"
  },
  "nodes": [
    {
      "id": "wave",
      "label": "无线电波",
      "secondary": "承载信息",
      "mode": "dual",
      "icon": "wave",
      "relationType": "connection",
      "relationLabel": "承载",
      "at": 3
    },
    {
      "id": "tower",
      "label": "基站覆盖",
      "secondary": "建立范围",
      "mode": "dual",
      "icon": "tower",
      "relationType": "connection",
      "relationLabel": "覆盖",
      "at": 6
    },
    {
      "id": "device",
      "label": "设备接收",
      "secondary": "完成连接",
      "mode": "dual",
      "icon": "device",
      "relationType": "connection",
      "relationLabel": "接收",
      "at": 9
    }
  ]
};
