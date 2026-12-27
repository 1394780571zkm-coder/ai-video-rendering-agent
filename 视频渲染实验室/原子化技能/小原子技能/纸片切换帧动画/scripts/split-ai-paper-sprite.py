from __future__ import annotations

import argparse
import json
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


def largest_component(mask: np.ndarray) -> np.ndarray:
    height, width = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    best: list[tuple[int, int]] = []
    for y in range(height):
        for x in range(width):
            if seen[y, x] or not mask[y, x]:
                continue
            queue: deque[tuple[int, int]] = deque([(y, x)])
            seen[y, x] = True
            component: list[tuple[int, int]] = []
            while queue:
                cy, cx = queue.popleft()
                component.append((cy, cx))
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < height and 0 <= nx < width and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        queue.append((ny, nx))
            if len(component) > len(best):
                best = component
    result = np.zeros_like(mask, dtype=bool)
    if best:
        ys, xs = zip(*best)
        result[np.asarray(ys), np.asarray(xs)] = True
    return result


def fill_holes(mask: np.ndarray) -> np.ndarray:
    height, width = mask.shape
    outside = np.zeros_like(mask, dtype=bool)
    queue: deque[tuple[int, int]] = deque()

    def seed(y: int, x: int) -> None:
        if not mask[y, x] and not outside[y, x]:
            outside[y, x] = True
            queue.append((y, x))

    for x in range(width):
        seed(0, x)
        seed(height - 1, x)
    for y in range(height):
        seed(y, 0)
        seed(y, width - 1)
    while queue:
        y, x = queue.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < height and 0 <= nx < width:
                seed(ny, nx)
    return mask | ~outside


def remove_dark_backdrop(cell: Image.Image) -> Image.Image:
    rgb = np.asarray(cell.convert("RGB"), dtype=np.uint8)
    gray = np.asarray(cell.convert("L"), dtype=np.uint8)
    component = largest_component(gray > 58)
    component = fill_holes(component)
    matte = Image.fromarray(np.uint8(component) * 255, "L").filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    rgba = Image.fromarray(rgb, "RGB").convert("RGBA")
    rgba.putalpha(matte)
    return rgba


def split(sheet_path: Path, output: Path) -> None:
    sheet = Image.open(sheet_path).convert("RGB")
    if sheet.size != (1024, 1536):
        raise ValueError(f"expected 1024x1536 4x4 sheet, got {sheet.size}")
    raw_dir = output / "带黑底单帧"
    alpha_dir = output / "透明单帧"
    raw_dir.mkdir(parents=True, exist_ok=True)
    alpha_dir.mkdir(parents=True, exist_ok=True)
    for directory in (raw_dir, alpha_dir):
        for old in directory.glob("frame-*.png"):
            old.unlink()

    for index in range(16):
        column = index % 4
        row = index // 4
        left = column * 256 + 4
        top = row * 384 + 4
        cell = sheet.crop((left, top, (column + 1) * 256 - 4, (row + 1) * 384 - 4))
        cell = cell.resize((256, 384), Image.Resampling.LANCZOS)
        cell.save(raw_dir / f"frame-{index + 1:02d}.png", optimize=True)
        remove_dark_backdrop(cell).save(alpha_dir / f"frame-{index + 1:02d}.png", optimize=True)

    metadata = {
        "source": str(sheet_path),
        "frameCount": 16,
        "order": "left-to-right, top-to-bottom",
        "cellSize": {"width": 256, "height": 384},
        "rawFrames": "带黑底单帧/frame-01.png..frame-16.png",
        "transparentFrames": "透明单帧/frame-01.png..frame-16.png",
        "generatedWith": "built-in image generation",
    }
    (output / "序列信息.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--sheet", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    split(args.sheet.resolve(), args.output.resolve())


if __name__ == "__main__":
    main()
