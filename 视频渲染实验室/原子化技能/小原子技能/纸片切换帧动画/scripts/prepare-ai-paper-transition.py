from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps


WIDTH = 973
HEIGHT = 1459
CENTER = (WIDTH * 0.50, HEIGHT * 0.50)


def paper_bbox(image: Image.Image) -> tuple[int, int, int, int]:
    bbox = image.getchannel("A").getbbox()
    if not bbox:
        raise ValueError("paper frame has no visible alpha")
    return bbox


def place_object(image: Image.Image, fraction: float) -> Image.Image:
    crop = image.crop(paper_bbox(image))
    max_width = WIDTH * fraction
    max_height = HEIGHT * fraction
    scale = min(max_width / crop.width, max_height / crop.height)
    resized = crop.resize((max(1, round(crop.width * scale)), max(1, round(crop.height * scale))), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    x = round((WIDTH - resized.width) * 0.50)
    y = round((HEIGHT - resized.height) * 0.50)
    canvas.alpha_composite(resized, (x, y))
    return canvas


def full_paper_texture(image: Image.Image) -> Image.Image:
    crop = image.crop(paper_bbox(image))
    base = Image.new("RGBA", crop.size, (242, 239, 231, 255))
    base.alpha_composite(crop)
    return ImageOps.fit(base.convert("RGB"), (WIDTH, HEIGHT), method=Image.Resampling.LANCZOS).convert("RGBA")


def irregular_hole(scale: float, phase: float) -> tuple[Image.Image, list[tuple[int, int]]]:
    cx, cy = CENTER
    power = 6.0
    points: list[tuple[int, int]] = []
    for index in range(40):
        angle = math.tau * index / 40
        cosine = math.cos(angle)
        sine = math.sin(angle)
        wobble = 1.0 + 0.055 * math.sin(angle * 3 + phase) + 0.030 * math.sin(angle * 8 - 0.7)
        x = cx + math.copysign(abs(cosine) ** (2 / power), cosine) * WIDTH * 0.56 * scale * wobble
        y = cy + math.copysign(abs(sine) ** (2 / power), sine) * HEIGHT * 0.56 * scale * wobble
        points.append((round(x), round(y)))

    high = Image.new("L", (WIDTH * 2, HEIGHT * 2), 0)
    ImageDraw.Draw(high).polygon([(x * 2, y * 2) for x, y in points], fill=255)
    return high.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS), points


def ring_frame(image: Image.Image, hole_scale: float, phase: float) -> Image.Image:
    if hole_scale >= 1.30:
        return Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    texture = full_paper_texture(image)
    hole, points = irregular_hole(hole_scale, phase)
    alpha = ImageChops.invert(hole)

    # A few paper lips overlap the opening so the ring reads as layered paper, not a clean wipe.
    lips = Image.new("L", (WIDTH, HEIGHT), 0)
    lips_draw = ImageDraw.Draw(lips)
    cx, cy = CENTER
    for index in (2, 8, 15, 23, 31, 36):
        left = points[index % len(points)]
        right = points[(index + 3) % len(points)]
        midpoint = ((left[0] + right[0]) * 0.5, (left[1] + right[1]) * 0.5)
        tip_factor = 0.70 + 0.05 * ((index // 7) % 3)
        tip = (round(cx + (midpoint[0] - cx) * tip_factor), round(cy + (midpoint[1] - cy) * tip_factor))
        lips_draw.polygon([left, right, tip], fill=255)
    alpha = ImageChops.lighter(alpha, lips.filter(ImageFilter.GaussianBlur(0.8)))

    edge = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    edge_draw = ImageDraw.Draw(edge, "RGBA")
    closed = points + [points[0]]
    edge_draw.line(closed, fill=(48, 46, 43, 86), width=20, joint="curve")
    edge_draw.line([(x - 4, y - 5) for x, y in closed], fill=(255, 255, 252, 158), width=7, joint="curve")
    texture = Image.alpha_composite(texture, edge.filter(ImageFilter.GaussianBlur(2.0)))
    texture.putalpha(alpha)
    return texture


def contact_sheet(frames: list[Image.Image], output: Path) -> None:
    thumb_width, thumb_height = 236, 354
    sheet = Image.new("RGB", (thumb_width * 4, thumb_height * 4), (45, 43, 40))
    draw = ImageDraw.Draw(sheet)
    for index, frame in enumerate(frames):
        backdrop = Image.new("RGBA", frame.size, (58, 55, 51, 255))
        preview = Image.alpha_composite(backdrop, frame)
        preview.thumbnail((thumb_width - 14, thumb_height - 28), Image.Resampling.LANCZOS)
        x = index % 4 * thumb_width + (thumb_width - preview.width) // 2
        y = index // 4 * thumb_height + 22
        sheet.paste(preview.convert("RGB"), (x, y))
        owner = "OLD" if index < 8 else "NEW"
        draw.text((index % 4 * thumb_width + 8, index // 4 * thumb_height + 5), f"F{index:02d} {owner}", fill=(245, 239, 227))
    sheet.save(output, quality=95)


def prepare(input_dir: Path, output_dir: Path) -> None:
    inputs = [input_dir / f"frame-{index:02d}.png" for index in range(1, 17)]
    for path in inputs:
        if not path.is_file():
            raise FileNotFoundError(path)
    output_dir.mkdir(parents=True, exist_ok=True)
    for old in output_dir.glob("frame-*.png"):
        old.unlink()

    frames: list[Image.Image] = []
    fractions = [0.11, 0.18, 0.29, 0.42, 0.58, 0.76, 0.97]
    for index in range(7):
        frames.append(place_object(Image.open(inputs[index]).convert("RGBA"), fractions[index]))

    midpoint = full_paper_texture(Image.open(inputs[7]).convert("RGBA"))
    midpoint.putalpha(Image.new("L", (WIDTH, HEIGHT), 255))
    frames.append(midpoint)

    hole_scales = [0.045, 0.16, 0.30, 0.47, 0.66, 0.86, 1.08, 1.35]
    for offset, hole_scale in enumerate(hole_scales):
        source = Image.open(inputs[8 + offset]).convert("RGBA")
        frames.append(ring_frame(source, hole_scale, phase=(8 + offset) * 0.23))

    for index, frame in enumerate(frames):
        frame.save(output_dir / f"frame-{index:03d}.png", optimize=True)

    contact_sheet(frames, output_dir.parent / "AI纸团中空辐射16帧接触表.jpg")

    for index in (7, 8):
        alpha = np.asarray(frames[index].getchannel("A"), dtype=np.uint8)
        border = np.concatenate((alpha[0], alpha[-1], alpha[:, 0], alpha[:, -1]))
        if int(border.min()) < 250:
            raise RuntimeError(f"midpoint frame {index} does not cover all four edges")
    if int(np.asarray(frames[-1].getchannel("A"), dtype=np.uint8).max()) != 0:
        raise RuntimeError("last frame must be fully transparent")

    metadata = {
        "source": "AI generated 16-frame crumpled-paper sprite sheet",
        "referencePixelsUsed": False,
        "frameCount": 16,
        "firstHalf": "frames 0-7 continue unfolding inside outgoing character mask",
        "midpoint": "frame 7 fully covers outgoing mask; frame 8 continues on incoming mask with a small center opening",
        "secondHalf": "frames 8-15 continue outward as a hollow physical-paper ring inside incoming character mask",
        "finalFrame": "fully transparent",
        "outputSize": {"width": WIDTH, "height": HEIGHT},
    }
    (output_dir.parent / "sequence-meta.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    prepare(args.input_dir.resolve(), args.output_dir.resolve())


if __name__ == "__main__":
    main()
