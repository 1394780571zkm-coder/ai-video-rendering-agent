from __future__ import annotations

import argparse
from pathlib import Path
from typing import Iterable

from PIL import Image, ImageFilter, ImageStat


SUPPORTED_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp"}

SCREEN_COLORS = {
    "绿幕": (0, 255, 0),
    "蓝幕": (0, 90, 255),
    "粉幕": (255, 0, 180),
    "紫幕": (150, 0, 255),
    "红幕": (255, 0, 0),
}


def iter_unkeyed_images(root: Path) -> Iterable[Path]:
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if path.suffix.lower() not in SUPPORTED_SUFFIXES:
            continue
        if "未抠图" not in path.stem:
            continue
        yield path


def output_path_for(source: Path) -> Path:
    name = source.stem.replace("未抠图", "已抠图")
    return source.with_name(f"{name}.png")


def detect_screen_color(source: Path, image: Image.Image) -> tuple[str, tuple[int, int, int]]:
    stem = source.stem
    for label, rgb in SCREEN_COLORS.items():
        if label in stem:
            return label, rgb

    width, height = image.size
    sample_boxes = [
        (0, 0, max(1, width // 8), max(1, height // 8)),
        (width - max(1, width // 8), 0, width, max(1, height // 8)),
        (0, height - max(1, height // 8), max(1, width // 8), height),
        (width - max(1, width // 8), height - max(1, height // 8), width, height),
    ]

    samples = []
    for box in sample_boxes:
        stat = ImageStat.Stat(image.crop(box).convert("RGB"))
        samples.append(tuple(int(v) for v in stat.mean[:3]))

    avg = tuple(sum(pixel[i] for pixel in samples) // len(samples) for i in range(3))
    nearest = min(
        SCREEN_COLORS.items(),
        key=lambda item: sum((avg[i] - item[1][i]) ** 2 for i in range(3)),
    )
    return nearest


def color_distance(rgb: tuple[int, int, int], target: tuple[int, int, int]) -> float:
    return sum((rgb[i] - target[i]) ** 2 for i in range(3)) ** 0.5


def despill_pixel(rgb: tuple[int, int, int], target: tuple[int, int, int]) -> tuple[int, int, int]:
    r, g, b = rgb
    tr, tg, tb = target
    channel = max(range(3), key=lambda i: target[i])

    values = [r, g, b]
    other_max = max(values[(channel + 1) % 3], values[(channel + 2) % 3])
    if values[channel] > other_max:
        values[channel] = other_max

    return tuple(values)


def build_alpha(image: Image.Image, screen_rgb: tuple[int, int, int], tolerance: int, soft: int) -> Image.Image:
    width, height = image.size
    pixels = image.load()
    alpha = Image.new("L", (width, height), 255)
    alpha_pixels = alpha.load()

    hard = tolerance
    soft_limit = tolerance + soft

    for y in range(height):
        for x in range(width):
            r, g, b, _a = pixels[x, y]
            dist = color_distance((r, g, b), screen_rgb)
            if dist <= hard:
                alpha_pixels[x, y] = 0
            elif dist <= soft_limit:
                alpha_pixels[x, y] = int(255 * (dist - hard) / max(1, soft))

    return alpha.filter(ImageFilter.GaussianBlur(0.8))


def key_image(source: Path, output: Path, padding: int, tolerance: int, soft: int, crop: bool) -> str:
    image = Image.open(source).convert("RGBA")
    label, screen_rgb = detect_screen_color(source, image)
    alpha = build_alpha(image, screen_rgb, tolerance, soft)
    image.putalpha(alpha)

    pixels = image.load()
    width, height = image.size
    for y in range(height):
        for x in range(width):
            r, g, b, a = pixels[x, y]
            if a > 0 and color_distance((r, g, b), screen_rgb) < tolerance + soft * 1.4:
                pixels[x, y] = (*despill_pixel((r, g, b), screen_rgb), a)

    if crop:
        bbox = image.getbbox()
        if bbox:
            left, top, right, bottom = bbox
            left = max(0, left - padding)
            top = max(0, top - padding)
            right = min(width, right + padding)
            bottom = min(height, bottom + padding)
            image = image.crop((left, top, right, bottom))

    output.parent.mkdir(parents=True, exist_ok=True)
    image.save(output)
    return label


def main() -> None:
    parser = argparse.ArgumentParser(description="批量抠除原子化技能素材的纯色幕布背景。")
    parser.add_argument("root", nargs="?", default=".", help="扫描目录，默认当前目录。")
    parser.add_argument("--padding", type=int, default=24, help="裁切后保留的透明边距，默认 24px。")
    parser.add_argument("--tolerance", type=int, default=72, help="幕布颜色硬阈值，默认 72。")
    parser.add_argument("--soft", type=int, default=78, help="幕布颜色柔边范围，默认 78。")
    parser.add_argument("--no-crop", action="store_true", help="只抠图，不裁切主体外沿。")
    parser.add_argument("--overwrite", action="store_true", help="允许覆盖已有已抠图文件。")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    sources = list(iter_unkeyed_images(root))
    if not sources:
        print(f"未找到带“未抠图”命名的图片：{root}")
        return

    for source in sources:
        output = output_path_for(source)
        if output.exists() and not args.overwrite:
            print(f"跳过，已存在：{output}")
            continue
        label = key_image(
            source=source,
            output=output,
            padding=args.padding,
            tolerance=args.tolerance,
            soft=args.soft,
            crop=not args.no_crop,
        )
        print(f"{source.name} -> {output.name}（识别幕布：{label}）")


if __name__ == "__main__":
    main()
