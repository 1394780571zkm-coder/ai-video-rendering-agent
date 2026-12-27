// Generated from the skill's 参数模板.json. Ordinary runs replace only this file.
window.RELATION_GRAPH = {
  "title": "散户、中国银行与CME",
  "duration": 11.6,
  "nodes": [
    {
      "id": "bank",
      "label": "中国银行",
      "subtitle": "Bank of China",
      "weight": 1,
      "placement": "center",
      "revealAt": 4,
      "tone": "crimson",
      "cameraMove": "right"
    },
    {
      "id": "retail",
      "label": "散户",
      "subtitle": "Retail Investors",
      "weight": 0.58,
      "placement": "left",
      "revealAt": 1.25,
      "tone": "emerald",
      "cameraMove": "left"
    },
    {
      "id": "cme",
      "label": "CME",
      "subtitle": "芝加哥商品交易所",
      "weight": 0.93,
      "placement": "right",
      "revealAt": 7.25,
      "tone": "charcoal",
      "cameraMove": "right"
    },
    {
      "id": "crude-oil-product",
      "label": "原油宝",
      "subtitle": "Crude Oil Product",
      "weight": 0.46,
      "containedBy": "bank",
      "revealAt": 0.35,
      "tone": "amber"
    },
    {
      "id": "crude-oil-futures",
      "label": "原油期货",
      "subtitle": "Crude Oil Futures",
      "weight": 0.43,
      "containedBy": "cme",
      "revealAt": 7.45,
      "tone": "amber"
    }
  ],
  "relations": [
    {
      "id": "retail-bank",
      "from": "retail",
      "to": "bank",
      "kind": "parallel",
      "label": "买入 / 卖出",
      "color": "#E46C76",
      "revealAt": 4.2
    },
    {
      "id": "bank-cme",
      "from": "bank",
      "to": "cme",
      "kind": "parallel",
      "label": "做多 / 做空",
      "color": "#76D6A3",
      "revealAt": 7.5
    }
  ]
};
