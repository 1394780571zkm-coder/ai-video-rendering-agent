import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(currentDir, "index.html");
const outputDir = process.argv[3] ? path.resolve(process.argv[3]) : path.join(currentDir, "关键帧预览");
const times = (process.argv[4] || "0.8,3.0,3.25,3.7,5.35,5.65,7.45,7.8,8.6")
  .split(",")
  .map(Number)
  .filter(Number.isFinite);
const chromePath = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => {
        try { resolve(JSON.parse(body)); }
        catch (error) { reject(error); }
      });
    }).on("error", reject);
  });
}

async function waitForChrome(port) {
  for (let index = 0; index < 120; index += 1) {
    try {
      const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
      const page = targets.find((target) => target.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await delay(100);
  }
  throw new Error("等待 Chrome DevTools 超时");
}

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const pending = new Map();
  let requestId = 0;

  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result || {});
  });

  return {
    async send(method, params = {}) {
      await opened;
      requestId += 1;
      ws.send(JSON.stringify({ id: requestId, method, params }));
      return new Promise((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
      });
    },
    close() { ws.close(); },
  };
}

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });

const port = await freePort();
const userDir = path.join(os.tmpdir(), `term-behind-subject-${Date.now()}`);
const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--allow-file-access-from-files",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDir}`,
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);

let cdp;
try {
  cdp = createCdp(await waitForChrome(port));
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Page.navigate", { url: pathToFileURL(htmlPath).href });
  await delay(700);

  const identity = await cdp.send("Runtime.evaluate", {
    expression: "document.querySelector('[data-composition-id]')?.dataset.compositionId || ''",
    returnByValue: true,
  });
  const compositionId = identity.result.value;
  if (!compositionId) throw new Error("未找到 data-composition-id");

  const ready = await cdp.send("Runtime.evaluate", {
    expression: `Boolean(window.gsap && window.__timelines && window.__timelines[${JSON.stringify(compositionId)}])`,
    returnByValue: true,
  });
  if (!ready.result.value) throw new Error(`时间线未注册：${compositionId}`);

  for (const time of times) {
    await cdp.send("Runtime.evaluate", {
      expression: `window.__timelines[${JSON.stringify(compositionId)}].time(${time}, false); document.body.offsetHeight;`,
      returnByValue: true,
    });
    const shot = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 1 },
    });
    const fileName = `frame-${time.toFixed(2).replace(".", "_")}s.png`;
    await writeFile(path.join(outputDir, fileName), Buffer.from(shot.data, "base64"));
    console.log(fileName);
  }
} finally {
  if (cdp) cdp.close();
  try { chrome.kill("SIGKILL"); } catch {}
  await delay(200);
  await rm(userDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
}
