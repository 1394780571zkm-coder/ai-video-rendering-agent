from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image


def normalize(path: Path, canvas_size: int, subject_size: int) -> tuple[int, ...]:
    image = Image.open(path).convert("RGBA")
    alpha = image.getchannel("A")
    bbox = alpha.getbbox()
    if bbox is None:
        raise ValueError(f"{path.name}: no visible pixels")

    subject = image.crop(bbox)
    source_width, source_height = subject.size
    scale = min(subject_size / source_width, subject_size / source_height)
    target_width = max(1, round(source_width * scale))
    target_height = max(1, round(source_height * scale))
    subject = subject.resize((target_width, target_height), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    offset_x = (canvas_size - target_width) // 2
    offset_y = (canvas_size - target_height) // 2
    canvas.alpha_composite(subject, (offset_x, offset_y))
    canvas.save(path, optimize=True)
    return (
        source_width,
        source_height,
        target_width,
        target_height,
        offset_x,
        offset_y,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("asset_dir", type=Path)
    parser.add_argument("--canvas", type=int, default=1000)
    parser.add_argument("--subject", type=int, default=820)
    parser.add_argument("--contact-sheet", type=Path)
    args = parser.parse_args()

    if args.subject > args.canvas:
        raise ValueError("subject size must not exceed canvas size")

    files = sorted(path for path in args.asset_dir.glob("*.png") if path.is_file())
    if not files:
        raise ValueError(f"no PNG assets found in {args.asset_dir}")

    for path in files:
        source_w, source_h, target_w, target_h, offset_x, offset_y = normalize(
            path, args.canvas, args.subject
        )
        print(
            f"{path.name}: bbox={source_w}x{source_h} -> "
            f"subject={target_w}x{target_h}, offset={offset_x},{offset_y}"
        )

    if args.contact_sheet:
        tile = 360
        gap = 20
        columns = 4
        rows = (len(files) + columns - 1) // columns
        sheet = Image.new(
            "RGB",
            (columns * tile + (columns + 1) * gap, rows * tile + (rows + 1) * gap),
            (242, 235, 218),
        )
        for index, path in enumerate(files):
            image = Image.open(path).convert("RGBA").resize(
                (tile, tile), Image.Resampling.LANCZOS
            )
            backdrop = Image.new("RGBA", (tile, tile), (242, 235, 218, 255))
            backdrop.alpha_composite(image)
            x = gap + (index % columns) * (tile + gap)
            y = gap + (index // columns) * (tile + gap)
            sheet.paste(backdrop.convert("RGB"), (x, y))
        args.contact_sheet.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(args.contact_sheet, quality=92)
        print(f"contact-sheet={args.contact_sheet}")


if __name__ == "__main__":
    main()
