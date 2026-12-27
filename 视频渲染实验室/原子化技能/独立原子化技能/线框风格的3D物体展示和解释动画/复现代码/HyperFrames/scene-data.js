window.WIREFRAME_PLAN = {
  "title": "默认线框3D展示示例",
  "width": 1280,
  "height": 720,
  "fps": 30,
  "duration": 10.0,
  "palette": "emerald_signal",
  "bloomStrength": 0.36,
  "shots": [
    {
      "id": "demo_pedestal",
      "mode": "pedestal_threshold",
      "duration": 10.0,
      "object": "tank_reactor",
      "startFill": 0.88,
      "thresholdFill": 0.80,
      "breachFill": 0.79,
      "floorBefore": "80%",
      "floorAfter": "79%",
      "caliperTitle": "有效储量",
      "caliperSub": "运行 480 周期",
      "silhouettes": ["tower_radar", "monolith_rack", "crane_gantry"],
      "callouts": ["启动备压巡检", "建议检修更换", "切换备用回路"],
      "headlineLeft": "为何止步",
      "headlineAccent": "80%"
    }
  ]
};
