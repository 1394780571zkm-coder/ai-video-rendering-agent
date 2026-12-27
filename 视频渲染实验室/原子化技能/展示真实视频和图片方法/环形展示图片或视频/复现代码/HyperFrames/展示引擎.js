import { createRingVideoWall } from "./环形视频墙.js";

(function () {
  "use strict";

  const 默认参数 = {
    styleId: "ring-focus",
    duration: 8.8,
    fps: 30,
    canvas: { width: 1920, height: 1080 },
    focusSequence: [],
    media: [],
  };

  const root = document.getElementById("root");
  let 当前参数 = 默认参数;
  let 当前环形墙 = null;
  let 媒体记录 = [];
  let 就绪任务 = Promise.resolve();

  function 合并参数(input) {
    return {
      ...默认参数,
      ...(input || {}),
      canvas: { ...默认参数.canvas, ...(input?.canvas || {}) },
      media: Array.isArray(input?.media) ? input.media : [],
      focusSequence: Array.isArray(input?.focusSequence) ? input.focusSequence : [],
    };
  }

  function 等待视频(video) {
    if (video.readyState >= 1 && Number.isFinite(video.duration)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`等待视频元数据超时：${video.currentSrc}`)), 20000);
      const 完成 = () => {
        clearTimeout(timer);
        video.removeEventListener("error", 失败);
        video.pause();
        resolve();
      };
      const 失败 = () => {
        clearTimeout(timer);
        video.removeEventListener("loadedmetadata", 完成);
        reject(new Error(`视频加载失败：${video.currentSrc}`));
      };
      video.addEventListener("loadedmetadata", 完成, { once: true });
      video.addEventListener("error", 失败, { once: true });
      video.load();
    });
  }

  function 等待图片(image) {
    if (image.complete && image.naturalWidth > 0) {
      return typeof image.decode === "function" ? image.decode().catch(() => {}) : Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`等待图片超时：${image.src}`)), 15000);
      image.addEventListener("load", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      image.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error(`图片加载失败：${image.src}`));
      }, { once: true });
    });
  }

  function 等待全部素材() {
    return Promise.all(媒体记录.map((record) => (
      record.type === "video" ? 等待视频(record.element) : 等待图片(record.element)
    )));
  }

  function 定位视频(record, time) {
    const video = record.element;
    if (!Number.isFinite(video.duration) || video.duration <= 0) return Promise.resolve();
    const local = Math.max(0, time - record.activeStart) + record.mediaStart;
    const safeDuration = Math.max(0.04, video.duration - 0.04);
    const target = record.loop ? local % safeDuration : Math.min(local, safeDuration);
    if (Math.abs(video.currentTime - target) < 0.012 && video.readyState >= 2) {
      video.pause();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(done, 1200);
      function done() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener("seeked", done);
        video.pause();
        resolve();
      }
      video.addEventListener("seeked", done, { once: true });
      try {
        video.currentTime = target;
      } catch {
        done();
      }
    });
  }

  function 建立环形场景(config) {
    当前环形墙?.dispose();
    root.replaceChildren();
    root.style.width = `${config.canvas.width}px`;
    root.style.height = `${config.canvas.height}px`;
    root.dataset.duration = String(config.duration);
    root.dataset.style = "ring-focus";
    媒体记录 = [];

    const surface = document.createElement("div");
    surface.className = "ring-scene";
    root.appendChild(surface);
    当前环形墙 = createRingVideoWall({
      root,
      surface,
      config,
      registerVideo(record) {
        媒体记录.push(record);
      },
    });
    window.__timelines = window.__timelines || {};
    window.__timelines["ring-media-carousel"] = { duration: () => config.duration };
    就绪任务 = 等待全部素材();
  }

  window.设置真实媒体展示参数 = function (input) {
    当前参数 = 合并参数(input);
    建立环形场景(当前参数);
    return true;
  };

  window.等待真实媒体素材就绪 = function () {
    return 就绪任务;
  };

  window.设置真实媒体渲染时间 = async function (time) {
    const t = Math.max(0, Math.min(Number(time) || 0, 当前参数.duration));
    await Promise.all(媒体记录.map((record) => (
      record.type === "video" ? 定位视频(record, t) : Promise.resolve()
    )));
    当前环形墙?.renderAt(t);
    document.body.offsetHeight;
    return { overlapIssues: [] };
  };

  window.检查真实媒体文字重叠 = function () {
    return [];
  };

  window.读取真实媒体展示状态 = function () {
    return {
      styleId: "ring-focus",
      duration: 当前参数.duration,
      mediaCount: 媒体记录.length,
      timelineRegistered: Boolean(当前环形墙),
    };
  };
})();
