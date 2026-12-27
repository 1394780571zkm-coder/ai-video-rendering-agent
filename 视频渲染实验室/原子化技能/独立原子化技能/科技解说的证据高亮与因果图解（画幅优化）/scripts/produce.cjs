// The same deterministic player is used in the workbench, on export and in the skill kit.
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { once } = require("node:events");
const path = require("node:path");
const fs = require("node:fs/promises");

async function run(binary, args, signal) {
  const { stdout } = await promisify(execFile)(binary, args, { signal, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
  return stdout;
}
function binaries(workspace) {
  const root = path.join(workspace, "自媒体口播神器/tools/ffmpeg/bin");
  return { ffmpeg: path.join(root, "ffmpeg.exe"), ffprobe: path.join(root, "ffprobe.exe") };
}
async function probe(tools, file, signal) {
  const info = JSON.parse(await run(tools.ffprobe, ["-v","error","-show_streams","-show_format","-of","json",file],signal));
  const video = info.streams.find(s => s.codec_type === "video" && !s.disposition?.attached_pic);
  const duration = Number(video?.duration || info.format.duration);
  if (!video || !(duration > 0 && Number.isFinite(duration))) throw Error("无法读取视频画面或时长");
  return { width: video.width, height: video.height, frames: Number(video.nb_frames), duration,
    audio: info.streams.some(s => s.codec_type === "audio") };
}
async function sheet(tools, file, dest, duration, full = false, signal) {
  const filter = full ? "fps=8:round=up" : "fps=" + (24 / duration) + ":round=up";
  const size = full ? "5x6" : "4x6";
  await run(tools.ffmpeg, ["-v","error","-nostdin","-y","-i",file,"-an","-vf",
    filter + ",scale=384:240:force_original_aspect_ratio=decrease,pad=384:240:(ow-iw)/2:(oh-ih)/2,setsar=1,tile=" + size + ":padding=2",
    ...full ? [] : ["-frames:v","1"],"-q:v","2",dest],signal);
}
async function render(tools, scene, output, engine = __dirname, progress = () => {}) {
  const { BrowserWindow } = require("electron");
  const win = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
  } });
  const fps = 30, frames = Math.ceil(scene[0].duration * fps);
  let child;
  try {
    await win.loadURL("data:text/html,<canvas></canvas>");
    const evaluate = code => win.webContents.executeJavaScript(code);
    for (const name of ["unit-scene-transform.js","unit-scene-world.js","unit-scene-player.js"]) {
      await evaluate(await fs.readFile(path.join(engine, name), "utf8") + "\n;void 0");
    }
    await evaluate("window.c=document.querySelector('canvas'); UnitScenePlayer.create(c, JSON.parse(" +
      JSON.stringify(JSON.stringify(scene)) + "),{}).then(draw=>{window.draw=draw})");
    child = spawn(tools.ffmpeg, ["-v","error","-nostdin","-f","image2pipe","-framerate",String(fps),"-i","pipe:0",
      "-an","-c:v","libx264","-g","1","-crf","14","-pix_fmt","yuv420p","-movflags","+faststart","-n",output],
      { windowsHide: true, stdio: ["pipe","ignore","pipe"] });
    let errors = "", failure;
    child.stderr.on("data", b => { errors = (errors + b).slice(-1200); });
    child.stdin.on("error", e => { failure = e; });
    const done = once(child, "close").catch(e => { failure = e; return [-1]; });
    for (let i = 0; i < frames; i++) {
      if (i % fps === 0) progress(i, frames);
      const data = await evaluate("Promise.resolve(draw(" + i / fps + ")).then(()=>c.toDataURL('image/png').split(',')[1])");
      if (failure || child.stdin.destroyed) throw failure || Error(errors || "编码已中断");
      await new Promise((resolve, reject) => child.stdin.write(Buffer.from(data, "base64"), e => e ? reject(e) : resolve()));
    }
    child.stdin.end();
    if ((await done)[0] !== 0) throw failure || Error(errors);
    const info = await probe(tools, output);
    if (info.audio || info.frames !== frames || info.width !== scene[0].width || info.height !== scene[0].height)
      throw Error("成片音轨、帧数或分辨率验收失败");
    return info;
  } finally {
    if (child && child.exitCode == null) child.kill();
    win.destroy();
  }
}
module.exports = { render, probe, binaries, run, sheet };

// Standalone entry in a published skill. Keep the master examples read-only.
module.exports.runCli = function runCli() {
  const { app } = require("electron");
  app.on("window-all-closed", () => {});
  app.whenReady().then(async () => {
    const [input, output] = process.argv.slice(-2);
    if (!input || !output) throw Error("请指定 scene.json 与新 MP4 输出路径");
    const engine = path.resolve(__dirname, "../复现代码/UnitScene");
    // Skills are also copied into project-specific snapshot directories.
    const tools = binaries(path.resolve(path.dirname(process.execPath), "../../../.."));
    let scene = JSON.parse(await fs.readFile(input, "utf8"));
    const layout = require(path.join(engine,"editorial-canvas.cjs"));
    const target = await layout.timelineCanvas(process.cwd(),input,output);
    if(target) scene=require(path.join(engine,"unit-scene-player.js")).fitScene(scene,target);
    const info = await render(tools, scene, path.resolve(output), engine);
    await sheet(tools, output, output + ".jpg", info.duration);
    await fs.writeFile(output + ".qa.json", JSON.stringify(info));
    app.quit();
  }).catch(e => { console.error(e); app.exit(1); });
};

module.exports.runCli();
