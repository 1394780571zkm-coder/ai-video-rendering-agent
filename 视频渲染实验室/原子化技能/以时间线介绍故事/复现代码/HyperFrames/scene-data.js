window.TIMELINE_SCENE = {
  "title": "开源生态时间线叙事母工程演示",
  "duration": 28,
  "tracks": [
    {
      "id": "main_open",
      "color": "#2e9e7e",
      "z": 0,
      "startX": -10,
      "endX": 36,
      "drawStart": 0,
      "drawDuration": 1.0,
      "ticks": [
        { "x": -4, "label": "2024.08" },
        { "x": 0, "label": "2024.09" },
        { "x": 8, "label": "2024.11" },
        { "x": 16, "label": "2025.03" },
        { "x": 24, "label": "2025.10" }
      ]
    },
    {
      "id": "closed_rival",
      "color": "#161616",
      "z": 5.8,
      "startX": 6,
      "endX": 36,
      "drawStart": 10.2,
      "drawDuration": 0.9,
      "ticks": [
        { "x": 12, "label": "2024.12" },
        { "x": 20, "label": "2025.06" }
      ]
    }
  ],
  "nodes": [
    {
      "id": "n_opencore",
      "type": "standee",
      "track": "main_open",
      "x": 0,
      "zOffset": -2.2,
      "at": 0.45,
      "theme": "light",
      "meta": "2024.09 · OpenLab",
      "title": "OpenCore XL",
      "subtitle": "开源星火",
      "badge": { "text": "v0.1", "style": "outline" },
      "watermark": "OpenLab",
      "shockwaveOnEnter": true
    },
    {
      "id": "c_samples",
      "type": "counter",
      "track": "main_open",
      "x": -3.2,
      "zOffset": -1.0,
      "at": 1.2,
      "rollStart": 1.5,
      "rollDuration": 2.6,
      "from": 0,
      "to": 7500000,
      "topLabel": "训练样本数",
      "width": 4.8,
      "height": 1.5,
      "fontSize": 108
    },
    {
      "id": "n_branch_iter",
      "type": "mini_branch",
      "track": "main_open",
      "x": 4.4,
      "zOffset": -1.8,
      "at": 4.2,
      "rows": [
        { "label": "路线A", "color": "#2e9e7e", "items": ["v0.2", "v0.3", "v0.4"] },
        { "label": "路线B", "color": "#181818", "items": ["B1", "B2", "B3"] }
      ]
    },
    {
      "id": "n_pc_tower",
      "type": "model3d",
      "modelKind": "pc",
      "track": "main_open",
      "x": 8.4,
      "zOffset": -2.55,
      "at": 5.8,
      "plinth": true,
      "plinthW": 4.2,
      "plinthD": 2.6,
      "groundLabel": "个人工作站"
    },
    {
      "id": "n_closed_giant",
      "type": "standee",
      "track": "closed_rival",
      "x": 12.0,
      "zOffset": -2.2,
      "at": 11.2,
      "theme": "dark",
      "meta": "2024.12 · TitanCorp",
      "title": "TitanCloud V5",
      "subtitle": "闭源商业引擎",
      "badge": { "text": "PRO", "style": "gold" },
      "watermark": "TITAN",
      "footerTag": "CLOSED WEIGHTS"
    },
    {
      "id": "n_server_farm",
      "type": "model3d",
      "modelKind": "server_farm",
      "cols": 5,
      "rows": 3,
      "track": "closed_rival",
      "x": 17.4,
      "zOffset": -2.1,
      "at": 11.7,
      "plinth": false
    },
    {
      "id": "c_gpu_hours",
      "type": "counter",
      "track": "closed_rival",
      "x": 15.6,
      "zOffset": 1.65,
      "at": 12.1,
      "rollStart": 12.2,
      "rollDuration": 1.6,
      "from": 0,
      "to": 268800,
      "unitPill": "算力 GPU 小时",
      "unitColor": "#d9462f",
      "width": 4.8,
      "height": 1.75,
      "fontSize": 102
    },
    {
      "id": "n_hybrid_node",
      "type": "standee",
      "track": "main_open",
      "x": 22.0,
      "zOffset": -2.2,
      "at": 24.4,
      "theme": "light",
      "meta": "2025.10 · Community",
      "title": "NovaHybrid 1.0",
      "subtitle": "开源新底座",
      "badge": { "text": "Apache 2.0", "style": "green" },
      "watermark": "OPEN",
      "shockwaveOnEnter": true
    }
  ],
  "effects": [
    {
      "type": "absorb_matrix",
      "target": "n_opencore",
      "cols": 14,
      "rows": 5,
      "offsetZ": -3.1,
      "showAt": 1.0,
      "start": 1.45,
      "duration": 2.8,
      "seed": 42
    },
    {
      "type": "flame",
      "target": "n_pc_tower",
      "start": 6.3,
      "end": 7.95,
      "rampUp": true,
      "scale": 1.1
    },
    {
      "type": "explode",
      "target": "n_pc_tower",
      "detonateAt": 7.95,
      "duration": 1.75,
      "seed": 909
    }
  ],
  "overlays": [
    {
      "id": "ov_matryoshka",
      "type": "matryoshka_stack",
      "start": 14.5,
      "end": 17.5,
      "dateLabel": "2025.03.18",
      "brand": "StarFund · 众筹阶梯",
      "stepInterval": 0.25,
      "lockTitle": "LOCKED",
      "lockBadge": "STILL LOCKED",
      "layers": [
        { "tag": "TIER 1", "label": "全站解锁门槛", "value": "53,000,000", "pill": "$530,000", "greenRatio": 0.04 },
        { "tag": "TIER 2", "label": "阶梯解锁门槛", "value": "15,000,000", "pill": "$150,000", "greenRatio": 0.09 },
        { "tag": "TIER 3", "label": "内测解锁门槛", "value": "1,500,000", "pill": "$15,000", "greenRatio": 0.22 }
      ]
    },
    {
      "id": "ov_dialogue",
      "type": "dialogue_thread",
      "start": 17.7,
      "end": 20.6,
      "dateLabel": "2025.03.20",
      "messages": [
        {
          "author": "CommunityDev_01",
          "time": "2d ago",
          "avatarColor": "#d9462f",
          "text": "赞助进度条明明已经超过 100%，为什么公开权重迟迟没有上线？",
          "votes": "184"
        },
        {
          "author": "CoreMaintainer",
          "role": "官方维护者",
          "time": "1d ago",
          "avatarColor": "#2e9e7e",
          "isReply": true,
          "text": "我们承认页面规则写得含糊不清，将立刻公开清晰路线图与开放计划。",
          "votes": "312"
        }
      ],
      "highlights": [
        { "id": "msg-0", "phrase": "为什么公开权重迟迟没有上线？", "start": 18.1, "duration": 0.45 },
        { "id": "msg-1", "phrase": "将立刻公开清晰路线图与开放计划。", "start": 19.1, "duration": 0.5 }
      ]
    },
    {
      "id": "ov_arch_merge",
      "type": "architecture_merge",
      "start": 20.8,
      "end": 24.0,
      "dateLabel": "2025.10.01",
      "meta": "2025.10 · Community Alliance",
      "title": "NovaHybrid 1.0",
      "slots": [
        { "label": "核心底座", "oldOrg": "Legacy", "oldName": "Old-UNet", "newOrg": "OpenPhysics", "newName": "DiT-Base 2.0", "swapAt": 21.3 },
        { "label": "文本编码器", "oldOrg": "Legacy", "oldName": "CLIP-Small", "newOrg": "OpenLLM", "newName": "Semantic-7B", "swapAt": 22.0 },
        { "label": "高清解码器", "oldOrg": "Legacy", "oldName": "VAE · 4ch", "newOrg": "OpenVision", "newName": "HD-VAE · 16ch", "swapAt": 22.7 }
      ]
    }
  ],
  "camera": [
    { "at": 0.0, "pos": [0.8, 7.2, 10.6], "look": [0.0, 0.9, -2.0], "fov": 34 },
    { "at": 2.6, "pos": [-0.6, 8.6, 12.2], "look": [-0.5, 0.7, -2.8], "fov": 34 },
    { "at": 5.3, "pos": [4.0, 7.6, 10.8], "look": [3.5, 0.8, -1.8], "fov": 34 },
    { "at": 6.2, "pos": [9.4, 5.8, 6.8], "look": [8.2, 1.3, -2.1], "fov": 34 },
    { "at": 8.0, "pos": [9.0, 5.3, 6.2], "look": [8.2, 1.4, -2.1], "fov": 34 },
    { "at": 10.3, "pos": [10.4, 7.6, 9.6], "look": [9.2, 0.9, -1.2], "fov": 34 },
    { "at": 11.4, "pos": [15.8, 8.6, 16.4], "look": [14.8, 0.8, 4.2], "fov": 34 },
    { "at": 14.3, "pos": [16.4, 9.2, 17.2], "look": [15.2, 0.8, 4.2], "fov": 34 },
    { "at": 24.1, "pos": [22.8, 7.4, 10.8], "look": [21.8, 0.9, -2.0], "fov": 34 },
    { "at": 25.4, "pos": [22.2, 7.0, 10.2], "look": [21.8, 0.9, -2.0], "fov": 34 },
    { "at": 28.0, "pos": [12.5, 16.5, 25.5], "look": [10.5, 0.2, 1.6], "fov": 36 }
  ]
}
;
