import { spawn } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { 读取并校验参数 } from "./参数校验.mjs";

const 当前目录 = path.dirname(fileURLToPath(import.meta.url));
const html路径 = path.join(当前目录, "index.html");
const 参数路径 = process.argv[2] ? path.resolve(process.argv[2]) : path.join(当前目录, "示例参数_占位验证.json");
const 输出路径 = process.argv[3] ? path.resolve(process.argv[3]) : path.join(当前目录, "占位验证.mp4");
const 允许占位 = process.argv.includes("--allow-placeholder") || path.basename(参数路径).includes("占位");

const 校验 = await 读取并校验参数(参数路径, { 允许占位 });
if (!校验.ok) throw new Error(`参数校验失败：\n${校验.errors.join("\n")}`);
校验.warnings.forEach((message) => console.warn(`参数提醒：${message}`));

const 参数 = 校验.参数;
const 宽 = Number(参数.canvas?.width || 1920);
const 高 = Number(参数.canvas?.height || 1080);
const 帧率 = Number(参数.fps || 30);
const 时长 = Number(参数.duration);
const 总帧数 = Math.ceil(时长 * 帧率);
const 帧目录 = path.join(os.tmpdir(), `真实媒体展示-frames-${process.pid}-${Date.now()}`);
const chrome用户目录 = path.join(os.tmpdir(), `真实媒体展示-chrome-${process.pid}-${Date.now()}`);

function 浏览器路径() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}

const chrome路径 = 浏览器路径();
if (!chrome路径) throw new Error("找不到 Chrome 或 Edge；可通过 CHROME_PATH 指定浏览器");

function 等待(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function 空闲端口() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
    server.on("error", reject);
  });
}

function 获取Json(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
  });
}

async function 等待Chrome(port) {
  const endpoint = `http://127.0.0.1:${port}/json/list`;
  for (let i = 0; i < 160; i += 1) {
    try {
      const targets = await 获取Json(endpoint);
      const page = targets.find((target) => target.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      await 等待(200);
    }
  }
  throw new Error("等待浏览器调试端口超时");
}

function 创建Cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const task = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) task.reject(new Error(JSON.stringify(message.error)));
    else task.resolve(message.result || {});
  });
  return {
    async send(method, params = {}) {
      await opened;
      id += 1;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
    close() {
      ws.close();
    },
  };
}

function 运行(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} 退出码：${code}`));
    });
  });
}

async function 合成视频() {
  await mkdir(path.dirname(输出路径), { recursive: true });
  await 运行("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-y",
    "-framerate",
    String(帧率),
    "-i",
    path.join(帧目录, "frame_%05d.png"),
    "-t",
    String(时长),
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(帧率),
    "-movflags",
    "+faststart",
    输出路径,
  ]);
  const info = await stat(输出路径);
  if (info.size < 1024) throw new Error("渲染输出大小异常");
}

await mkdir(帧目录, { recursive: true });
const port = await 空闲端口();
const chrome = spawn(
  chrome路径,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--allow-file-access-from-files",
    "--autoplay-policy=no-user-gesture-required",
    "--force-device-scale-factor=1",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${chrome用户目录}`,
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);

let cdp;
try {
  const wsUrl = await 等待Chrome(port);
  cdp = 创建Cdp(wsUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 宽,
    height: 高,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Page.navigate", { url: pathToFileURL(html路径).href });
  await 等待(600);

  const setup = await cdp.send("Runtime.evaluate", {
    expression: `(async()=>{window.设置真实媒体展示参数(${JSON.stringify(参数)});await window.等待真实媒体素材就绪();return window.读取真实媒体展示状态();})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (!setup.result?.value?.timelineRegistered) throw new Error("时间线没有注册成功");

  for (let frame = 0; frame < 总帧数; frame += 1) {
    const t = Math.min(frame / 帧率, 时长);
    const seek = await cdp.send("Runtime.evaluate", {
      expression: `window.设置真实媒体渲染时间(${t})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (seek.exceptionDetails) throw new Error(`第 ${frame} 帧 seek 失败`);
    const overlapIssues = seek.result?.value?.overlapIssues || [];
    if (overlapIssues.length) {
      throw new Error(`第 ${frame} 帧存在文字与媒体重叠：${JSON.stringify(overlapIssues)}`);
    }
    const shot = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      clip: { x: 0, y: 0, width: 宽, height: 高, scale: 1 },
    });
    await writeFile(path.join(帧目录, `frame_${String(frame).padStart(5, "0")}.png`), Buffer.from(shot.data, "base64"));
    if (frame % Math.max(1, Math.floor(总帧数 / 10)) === 0) {
      console.log(`渲染进度：${frame}/${总帧数}`);
    }
  }

  await 合成视频();
  console.log(`渲染完成：${输出路径}`);
} finally {
  if (cdp) cdp.close();
  try {
    chrome.kill("SIGKILL");
  } catch {}
  await 等待(300);
  await rm(帧目录, { recursive: true, force: true }).catch(() => {});
  await rm(chrome用户目录, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 }).catch(() => {});
}
