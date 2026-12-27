#!/usr/bin/env python3
"""Track a speaker and export text that is occluded by the moving person."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import urllib.request

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps


RVM_URL = "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx"
RVM_SHA256 = "88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828"
DEFAULT_RVM_MODEL = Path.home() / ".cache" / "speech-behind-person" / "models" / "rvm_mobilenetv3_fp32.onnx"
DEFAULT_MAT_SOURCE = Path.home() / ".cache" / "speech-behind-person" / "MatAnyone2"
DEFAULT_MAT_MODEL = Path.home() / ".cache" / "speech-behind-person" / "models" / "matanyone2.pth"
MAT_SHA256 = "5e9821e4087231427376b437c85bb6e072b41e582314f06fd524f75bc4af5914"


def command(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def probe(video):
    info = json.loads(command("ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(video)))
    stream = next(s for s in info["streams"] if s["codec_type"] == "video")
    num, den = (int(v) for v in stream.get("avg_frame_rate", "0/1").split("/"))
    if not num or not den:
        raise ValueError("无法确定视频帧率")
    return {
        "width": int(stream["width"]),
        "height": int(stream["height"]),
        "fps": num / den,
        "fps_expr": f"{num}/{den}",
        "duration": float(info["format"]["duration"]),
        "audio": any(s["codec_type"] == "audio" for s in info["streams"]),
    }


def run_ffmpeg(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)], check=True)


def analysis_size(meta, requested_width):
    width = min(meta["width"], requested_width)
    width -= width % 2
    height = round(width * meta["height"] / meta["width"] / 2) * 2
    return width, height


def ensure_rvm_model(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        partial = path.with_suffix(".download")
        urllib.request.urlretrieve(RVM_URL, partial)
        partial.replace(path)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != RVM_SHA256:
        raise ValueError(f"RVM 权重校验失败：{path}")


def save_mask(mask, folder, index):
    Image.fromarray(mask, "L").save(folder / f"{index:05d}.png", optimize=True)


def rvm_masks(video, meta, size, folder, model_path, ratio, max_frames=None):
    import onnxruntime as ort

    ensure_rvm_model(model_path)
    session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    session.set_providers(["CPUExecutionProvider"])
    width, height = size
    decode_args = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(video),
        "-vf", f"fps={meta['fps_expr']},scale={width}:{height}:flags=lanczos",
    ]
    if max_frames is not None:
        decode_args.extend(["-frames:v", str(max_frames)])
    decode_args.extend(["-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"])
    decoder = subprocess.Popen(decode_args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    frame_bytes = width * height * 3
    recurrent = [np.zeros((1, 1, 1, 1), dtype=np.float32) for _ in range(4)]
    areas = []
    index = 0
    while True:
        frame = decoder.stdout.read(frame_bytes)
        if not frame:
            break
        if len(frame) != frame_bytes:
            raise RuntimeError(f"第 {index} 帧未完整解码")
        rgb = np.frombuffer(frame, dtype=np.uint8).reshape(height, width, 3)
        src = np.ascontiguousarray(rgb.transpose(2, 0, 1)[None] / 255.0, dtype=np.float32)
        results = session.run(None, {
            "src": src,
            "r1i": recurrent[0], "r2i": recurrent[1],
            "r3i": recurrent[2], "r4i": recurrent[3],
            "downsample_ratio": np.array([ratio], dtype=np.float32),
        })
        recurrent = results[2:]
        alpha = np.uint8(np.clip(results[1][0, 0], 0, 1) * 255 + 0.5)
        save_mask(alpha, folder, index)
        areas.append(float(np.mean(alpha) / 255))
        index += 1
        if index % 30 == 0:
            print(f"RVM 已处理 {index} 帧", flush=True)
    stderr = decoder.stderr.read().decode("utf-8", errors="replace")
    if decoder.wait() != 0:
        raise RuntimeError(f"FFmpeg 解码失败：{stderr[-1000:]}")
    return areas


def matanyone2_masks(video, meta, size, folder, model_path, source, rvm_model, ratio, warmup):
    if not source.is_dir():
        raise FileNotFoundError(f"找不到 MatAnyone 2 官方源码：{source}")
    if not model_path.is_file():
        raise FileNotFoundError(f"找不到 MatAnyone 2 官方权重：{model_path}")
    if hashlib.sha256(model_path.read_bytes()).hexdigest() != MAT_SHA256:
        raise ValueError(f"MatAnyone 2 权重校验失败：{model_path}")
    sys.path.insert(0, str(source))
    import torch
    from matanyone2.inference.inference_core import InferenceCore
    from matanyone2.utils.get_default_model import get_matanyone2_model

    if not torch.cuda.is_available():
        raise RuntimeError("MatAnyone 2 当前工作流需要可用的 CUDA GPU")
    rvm_masks(video, meta, size, folder, rvm_model, ratio, max_frames=1)
    width, height = size
    seed = np.asarray(Image.open(folder / "00000.png").convert("L"))
    seed = torch.from_numpy((seed >= 128).astype(np.float32) * 255).to("cuda")
    network = get_matanyone2_model(str(model_path), torch.device("cuda"))
    processor = InferenceCore(network, cfg=network.cfg)
    decoder = subprocess.Popen([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(video),
        "-vf", f"fps={meta['fps_expr']},scale={width}:{height}:flags=lanczos",
        "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    frame_bytes = width * height * 3
    areas = []
    index = 0
    with torch.inference_mode(), torch.amp.autocast("cuda"):
        while frame := decoder.stdout.read(frame_bytes):
            if len(frame) != frame_bytes:
                raise RuntimeError(f"MatAnyone 2 第 {index} 帧未完整解码")
            rgb = np.frombuffer(frame, dtype=np.uint8).reshape(height, width, 3).copy()
            image = torch.from_numpy(rgb).permute(2, 0, 1).float().to("cuda") / 255
            if index == 0:
                processor.step(image, seed, objects=[1])
                for _ in range(warmup):
                    probability = processor.step(image, first_frame_pred=True)
            else:
                probability = processor.step(image)
            alpha = processor.output_prob_to_mask(probability).float().clamp(0, 1)
            matte = np.uint8(alpha.cpu().numpy() * 255 + 0.5)
            if matte.shape != (height, width):
                raise RuntimeError(f"MatAnyone 2 第 {index} 帧遮罩尺寸错误：{matte.shape}")
            save_mask(matte, folder, index)
            areas.append(float(np.mean(matte) / 255))
            index += 1
            if index % 30 == 0:
                print(f"MatAnyone 2 已处理 {index} 帧", flush=True)
    stderr = decoder.stderr.read().decode("utf-8", errors="replace")
    if decoder.wait() != 0:
        raise RuntimeError(f"FFmpeg 解码失败：{stderr[-1000:]}")
    return areas


def make_text_layer(size, value, font_path, font_size, color, x, y, letter_gap):
    width, height = size
    image = Image.new("RGBA", size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(str(font_path), font_size)
    if x is None:
        x = round(width * 0.31)
    if y is None:
        y = round(height * 0.23)
    if letter_gap:
        for index, char in enumerate(value):
            draw.text((x + index * (font_size + letter_gap), y), char, font=font,
                      fill=color, stroke_width=4, stroke_fill="#341d1b")
    else:
        draw.text((x, y), value, font=font, fill=color, stroke_width=4, stroke_fill="#341d1b")
    return image


def overlay_frames(mask_folder, overlay_folder, meta, text_layer, frame_count):
    overlay_folder.mkdir(parents=True, exist_ok=True)
    width, height = text_layer.size
    text_alpha = text_layer.getchannel("A")
    for index in range(frame_count):
        mask_path = mask_folder / f"{index:05d}.png"
        if not mask_path.exists():
            raise FileNotFoundError(f"缺少遮罩帧：{mask_path}")
        mask = Image.open(mask_path).convert("L").resize((width, height), Image.Resampling.BILINEAR)
        mask = mask.filter(ImageFilter.GaussianBlur(1.0))
        visible_alpha = ImageChops.multiply(text_alpha, ImageOps.invert(mask))
        output = text_layer.copy()
        output.putalpha(visible_alpha)
        output.save(overlay_folder / f"{index:05d}.png", optimize=True)


def encode_outputs(video, output, overlay_folder, meta, frame_count):
    overlay_video = output.parent / f"{output.stem}_透明文字.mov"
    run_ffmpeg("-framerate", meta["fps_expr"], "-i", overlay_folder / "%05d.png",
               "-frames:v", frame_count, "-c:v", "prores_ks", "-profile:v", "4",
               "-pix_fmt", "yuva444p10le", overlay_video)
    run_ffmpeg("-i", video, "-framerate", meta["fps_expr"], "-i", overlay_folder / "%05d.png",
               "-filter_complex", "[0:v][1:v]overlay=0:0:shortest=1:format=auto,format=yuv420p[v]",
               "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-preset", "medium",
               "-crf", "18", "-c:a", "copy",
               "-movflags", "+faststart", output)
    return overlay_video


def main():
    parser = argparse.ArgumentParser(description="连续跟踪口播人物，制作人物后景透明文字与带原声预览")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--text", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--backend", choices=["matanyone2", "rvm"], default="matanyone2")
    parser.add_argument("--mat-source", type=Path, default=DEFAULT_MAT_SOURCE)
    parser.add_argument("--mat-checkpoint", type=Path, default=DEFAULT_MAT_MODEL)
    parser.add_argument("--mat-warmup", type=int, default=10)
    parser.add_argument("--rvm-model", type=Path, default=DEFAULT_RVM_MODEL)
    parser.add_argument("--analysis-width", type=int, default=960)
    parser.add_argument("--rvm-ratio", type=float, default=0.5)
    parser.add_argument("--font", type=Path, default=Path("C:/Windows/Fonts/msyhbd.ttc"))
    parser.add_argument("--font-size", type=int, default=480)
    parser.add_argument("--color", default="#e94734")
    parser.add_argument("--x", type=int)
    parser.add_argument("--y", type=int)
    parser.add_argument("--letter-gap", type=int, default=0)
    args = parser.parse_args()
    video = args.input.resolve()
    if not video.is_file():
        parser.error(f"找不到视频：{video}")
    if not args.text.strip():
        parser.error("文字不能为空")
    if args.mat_warmup < 1:
        parser.error("--mat-warmup 必须大于零")
    output = args.output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    work = output.parent / f"{output.stem}_中间文件"
    masks = work / "人物遮罩"
    overlays = work / "透明文字帧"
    masks.mkdir(parents=True, exist_ok=True)
    meta = probe(video)
    size = analysis_size(meta, args.analysis_width)
    stat = video.stat()
    identity = {
        "video": str(video), "size": stat.st_size, "mtime_ns": stat.st_mtime_ns,
        "backend": args.backend, "analysis_size": list(size),
        "rvm_ratio": args.rvm_ratio,
        "mat_checkpoint": str(args.mat_checkpoint) if args.backend == "matanyone2" else None,
        "mat_warmup": args.mat_warmup if args.backend == "matanyone2" else None,
    }
    manifest_path = work / "遮罩缓存.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    cached_identity = manifest.get("identity", {})
    cached_areas = manifest.get("areas", []) if all(
        cached_identity.get(key) == value for key, value in identity.items()
    ) else []
    if cached_areas and all((masks / f"{i:05d}.png").exists() for i in range(len(cached_areas))):
        areas = cached_areas
        print(f"复用 {len(areas)} 帧连续人物遮罩", flush=True)
    else:
        if args.backend == "matanyone2":
            areas = matanyone2_masks(video, meta, size, masks, args.mat_checkpoint,
                                     args.mat_source, args.rvm_model, args.rvm_ratio,
                                     args.mat_warmup)
        else:
            areas = rvm_masks(video, meta, size, masks, args.rvm_model, args.rvm_ratio)
        manifest_path.write_text(json.dumps({"identity": identity, "areas": areas}, ensure_ascii=False), encoding="utf-8")
    if not areas:
        raise RuntimeError("没有生成任何人物遮罩")
    text = make_text_layer((meta["width"], meta["height"]), args.text, args.font,
                           args.font_size, args.color, args.x, args.y, args.letter_gap)
    overlay_frames(masks, overlays, meta, text, len(areas))
    alpha_video = encode_outputs(video, output, overlays, meta, len(areas))
    jumps = [i for i in range(1, len(areas)) if abs(areas[i] - areas[i - 1]) > 0.10]
    report = {
        "input": str(video), "output": str(output), "transparent_overlay": str(alpha_video),
        "backend": args.backend, "text": args.text, "source": meta,
        "analysis_size": size, "mask_count": len(areas),
        "mask_coverage_min": min(areas), "mask_coverage_max": max(areas),
        "suspect_frames": jumps, "mask_folder": str(masks),
    }
    report_path = output.parent / f"{output.stem}_检查报告.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
