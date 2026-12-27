import argparse
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont


def fit_font(font_path: Path, text: str, max_width: int, max_height: int):
    size = max_height
    while size >= 28:
        font = ImageFont.truetype(str(font_path), size=size)
        left, top, right, bottom = font.getbbox(text, stroke_width=2)
        if right - left <= max_width and bottom - top <= max_height:
            return font
        size -= 2
    raise RuntimeError(f"文字无法放入模板：{text}")


def shifted(mask: Image.Image, x_offset: int, y_offset: int) -> Image.Image:
    moved = Image.new("L", mask.size, 0)
    moved.paste(mask, (x_offset, y_offset))
    return moved


def colored_layer(size, color, alpha_mask):
    layer = Image.new("RGBA", size, color)
    layer.putalpha(alpha_mask)
    return layer


def render_line(text: str, font_path: Path, output_path: Path):
    width, height = 1536, 256
    font = fit_font(font_path, text, width - 96, 168)
    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)
    left, top, right, bottom = draw.textbbox((0, 0), text, font=font, stroke_width=2)
    x = 48 - left
    y = (height - (bottom - top)) // 2 - top
    draw.text((x, y), text, font=font, fill=255, stroke_width=2, stroke_fill=255)

    result = Image.new("RGBA", mask.size, (0, 0, 0, 0))
    shadow = shifted(mask, 0, 7).filter(ImageFilter.GaussianBlur(5))
    result.alpha_composite(colored_layer(mask.size, (0, 0, 0, 150), shadow))

    expanded = mask.filter(ImageFilter.MaxFilter(9))
    outline = ImageChops.subtract(expanded, mask)
    result.alpha_composite(colored_layer(mask.size, (37, 41, 43, 255), outline))

    texture = Image.new("RGBA", mask.size, (82, 87, 89, 255))
    texture_draw = ImageDraw.Draw(texture)
    bands = [
        (0.00, 0.20, (61, 65, 67, 255)),
        (0.20, 0.38, (151, 157, 158, 255)),
        (0.38, 0.49, (229, 234, 233, 255)),
        (0.49, 0.62, (172, 178, 179, 255)),
        (0.62, 0.78, (100, 106, 108, 255)),
        (0.78, 1.00, (56, 60, 62, 255)),
    ]
    for start, end, color in bands:
        texture_draw.rectangle(
            (0, int(height * start), width, int(height * end)),
            fill=color,
        )
    for line_x in range(7, width, 13):
        texture_draw.line((line_x, 0, line_x, height), fill=(242, 245, 244, 34), width=1)
    texture.putalpha(mask)
    result.alpha_composite(texture)

    top_edge = ImageChops.subtract(mask, shifted(mask, 0, 3))
    bottom_edge = ImageChops.subtract(mask, shifted(mask, 0, -3))
    result.alpha_composite(colored_layer(mask.size, (248, 250, 248, 210), top_edge))
    result.alpha_composite(colored_layer(mask.size, (18, 21, 22, 210), bottom_edge))

    box = result.getchannel("A").getbbox()
    if box is None:
        raise RuntimeError(f"金属字没有有效像素：{text}")
    padding = 12
    crop_box = (
        max(0, box[0] - padding),
        max(0, box[1] - padding),
        min(width, box[2] + padding),
        min(height, box[3] + padding),
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    result.crop(crop_box).save(output_path)


def main():
    parser = argparse.ArgumentParser(description="按精确汉字轮廓生成确定性的银灰金属字 PNG。")
    parser.add_argument("--variables", default="variables.generated.json")
    parser.add_argument("--out-dir", default="assets/text-metal")
    parser.add_argument("--font", default="assets/fonts/JinzisheBianzheng-Regular.ttf")
    args = parser.parse_args()

    variables_path = Path(args.variables).resolve()
    project_dir = variables_path.parent
    variables = json.loads(variables_path.read_text(encoding="utf-8"))
    lines = [
        str(variables.get("line1", "")).strip(),
        str(variables.get("line2", "")).strip(),
    ]
    lines = [line for line in lines if line]
    font_path = (project_dir / args.font).resolve()
    output_dir = (project_dir / args.out_dir).resolve()
    if not font_path.exists():
        raise FileNotFoundError(f"找不到字体：{font_path}")
    output_dir.mkdir(parents=True, exist_ok=True)
    for old_file in output_dir.glob("line-*-metal.png"):
        old_file.unlink()

    manifest = {"generator": "scripts/render-metal-text.py", "lines": []}
    for index, text in enumerate(lines, start=1):
        filename = f"line-{index}-metal.png"
        render_line(text, font_path, output_dir / filename)
        manifest["lines"].append(
            {"index": index, "text": text, "file": f"assets/text-metal/{filename}"}
        )
    (output_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"已生成 {len(lines)} 行精确金属字：{output_dir}")


if __name__ == "__main__":
    main()
