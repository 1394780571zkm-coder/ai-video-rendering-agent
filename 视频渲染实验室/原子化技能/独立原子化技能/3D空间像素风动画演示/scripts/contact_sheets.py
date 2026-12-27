"""Create contact sheets for manually aligned transcript intervals."""

import argparse
import json
from decimal import Decimal, ROUND_CEILING
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw, ImageFont


PER_SHEET = 30
THUMB = (320, 180)
CELL = (332, 208)
COLUMNS = 6


def extract(ffmpeg, video, first, stop, target, fps):
    frames = stop - first
    subprocess.run([
        str(ffmpeg), "-nostdin", "-v", "error", "-i", str(video),
        "-map", "0:v:0", "-filter_threads", "1", "-vf",
        f"fps={fps}:start_time=0:round=near,trim=start_frame={first}:end_frame={stop},setpts=PTS-STARTPTS,"
        "scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2",
        "-frames:v", str(frames), "-threads", "1", str(target / "%06d.png"),
    ], check=True)
    images = sorted(target.glob("*.png"))
    if len(images) != frames:
        raise ValueError(f"采样序号 {first}–{stop} 应有 {frames} 帧，提取到 {len(images)} 帧。请核对片段尾点与源视频。")
    return images


def montage(frames, timestamps, title, output):
    rows = (len(frames) + COLUMNS - 1) // COLUMNS
    sheet = Image.new("RGB", (CELL[0] * COLUMNS, 46 + CELL[1] * rows), "#13151b")
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=18)
    draw.text((11, 12), title, fill="#f4f5f6", font=font)
    for i, (frame, when) in enumerate(zip(frames, timestamps, strict=True)):
        x = i % COLUMNS * CELL[0] + 6
        y = i // COLUMNS * CELL[1] + 46
        with Image.open(frame) as thumb:
            sheet.paste(thumb, (x, y))
        draw.text((x, y + THUMB[1] + 4), f"{when:08.3f} s", fill="#b2c7ca", font=font)
    sheet.save(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--segments", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--ffmpeg", type=Path, default=Path(shutil.which("ffmpeg") or "ffmpeg"))
    parser.add_argument("--fps", type=int, default=8, choices=range(1, 31), metavar="1–30")
    args = parser.parse_args()
    segments = json.loads(args.segments.read_text(encoding="utf-8-sig"), parse_float=Decimal)
    if not args.input.is_file() or not isinstance(segments, list) or not segments:
        parser.error("请输入存在的视频文件和非空的句子时间段数组。")
    normalized = []
    for i, segment in enumerate(segments, 1):
        text = segment["text"]
        start, end = (Decimal(str(segment[key])) for key in ("start", "end"))
        if not start.is_finite() or not end.is_finite() or start < 0 or end <= start or not text.strip():
            parser.error(f"第 {i} 句须含原文及有效的开始、结束秒数。")
        if normalized and start < normalized[-1][1]:
            parser.error(f"第 {i} 句与上一句的时间区间重叠。")
        normalized.append((start, end, text))
    args.output_dir.mkdir(parents=True, exist_ok=False)
    report = []
    for i, (start, end, text) in enumerate(normalized, 1):
        names = []
        first, stop = (int((time * args.fps).to_integral_value(rounding=ROUND_CEILING)) for time in (start, end))
        if first == stop:
            parser.error(f"第 {i} 段没有落在当前频率的采样点。")
        with TemporaryDirectory() as folder:
            images = extract(args.ffmpeg, args.input.resolve(), first, stop, Path(folder), args.fps)
            times = [Decimal(frame) / args.fps for frame in range(first, stop)]
            for offset in range(0, len(images), PER_SHEET):
                page = offset // PER_SHEET + 1
                name = f"{i:02d}-{page:02d}.jpg"
                montage(images[offset:offset + PER_SHEET], times[offset:offset + PER_SHEET],
                        f"Segment {i:02d}  /  Sheet {page:02d}  /  {start}s to {end}s  /  {args.fps} fps",
                        args.output_dir / name)
                names.append(name)
        report.append({"text": text, "start": str(start), "end": str(end), "count": len(images),
                       "frames": [str(when) for when in times], "sheets": names})
    manifest = {"video": args.input.name, "fps": args.fps, "framesPerSheet": PER_SHEET, "segments": report}
    (args.output_dir / "抽帧索引.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
