window.CARD_WIRE_PLAN = {
  "title": "复杂系统推演母版",
  "width": 1920,
  "height": 1080,
  "fps": 30,
  "duration": 18.0,
  "palette": "amber_copper",
  "mode": "full_pipeline",
  "renderScale": 1.0,
  "scanPasses": 1,
  "sliceCount": 6,
  "intersection": { "label": "共有瓶颈", "sublabel": "SHARED BOTTLENECK" },
  "cards": [
    { "eyebrow": "上游原料", "eyebrowEn": "RAW MATERIAL", "code": "01", "title": "高纯石英砂", "subtitle": "SiO2 99.999%", "diagram": "molecular_hex" },
    { "eyebrow": "特种耗材", "eyebrowEn": "SPECIALTY GAS", "code": "02", "title": "氟化氩气体", "subtitle": "ArF 193nm", "diagram": "wave_interference" },
    { "eyebrow": "核心软件", "eyebrowEn": "EDA TOOLCHAIN", "code": "03", "title": "物理验证工具", "subtitle": "DRC / LVS", "diagram": "branch_tree" },
    { "eyebrow": "基底材料", "eyebrowEn": "SUBSTRATE", "code": "04", "title": "十二寸硅片", "subtitle": "300mm WAFER", "diagram": "orbit_rings" },
    { "eyebrow": "精密光学", "eyebrowEn": "EUV OPTICS", "code": "05", "title": "反射镜组", "subtitle": "Mo/Si 40层", "diagram": "axis_strip", "inTunnel": true },
    { "eyebrow": "关键材料", "eyebrowEn": "PHOTORESIST", "code": "06", "title": "极紫外光刻胶", "subtitle": "13.5nm λ", "diagram": "matrix_grid", "inTunnel": true },
    { "eyebrow": "核心装备", "eyebrowEn": "LITHOGRAPHY", "code": "07", "title": "极紫外光刻机", "subtitle": "NA 0.33→0.55", "diagram": "step_ladder", "inTunnel": true },
    { "eyebrow": "工艺制程", "eyebrowEn": "ETCH & DEP", "code": "08", "title": "原子层刻蚀", "subtitle": "ALE / ALD", "diagram": "stem_bars", "inTunnel": true },
    { "eyebrow": "晶圆代工", "eyebrowEn": "FOUNDRY FAB", "code": "09", "title": "先进晶圆厂", "subtitle": "3nm / 2nm GAA", "diagram": "circuit_bus", "inTunnel": true },
    { "eyebrow": "先进封装", "eyebrowEn": "PACKAGING", "code": "10", "title": "硅中介层封装", "subtitle": "CoWoS / HBM", "diagram": "layered_stack", "inTunnel": true }
  ],
  "graph": {
    "gridStyle": "cartesian",
    "axisLabels": { "x": "工艺复杂度", "y": "替代周期", "z": "地域集中度" },
    "nodes": [
      { "id": "n0", "label": "高纯石英砂", "pos": [-3.4, -0.9, 2.8], "major": true },
      { "id": "n1", "label": "特种气体", "pos": [-2.6, 1.4, 2.1] },
      { "id": "n2", "label": "EDA软件", "pos": [-1.2, 2.0, -2.5] },
      { "id": "n3", "label": "大硅片", "pos": [-2.8, -1.2, -0.8] },
      { "id": "n4", "label": "极紫外光源", "pos": [-0.5, 1.6, 2.2] },
      { "id": "n5", "label": "多层反射镜", "pos": [0.4, 0.8, 0.9], "major": true },
      { "id": "n6", "label": "EUV光刻胶", "pos": [-0.6, -0.7, -1.9] },
      { "id": "n7", "label": "光刻整机", "pos": [1.8, 1.8, -0.2], "major": true },
      { "id": "n8", "label": "原子刻蚀", "pos": [1.5, -1.1, 2.4] },
      { "id": "n9", "label": "先进晶圆厂", "pos": [2.8, 0.3, -1.8], "major": true },
      { "id": "n10", "label": "HBM存储", "pos": [3.3, 1.5, 1.8] },
      { "id": "n11", "label": "先进封装", "pos": [3.5, -0.8, -0.4], "major": true }
    ],
    "edges": [
      ["n0","n3"],["n0","n5"],["n1","n6"],["n1","n8"],["n2","n9"],
      ["n3","n6"],["n3","n9"],["n4","n7"],["n5","n4"],["n5","n7"],
      ["n6","n7"],["n6","n9"],["n7","n9"],["n8","n9"],["n9","n11"],
      ["n10","n11"],["n2","n7"],["n4","n8"],["n0","n4"],["n8","n11"]
    ],
    "primaryPath": ["n0", "n5", "n7", "n9", "n11"]
  }
};
