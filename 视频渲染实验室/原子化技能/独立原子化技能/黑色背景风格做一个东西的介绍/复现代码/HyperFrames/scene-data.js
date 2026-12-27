window.DARK_TELEMETRY_PLAN = {
  "title": "精密算力模组工程评测",
  "width": 1920,
  "height": 1080,
  "duration": 18.0,
  "fps": 30,
  "palette": "emerald_obsidian",
  "breatheAmp": 0.016,
  "cadGuides": [
    { "from": [-8.5, 2.35, 0], "to": [12.5, 2.35, 0], "opacity": 0.45 },
    { "from": [-8.5, -2.35, 0], "to": [12.5, -2.35, 0], "opacity": 0.45 },
    { "from": [-0.35, -4.5, 0], "to": [-0.35, 4.5, 0], "opacity": 0.42 }
  ],
  "entities3d": [
    {
      "id": "hero_chip",
      "type": "chip_die",
      "pos": [-2.45, 0.15, 0.25],
      "scale": 1.05,
      "silkscreen": ["CORE-X9 // 3NM", "NPU 128-TILE", "HBM3E 192GB", "TDP 240W"],
      "keyframes": [
        { "at": 0, "spinY": -0.32, "tiltX": 0.22, "xray": 0, "opacity": 1 },
        { "at": 6.0, "spinY": 0.45, "tiltX": 0.15, "xray": 1.0, "opacity": 1 }
      ]
    }
  ],
  "panels": [],
  "cameraKeyframes": [
    { "at": 0, "pos": [-1.2, 0.8, 8.6], "target": [0, 0.1, 0], "roll": -10, "fov": 40 },
    { "at": 18, "pos": [0, 0.1, 8.2], "target": [0, 0.1, 0], "roll": 0, "fov": 39 }
  ],
  "impacts": [],
  "hudPins": []
};
