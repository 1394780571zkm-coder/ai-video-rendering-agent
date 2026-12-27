"""
doc_layouts.py — v3 高定媒介载体排版与真实图片填充引擎
核心升级：
  1. 全面采用 `generate_paper_texture()` 真实纤维/棉纸/工程方格暗纹纸底（告别死白/死黄平涂色块！）
  2. `draw_wrapped_tracked()` 精确测量真实字形墨水 `ink_top / ink_bot` 中心，高亮条上下绝对对称居中！
  3. 第一优先级真实照片/AI生成图 `image_path`（自动 cover 居中裁切 + LANCZOS 高质缩放 + 轻微印刷融合 + 细边框/微影），彻底淘汰简陋 SVG 占位方块！
  4. 精修 15 类媒介 UI：Apple 级官网导航栏、Philips 级双色曲线品牌标、双栏 BBC 红顶报纸、Nature 级大衬线刊头与分享栏、Notion/Vercel 级极简架构流程图、原片级 GitHub README（含矢量小图标 Shields.io Badges + 月桂叶花环奖杯）！
"""
import math
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from doc_effects import generate_paper_texture


_FONT_CACHE = {}
_IMG_CACHE = {}

FONT_PATHS = {
    "sans_bold": [r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\simhei.ttf"],
    "sans_reg": [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simsun.ttc"],
    "serif_bold": [r"C:\Windows\Fonts\georgiab.ttf", r"C:\Windows\Fonts\timesbd.ttf", r"C:\Windows\Fonts\msyhbd.ttc"],
    "serif_reg": [r"C:\Windows\Fonts\georgia.ttf", r"C:\Windows\Fonts\times.ttf", r"C:\Windows\Fonts\msyh.ttc"],
    "mono": [r"C:\Windows\Fonts\consola.ttf", r"C:\Windows\Fonts\cour.ttf", r"C:\Windows\Fonts\msyh.ttc"],
    "mono_bold": [r"C:\Windows\Fonts\consolab.ttf", r"C:\Windows\Fonts\consola.ttf", r"C:\Windows\Fonts\msyhbd.ttc"],
    "impact": [
        str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '工具包/字体/中英文/黑很粗粗体/NanoByongGyeHei-Regular.ttf'),
        r"C:\Windows\Fonts\msyhbd.ttc",
    ],
}


def get_font(style="sans_reg", size=24):
    size = max(8, int(round(size)))
    key = (style, size)
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    for path in FONT_PATHS.get(style, FONT_PATHS["sans_reg"]):
        if os.path.exists(path):
            try:
                f = ImageFont.truetype(path, size)
                _FONT_CACHE[key] = f
                return f
            except Exception:
                pass
    f = ImageFont.load_default()
    _FONT_CACHE[key] = f
    return f


def text_width(draw, txt, font):
    if not txt:
        return 0
    box = draw.textbbox((0, 0), txt, font=font)
    return box[2] - box[0]


def wrap_text(draw, text, font, max_w):
    lines = []
    for raw_para in text.split("\n"):
        if not raw_para:
            lines.append("")
            continue
        cur = ""
        i = 0
        n = len(raw_para)
        while i < n:
            ch = raw_para[i]
            if ch.isascii() and ch.isalnum():
                j = i
                while j < n and raw_para[j].isascii() and (raw_para[j].isalnum() or raw_para[j] in "-_./%:+"):
                    j += 1
                token = raw_para[i:j]
                i = j
            else:
                token = ch
                i += 1
            test = cur + token
            # Chinese punctuation line-start prohibition (避头点禁则: never start a line with 。，、；：！？)
            is_no_start_punct = (len(token) == 1 and token in "。，、；：！？）》】”’.,;:!?")
            if text_width(draw, test, font) <= max_w or not cur or is_no_start_punct:
                cur = test
            else:
                lines.append(cur.rstrip())
                cur = token.lstrip()
        if cur:
            lines.append(cur.rstrip())
    return lines


def line_ink_metrics(draw, font):
    """Measure true inked top/bottom offsets for a font so highlights are DEAD-CENTERED vertically!"""
    ref = draw.textbbox((0, 0), "国永中Ag", font=font)
    return ref[1], ref[3], max(10, ref[3] - ref[1])


def draw_wrapped_tracked(draw, x, y, text, font, fill, max_w, line_gap=1.52, pad_x=6, pad_y_ratio=0.19):
    """
    Draw wrapped text and return (next_y, line_bboxes).
    Each line bbox is STRICTLY SYMMETRICALLY CENTERED around the real glyph ink top & bottom!
    """
    lines = wrap_text(draw, text, font, max_w)
    line_boxes = []
    top_off, bot_off, ink_h = line_ink_metrics(draw, font)
    step = int(round(ink_h * line_gap))
    pad_y = max(3, int(round(ink_h * pad_y_ratio)))
    cy = y
    for ln in lines:
        if ln:
            draw.text((x, cy), ln, font=font, fill=fill)
            bb = draw.textbbox((x, cy), ln, font=font)
            ink_top = cy + top_off
            ink_bot = cy + bot_off
            # Symmetric vertical box centered strictly on the character ink mid-line!
            hy0 = int(round(ink_top - pad_y))
            hy1 = int(round(ink_bot + pad_y))
            line_boxes.append((int(bb[0] - pad_x), hy0, int(bb[2] + pad_x), hy1, ln))
        cy += step
    return cy, line_boxes


# ---------------------------------------------------------------------------
# First-Class Real Photo / AI-Generated Image Embedding (Zero cheap SVG placeholders!)
# ---------------------------------------------------------------------------
def resolve_image_path(img_path, base_dir=None):
    if not img_path:
        return None
    if os.path.isabs(img_path) and os.path.exists(img_path):
        return img_path
    if base_dir:
        cand = os.path.join(base_dir, img_path)
        if os.path.exists(cand):
            return cand
    if os.path.exists(img_path):
        return img_path
    return None


def paste_editorial_photo(canvas_img, box, img_path, base_dir=None, radius=4,
                          border_col=(206, 208, 212), shadow=True, paper_blend=0.04,
                          seamless_white=False):
    """
    Embed a real user photograph or AI-generated editorial photograph cleanly into a document:
    - Aspect-preserving center cover crop (ImageOps.fit with LANCZOS)
    - Optional seamless multiply blend for white-studio product datasheet shots (like Philips U02!)
    - Subtle realistic printed-ink integration with the underlying paper texture
    - Crisp hairline border & subtle resting drop shadow
    """
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    bw, bh = max(8, x1 - x0), max(8, y1 - y0)
    resolved = resolve_image_path(img_path, base_dir)
    if not resolved:
        # Clean neutral print-frame placeholder warning only if asset truly missing
        d = ImageDraw.Draw(canvas_img)
        d.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=(230, 230, 226), outline=(186, 186, 182), width=1)
        return

    if resolved not in _IMG_CACHE:
        _IMG_CACHE[resolved] = Image.open(resolved).convert("RGB")
    src = _IMG_CACHE[resolved]
    fitted = ImageOps.fit(src, (bw, bh), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))

    if seamless_white:
        # High-key studio shot multiply-blended straight into matte textured white paper!
        p_arr = np.array(fitted, dtype=np.float32)
        bg_crop = np.array(canvas_img.crop((x0, y0, x1, y1)), dtype=np.float32)
        # Gently lift near-white studio background pixels to pure 255 so edges vanish completely
        p_norm = np.clip((p_arr - 4.0) / 234.0, 0.0, 1.0)
        blended = bg_crop * p_norm
        canvas_img.paste(Image.fromarray(np.clip(blended, 0, 255).astype(np.uint8)), (x0, y0))
        return

    # Subtle matte print feel (faint lift on dead-black + tiny paper texture multiply)
    p_arr = np.array(fitted, dtype=np.float32)
    bg_crop = np.array(canvas_img.crop((x0, y0, x1, y1)), dtype=np.float32)
    if paper_blend > 0:
        tex_norm = np.clip(bg_crop / max(120.0, float(np.mean(bg_crop))), 0.92, 1.04)
        p_arr = p_arr * (1.0 - paper_blend + paper_blend * tex_norm)
    p_img = Image.fromarray(np.clip(p_arr, 0, 255).astype(np.uint8))

    if shadow:
        ov = Image.new("RGBA", canvas_img.size, (0, 0, 0, 0))
        ImageDraw.Draw(ov).rounded_rectangle([x0 + 2, y0 + 5, x1 + 3, y1 + 6], radius=radius + 1, fill=(0, 0, 0, 32))
        comp = Image.alpha_composite(canvas_img.convert("RGBA"), ov).convert("RGB")
        canvas_img.paste(comp)

    if radius > 0:
        mask = Image.new("L", (bw, bh), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, bw - 1, bh - 1], radius=radius, fill=255)
        canvas_img.paste(p_img, (x0, y0), mask)
        if border_col:
            ImageDraw.Draw(canvas_img).rounded_rectangle([x0, y0, x1, y1], radius=radius, outline=border_col, width=1)
    else:
        canvas_img.paste(p_img, (x0, y0))
        if border_col:
            ImageDraw.Draw(canvas_img).rectangle([x0, y0, x1, y1], outline=border_col, width=1)


# ---------------------------------------------------------------------------
# Refined Minimalist Notion/Vercel Editorial Architecture Diagram (Zero ugly boxes!)
# ---------------------------------------------------------------------------
def draw_refined_diagram(canvas_img, x0, y0, w, nodes, title="PROTOCOL FLOW // ARCHITECTURE"):
    h = 168
    d = ImageDraw.Draw(canvas_img)
    # Subtle off-white inset drafting card with fine hairline grid dots
    d.rounded_rectangle([x0, y0, x0 + w, y0 + h], radius=8, fill=(246, 247, 248), outline=(214, 218, 224), width=1)
    for gx in range(int(x0) + 18, int(x0 + w) - 10, 22):
        for gy in range(int(y0) + 34, int(y0 + h) - 10, 22):
            d.point((gx, gy), fill=(210, 214, 220))
    # Top micro caption bar
    d.text((x0 + 18, y0 + 11), title, font=get_font("mono_bold", 12), fill=(124, 130, 140))
    d.line([(x0 + 16, y0 + 30), (x0 + w - 16, y0 + 30)], fill=(224, 227, 232), width=1)

    n = max(1, len(nodes))
    pad_x = 24
    gap = 30
    box_w = int((w - 2 * pad_x - (n - 1) * gap) / n)
    box_h = 84
    by0 = y0 + 54
    accents = [(42, 92, 196), (20, 168, 110), (54, 62, 74), (20, 168, 110)]
    f_node = get_font("sans_bold", 19)
    f_idx = get_font("mono_bold", 11)
    for i, label in enumerate(nodes):
        bx = x0 + pad_x + i * (box_w + gap)
        ac = accents[i % len(accents)]
        # Soft hairline resting shadow
        d.rounded_rectangle([bx + 1, by0 + 3, bx + box_w + 1, by0 + box_h + 3], radius=6, fill=(224, 227, 232))
        # Crisp pure-white node card with top slim accent rule
        d.rounded_rectangle([bx, by0, bx + box_w, by0 + box_h], radius=6, fill=(255, 255, 255), outline=(196, 202, 210), width=1)
        d.rectangle([bx + 10, by0 + 1, bx + 40, by0 + 4], fill=ac)
        d.text((bx + 12, by0 + 12), f"0{i + 1}", font=f_idx, fill=ac)
        bb = d.textbbox((0, 0), label, font=f_node)
        tw, th = bb[2] - bb[0], bb[3] - bb[1]
        d.text((bx + (box_w - tw) // 2 - bb[0], by0 + 40 + (30 - th) // 2 - bb[1]), label, font=f_node, fill=(24, 28, 34))
        if i < n - 1:
            ax0 = bx + box_w + 3
            ax1 = bx + box_w + gap - 3
            ay = by0 + box_h // 2
            d.line([(ax0, ay), (ax1 - 5, ay)], fill=(128, 136, 148), width=2)
            d.polygon([(ax1, ay), (ax1 - 7, ay - 4), (ax1 - 7, ay + 4)], fill=(128, 136, 148))
    return y0 + h + 28


def _draw_laurel_wreath(draw, cx, cy, r=24, col=(128, 118, 178)):
    """Draw a delicate symmetrical laurel wreath for GitHub Trending #1 badge (matches u10d_gh.png!)."""
    for side in (-1, 1):
        for k in range(6):
            ang = math.radians(115 + k * 22)
            lx = cx + side * math.sin(ang) * r
            ly = cy - math.cos(ang) * r * 0.92
            leaf_a = ang + side * 0.45
            dx = math.cos(leaf_a) * 5.5
            dy = math.sin(leaf_a) * 3.2
            draw.polygon([
                (lx - dx, ly - dy),
                (lx + side * 2, ly - 5),
                (lx + dx, ly + dy),
                (lx - side * 1, ly + 2),
            ], fill=col)
    draw.text((cx - 5, cy - 11), "1", font=get_font("sans_bold", 20), fill=col)


# ---------------------------------------------------------------------------
# Master Document Renderer (Returns (PIL.Image RGB, anchors dict))
# ---------------------------------------------------------------------------
def render_document(doc_spec, width=1060, height=1380, base_dir=None):
    doc_type = doc_spec.get("doc_type", "official_doc")
    anchors = {}

    # 1. OFFICIAL DOC (U01 — Apple-level clean support doc + realistic top nav bar!)
    if doc_type == "official_doc":
        tex = generate_paper_texture(width, height, base_rgb=(246, 246, 243), kind="editorial_white", seed=101)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        # Authentic sleek minimalist top portal nav bar (matches u01_open.png!)
        nav_items = doc_spec.get("nav_items", ["标准首页", "技术规范", "动力电池", "安全测试", "循环校准", "下载中心", "公开征询", "支持"])
        f_nav = get_font("sans_reg", 15)
        draw.rectangle([0, 0, width, 54], fill=(242, 242, 239))
        draw.line([(0, 54), (width, 54)], fill=(216, 218, 222), width=1)
        # Minimalist geometric emblem icon
        draw.rounded_rectangle([94, 18, 112, 36], radius=4, fill=(32, 35, 40))
        draw.ellipse([99, 23, 107, 31], fill=(246, 246, 243))
        nx = 154
        step_x = (width - 280) // max(1, len(nav_items))
        for it in nav_items:
            draw.text((nx, 18), it, font=f_nav, fill=(68, 72, 78))
            nx += step_x
        # Tiny search magnifier vector icon on right
        sx, sy = width - 92, 25
        draw.ellipse([sx - 6, sy - 6, sx + 5, sy + 5], outline=(68, 72, 78), width=2)
        draw.line([(sx + 4, sy + 4), (sx + 9, sy + 9)], fill=(68, 72, 78), width=2)

        lx = 128
        rw = width - lx - 86
        y = 112
        # Main bold title
        y, t_boxes = draw_wrapped_tracked(draw, lx, y, doc_spec.get("title", ""), get_font("sans_bold", 45), (20, 22, 26), rw, 1.38, pad_x=7, pad_y_ratio=0.18)
        anchors["title"] = t_boxes
        y += 14
        if doc_spec.get("subtitle"):
            y, s_boxes = draw_wrapped_tracked(draw, lx, y, doc_spec["subtitle"], get_font("sans_reg", 22), (82, 86, 94), rw, 1.48)
            anchors["subtitle"] = s_boxes
            y += 38
        if doc_spec.get("section_heading"):
            y, h2_boxes = draw_wrapped_tracked(draw, lx, y, doc_spec["section_heading"], get_font("sans_bold", 31), (22, 24, 28), rw, 1.38)
            anchors["section_heading"] = h2_boxes
            y += 22
        f_body = get_font("sans_reg", 23)
        for idx, p in enumerate(doc_spec.get("paragraphs", [])):
            y, p_boxes = draw_wrapped_tracked(draw, lx, y, p, f_body, (44, 48, 54), rw, 1.66, pad_x=6, pad_y_ratio=0.20)
            anchors[f"para:{idx}"] = p_boxes
            y += 28
        # Authentic subtle fine-print footnote at bottom (matches u01_open.png!)
        y += 12
        draw.line([(lx, y), (lx + rw, y)], fill=(214, 216, 220), width=1)
        fn = doc_spec.get("footnote", "* 本规范引用的循环衰减评估模型与热失控测试方法依据国家动力电池标准技术委员会 2026 年度修订公报执行。")
        draw_wrapped_tracked(draw, lx, y + 16, fn, get_font("sans_reg", 15), (124, 128, 134), rw, 1.55)
        return img, anchors

    # 2. PRODUCT SPEC SHEET (U02 — Philips-grade datasheet + seamless real white-studio product photo!)
    if doc_type == "spec_sheet":
        tex = generate_paper_texture(width, height, base_rgb=(248, 248, 245), kind="editorial_white", seed=102)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        lx = 128
        y = 74
        brand = doc_spec.get("brand", "SOLIDCELL")
        brand_sub = doc_spec.get("brand_sub", "EV Power")
        brand_col = tuple(doc_spec.get("brand_color", [18, 96, 178]))
        # Original minimalist Swiss-grid industrial datasheet nameplate (zero brand imitation!)
        bw, bh = 276, 118
        badge = Image.new("RGB", (bw, bh), (255, 255, 255))
        bd = ImageDraw.Draw(badge)
        bd.rectangle([0, 0, bw - 1, bh - 1], outline=(36, 42, 52), width=2)
        # Left solid industrial color block with crisp geometric glyph
        bd.rectangle([0, 0, 68, bh], fill=brand_col)
        bd.rectangle([18, 34, 50, 84], outline=(255, 255, 255), width=3)
        bd.rectangle([26, 26, 42, 34], fill=(255, 255, 255))
        bd.rectangle([25, 48, 43, 76], fill=(255, 255, 255))
        # Right Swiss typographic wordmark + sub-line rule
        bd.text((86, 22), brand, font=get_font("sans_bold", 28), fill=(22, 26, 32))
        bd.line([(86, 62), (bw - 20, 62)], fill=(208, 212, 218), width=1)
        bd.text((86, 72), f"{brand_sub.upper()} · SPEC", font=get_font("mono_bold", 14), fill=brand_col)
        img.paste(badge, (lx, y + 18))
        draw = ImageDraw.Draw(img)

        # Seamless white-studio real product photograph on right!
        if doc_spec.get("image_path"):
            paste_editorial_photo(img, (width - 470, y - 6, width - 54, y + 230), doc_spec["image_path"], base_dir, seamless_white=True)

        draw = ImageDraw.Draw(img)
        y += 226
        y, sboxes = draw_wrapped_tracked(draw, lx, y, doc_spec.get("slogan", ""), get_font("sans_bold", 34), (16, 84, 146), 560, 1.38)
        anchors["slogan"] = sboxes
        y += 18
        if doc_spec.get("model_name"):
            draw.text((lx, y), doc_spec["model_name"], font=get_font("sans_bold", 21), fill=(30, 34, 40))
            y += 34
        y += 18
        draw.line([(lx, y), (width - 78, y)], fill=(212, 216, 222), width=1)
        y += 30
        f_sec = get_font("sans_bold", 24)
        f_item = get_font("sans_reg", 22)
        f_code = get_font("mono_bold", 22)
        draw.text((lx, y), doc_spec.get("spec_heading", "核心技术指标"), font=f_sec, fill=(22, 26, 32))
        y += 46
        t_off, b_off, ih = line_ink_metrics(draw, f_code)
        pad_y = max(4, int(round(ih * 0.24)))
        for idx, item in enumerate(doc_spec.get("specs", [])):
            # Clean centered bullet dot
            mid_bullet = y + (t_off + b_off) // 2
            draw.ellipse([lx + 4, mid_bullet - 3, lx + 10, mid_bullet + 3], fill=(42, 48, 56))
            if isinstance(item, dict):
                prefix = item.get("prefix", "")
                token = item.get("token", "")
                suffix = item.get("suffix", "")
                cx = lx + 24
                if prefix:
                    draw.text((cx, y), prefix, font=f_item, fill=(46, 52, 60))
                    cx += text_width(draw, prefix, f_item) + 6
                if token:
                    draw.text((cx, y), token, font=f_code, fill=(16, 20, 26))
                    bb = draw.textbbox((cx, y), token, font=f_code)
                    anchors[f"param:{idx}"] = [(int(bb[0] - 6), int(y + t_off - pad_y), int(bb[2] + 6), int(y + b_off + pad_y), token)]
                    cx = bb[2] + 10
                if suffix:
                    draw.text((cx, y), suffix, font=f_item, fill=(46, 52, 60))
            else:
                _, iboxes = draw_wrapped_tracked(draw, lx + 24, y, str(item), f_item, (46, 52, 60), width - lx - 104, 1.50)
                anchors[f"param:{idx}"] = iboxes
            y += 50
        if doc_spec.get("applications"):
            y += 24
            draw.text((lx, y), "典型应用场景", font=f_sec, fill=(22, 26, 32))
            y += 42
            for app in doc_spec["applications"]:
                draw.text((lx + 20, y), f"•  {app}", font=f_item, fill=(76, 82, 92))
                y += 38
        return img, anchors

    # 3. NEWS REPORT / 2-COLUMN NEWSPAPER (U03 — Authentic BBC / WeChat / Tech Media + Real Editorial Photos!)
    if doc_type == "news_report":
        style = doc_spec.get("masthead_style", "bbc_red")
        tex = generate_paper_texture(width, height, base_rgb=(247, 246, 242), kind="editorial_white", seed=103 + len(style))
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        lx = 106
        rw = width - lx - 66
        y = 0
        two_col = False

        if style == "bbc_red":
            two_col = True
            draw.rectangle([0, 0, width, 48], fill=(248, 248, 246))
            for bi, ch in enumerate(doc_spec.get("brand_letters", ["G", "N", "N"])[:4]):
                bx = lx + bi * 34
                draw.rectangle([bx, 11, bx + 28, 37], fill=(18, 20, 24))
                bb = draw.textbbox((0, 0), ch, font=get_font("sans_bold", 20))
                draw.text((bx + (28 - (bb[2] - bb[0])) // 2 - bb[0], 11 + (26 - (bb[3] - bb[1])) // 2 - bb[1]), ch, font=get_font("sans_bold", 20), fill=(255, 255, 255))
            draw.rectangle([0, 48, width, 126], fill=(178, 18, 20))
            draw.text((lx, 56), doc_spec.get("masthead", "NEWS 中文"), font=get_font("sans_bold", 32), fill=(255, 255, 255))
            draw.text((lx, 98), "主页    |    视频    |    深度报道", font=get_font("sans_reg", 15), fill=(252, 224, 224))
            draw.line([(lx, 123), (lx + 32, 123)], fill=(255, 255, 255), width=3)
            # Sub-channel white bar
            draw.rectangle([0, 126, width, 160], fill=(244, 244, 242))
            draw.line([(0, 160), (width, 160)], fill=(216, 216, 214), width=1)
            draw.text((lx, 135), "国际   |   科技   |   能源   |   商业   |   科学   |   专题", font=get_font("sans_reg", 15), fill=(62, 66, 72))
            y = 192
        elif style == "wechat":
            draw.rectangle([0, 0, width, 58], fill=(242, 242, 239))
            draw.text((lx, 18), doc_spec.get("masthead", "所在位置：产业科技网首页 > 滚动 > 正文"), font=get_font("sans_reg", 17), fill=(98, 102, 110))
            draw.line([(lx, 56), (lx + 92, 56)], fill=(184, 26, 28), width=2)
            draw.line([(lx + 92, 56), (width - 66, 56)], fill=(212, 214, 218), width=1)
            y = 94
        else:
            draw.rectangle([0, 0, width, 64], fill=(20, 24, 30))
            draw.text((lx, 18), doc_spec.get("masthead", "DEEPTECH WIRE · 产业头条"), font=get_font("sans_bold", 24), fill=(244, 246, 248))
            draw.rectangle([width - 196, 17, width - 66, 47], fill=(18, 238, 148))
            fb = get_font("mono_bold", 17)
            bb = draw.textbbox((0, 0), "BREAKING", font=fb)
            draw.text((width - 196 + (130 - (bb[2] - bb[0])) // 2 - bb[0], 17 + (30 - (bb[3] - bb[1])) // 2 - bb[1]), "BREAKING", font=fb, fill=(14, 18, 22))
            y = 98

        main_w = int(rw * 0.68) if two_col else rw
        y, hboxes = draw_wrapped_tracked(draw, lx, y, doc_spec.get("title", ""), get_font("sans_bold", 42 if two_col else 44), (18, 20, 24), main_w, 1.32)
        anchors["title"] = hboxes
        y += 10
        draw.text((lx, y), doc_spec.get("meta", "2026年8月 · 深度报道组"), font=get_font("sans_reg", 17), fill=(112, 118, 126))
        y += 34

        if two_col:
            # Right authentic '头条新闻' sidebar column (matches u03_bbc.png!)
            sx = lx + main_w + 30
            sw = rw - main_w - 30
            sy = 198
            draw.text((sx, sy), "头条新闻", font=get_font("sans_bold", 22), fill=(24, 26, 30))
            sy += 38
            side_items = doc_spec.get("sidebar", [
                ("欧洲车企联合评估固态电芯冬测准入细则", "40 分钟前"),
                ("上游硫化物电解质产能扩张提速", "2 小时前"),
                ("下一代高压快充桩接口标准进入公示期", "4 小时前"),
            ])
            for stxt, stime in side_items:
                draw.rectangle([sx, sy, sx + sw, sy + 104], fill=(240, 240, 236))
                draw_wrapped_tracked(draw, sx + 12, sy + 12, stxt, get_font("sans_bold", 16), (36, 40, 46), sw - 24, 1.42)
                draw.text((sx + 12, sy + 76), stime, font=get_font("sans_reg", 13), fill=(122, 126, 134))
                sy += 116

        if doc_spec.get("image_path"):
            ih = int(main_w * 0.54)
            paste_editorial_photo(img, (lx, y, lx + main_w, y + ih), doc_spec["image_path"], base_dir, radius=2, border_col=(204, 206, 210), shadow=False, paper_blend=0.05)
            draw = ImageDraw.Draw(img)
            y += ih + 8
            if doc_spec.get("caption"):
                draw.text((lx, y), doc_spec["caption"], font=get_font("sans_reg", 14), fill=(116, 120, 128))
                y += 28
            else:
                y += 14

        if doc_spec.get("dark_quote"):
            qh = 178
            draw.rounded_rectangle([lx, y, lx + main_w, y + qh], radius=8, fill=(18, 20, 24), outline=(54, 60, 68), width=1)
            draw.ellipse([lx + 22, y + 18, lx + 56, y + 52], fill=(28, 168, 114))
            draw.text((lx + 30, y + 26), "PL", font=get_font("mono_bold", 15), fill=(255, 255, 255))
            draw.text((lx + 68, y + 22), doc_spec.get("dark_quote_author", "@PowerLab · 评审委员会"), font=get_font("sans_bold", 17), fill=(230, 236, 242))
            _, qboxes = draw_wrapped_tracked(draw, lx + 24, y + 68, doc_spec["dark_quote"], get_font("sans_bold", 24), (242, 246, 248), main_w - 48, 1.48)
            anchors["quote"] = qboxes
            y += qh + 26

        for idx, p in enumerate(doc_spec.get("paragraphs", [])):
            y, pb = draw_wrapped_tracked(draw, lx, y, p, get_font("sans_reg", 22), (42, 46, 54), main_w, 1.62)
            anchors[f"para:{idx}"] = pb
            y += 22
        return img, anchors

    # 4. ACADEMIC JOURNAL / NATURE (U04 — Exact high-res u04_nature.png aesthetic!)
    if doc_type == "journal_article":
        tex = generate_paper_texture(width, height, base_rgb=(247, 247, 244), kind="editorial_white", seed=104)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        lx = 112
        rw = width - lx - 72
        y = 18
        # Big authoritative lowercase serif masthead (matches 'nature' in u04_nature.png!)
        j_name = doc_spec.get("journal_name", "frontier")
        draw.text((lx, y), j_name, font=get_font("serif_bold", 54), fill=(18, 20, 24))
        vj = "View all journals"
        f_vj = get_font("sans_reg", 15)
        vjw = text_width(draw, vj, f_vj)
        draw.text((width - 72 - vjw, y + 22), vj, font=f_vj, fill=(62, 66, 72))
        draw.line([(width - 72 - vjw, y + 41), (width - 72, y + 41)], fill=(90, 94, 100), width=1)
        y += 74
        # Underlined dropdown nav items
        f_nv = get_font("sans_bold", 16)
        nx = lx
        for it in ["Explore content", "About the journal", "Publish with us", "Subscribe"]:
            iw = text_width(draw, it, f_nv)
            draw.text((nx, y), it, font=f_nv, fill=(32, 36, 40))
            draw.line([(nx, y + 22), (nx + iw, y + 22)], fill=(48, 52, 58), width=1)
            nx += iw + 42
        y += 38
        # Iconic thick 3px solid black rule across full page!
        draw.line([(0, y), (width, y)], fill=(18, 20, 24), width=4)
        y += 30
        bc = doc_spec.get("breadcrumb", "frontier  >  news  >  article")
        draw.text((lx, y), bc, font=get_font("sans_reg", 17), fill=(86, 92, 100))
        y += 48
        # NEWS | DATE line (strictly centered ink metrics for inline replace!)
        tag = doc_spec.get("kicker", "NEWS")
        date_en = doc_spec.get("date_en", "01 August 2026")
        f_tag = get_font("sans_bold", 18)
        f_dt = get_font("sans_reg", 18)
        draw.text((lx, y), tag, font=f_tag, fill=(88, 94, 102))
        dx = lx + text_width(draw, tag, f_tag) + 18
        draw.line([(dx - 9, y + 2), (dx - 9, y + 24)], fill=(176, 180, 186), width=2)
        draw.text((dx, y), date_en, font=f_dt, fill=(68, 72, 80))
        to, bo, ih = line_ink_metrics(draw, f_dt)
        bb_d = draw.textbbox((dx, y), date_en, font=f_dt)
        anchors["date"] = [(int(bb_d[0] - 5), int(y + to - 5), int(bb_d[2] + 6), int(y + bo + 5), date_en)]
        if doc_spec.get("date_extra"):
            draw.text((bb_d[2] + 24, y), doc_spec["date_extra"], font=f_dt, fill=(116, 120, 128))
        y += 62

        # Notice: NO fake solid blue dot here! The REAL punched binder hole sits on the left margin showing the cobalt blue backing sheet!
        f_serif = get_font("serif_bold", 48)
        y, tboxes = draw_wrapped_tracked(draw, lx, y, doc_spec.get("title_en", ""), f_serif, (16, 18, 22), rw, 1.28, pad_x=7, pad_y_ratio=0.14)
        anchors["title"] = tboxes

        if doc_spec.get("title_zh"):
            f_zh = get_font("sans_bold", 33)
            zh_lines = wrap_text(draw, doc_spec["title_zh"], f_zh, rw)
            zh_boxes = []
            cy = y + 8
            for zl in zh_lines:
                zw = text_width(draw, zl, f_zh)
                zh_boxes.append((int(lx - 6), int(cy), int(lx + zw + 16), int(cy + 48), zl))
                cy += 54
            anchors["bilingual_zh"] = zh_boxes
            y = cy + 18
        else:
            y += 24

        if doc_spec.get("abstract"):
            y, ab = draw_wrapped_tracked(draw, lx, y, doc_spec["abstract"], get_font("serif_bold", 21), (36, 40, 46), rw, 1.50)
            anchors["abstract"] = ab
            y += 28
        # Author byline + circular social icons (matches u04_nature.png!)
        author_line = doc_spec.get("byline", "By Dr. Elena Vance & National Battery Desk")
        draw.text((lx, y), author_line, font=get_font("sans_reg", 17), fill=(68, 74, 82))
        y += 38
        for si, sym in enumerate(["@", "X", "in", "PDF"]):
            scx = lx + 18 + si * 48
            draw.ellipse([scx - 18, y, scx + 18, y + 36], fill=(228, 228, 224))
            fs = get_font("mono_bold", 12)
            sb = draw.textbbox((0, 0), sym, font=fs)
            draw.text((scx - (sb[2] - sb[0]) // 2 - sb[0], y + 18 - (sb[3] - sb[1]) // 2 - sb[1]), sym, font=fs, fill=(46, 50, 56))
        y += 60
        if doc_spec.get("formula"):
            draw.rounded_rectangle([lx, y, width - 72, y + 82], radius=4, fill=(238, 240, 242), outline=(204, 208, 214), width=1)
            f_eq = get_font("serif_bold", 28)
            eb = draw.textbbox((0, 0), doc_spec["formula"], font=f_eq)
            draw.text((lx + (rw - (eb[2] - eb[0])) // 2 - eb[0], y + (82 - (eb[3] - eb[1])) // 2 - eb[1]), doc_spec["formula"], font=f_eq, fill=(20, 24, 30))
            anchors["formula"] = [(lx, y, width - 72, y + 82, doc_spec["formula"])]
        return img, anchors

    # 5. TILTED LONG-FORM TECH BLOG (U06 grid manuscript paper!) & WARM PHOTO DOC (U07a rich warm cotton!)
    if doc_type in ("tilted_blog", "warm_photo_doc"):
        is_warm = (doc_type == "warm_photo_doc")
        tall_h = max(height, doc_spec.get("canvas_height", 1900))
        if is_warm:
            tex = generate_paper_texture(width, tall_h, base_rgb=(241, 236, 225), kind="warm_cotton", seed=207)
        else:
            tex = generate_paper_texture(width, tall_h, base_rgb=(246, 246, 244), kind="grid_manuscript", seed=206)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        lx = 98
        rw = width - 196
        y = 66

        # Optional real editorial header photograph banner (for U06 blog intro!)
        if doc_spec.get("banner_image_path"):
            bh = 210
            paste_editorial_photo(img, (lx, y, lx + rw, y + bh), doc_spec["banner_image_path"], base_dir, radius=8, border_col=(186, 190, 196), shadow=True)
            # Subtle bottom dark scrim inside banner for crisp title legibility
            ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
            ImageDraw.Draw(ov).rounded_rectangle([lx, y + bh - 92, lx + rw, y + bh], radius=8, fill=(10, 14, 18, 185))
            img = Image.alpha_composite(img.convert("RGBA"), ov).convert("RGB")
            draw = ImageDraw.Draw(img)
            draw.text((lx + 24, y + bh - 78), doc_spec.get("banner_kicker", "ENGINEERING LOG // FIELD REPORT"), font=get_font("mono_bold", 14), fill=(36, 238, 156))
            draw.text((lx + 24, y + bh - 50), doc_spec.get("banner_title", ""), font=get_font("sans_bold", 31), fill=(252, 253, 254))
            y += bh + 34
        elif doc_spec.get("title"):
            y, tb = draw_wrapped_tracked(draw, lx, y, doc_spec["title"], get_font("sans_bold", 36), (26, 24, 22), rw, 1.38)
            anchors["title"] = tb
            y += 28

        f_body = get_font("sans_reg", 25)
        para_idx = 0
        for blk in doc_spec.get("blocks", []):
            btype = blk.get("type", "para")
            if btype == "para":
                y, pb = draw_wrapped_tracked(draw, lx, y, blk["text"], f_body, (38, 40, 44), rw, 1.78, pad_x=7, pad_y_ratio=0.22)
                anchors[f"para:{para_idx}"] = pb
                para_idx += 1
                y += 30
            elif btype == "diagram":
                y = draw_refined_diagram(img, lx, y, rw, blk.get("nodes", []), blk.get("title", "PROTOCOL FLOW // ARCHITECTURE"))
                draw = ImageDraw.Draw(img)
            elif btype == "photo":
                ph = blk.get("height", 320)
                paste_editorial_photo(img, (lx + 38, y, lx + rw - 38, y + ph), blk.get("image_path"), base_dir, radius=6, border_col=(188, 182, 170), shadow=True, paper_blend=0.04)
                draw = ImageDraw.Draw(img)
                y += ph + 34
        return img, anchors

    # 6. GITHUB README (U10d — Exact match to u10d_gh.png: underlined langs, vector badge icons, laurel trophy!)
    if doc_type == "github_readme":
        tex = generate_paper_texture(width, height, base_rgb=(249, 249, 248), kind="editorial_white", seed=210)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        y = 58
        langs = doc_spec.get("lang_list", ["简体中文", "English", "日本語", "Deutsch", "Español", "Bahasa Indonesia", "Italiano", "Français"])
        f_lang = get_font("sans_reg", 17)
        gap_l = 18
        total_lw = sum(text_width(draw, lg, f_lang) for lg in langs) + gap_l * (len(langs) - 1)
        lx_cur = (width - total_lw) // 2
        for i, lg in enumerate(langs):
            lw = text_width(draw, lg, f_lang)
            draw.text((lx_cur, y), lg, font=f_lang, fill=(64, 114, 206))
            draw.line([(lx_cur, y + 23), (lx_cur + lw, y + 23)], fill=(120, 156, 222), width=1)
            if i < len(langs) - 1:
                draw.text((lx_cur + lw + 6, y), "·", font=f_lang, fill=(150, 156, 166))
            lx_cur += lw + gap_l
        y += 66
        draw.line([(120, y - 18), (width - 120, y - 18)], fill=(224, 226, 230), width=1)

        # Centered bold title (with dead-centered highlight box!)
        f_title = get_font("sans_bold", 54)
        title = doc_spec.get("title", "OpenGate: 智能门禁协议桥接")
        bb_t = draw.textbbox((0, 0), title, font=f_title)
        tw = bb_t[2] - bb_t[0]
        to, bo, ih = line_ink_metrics(draw, f_title)
        tx = (width - tw) // 2
        draw.text((tx, y), title, font=f_title, fill=(18, 22, 26))
        anchors["title"] = [(int(tx - 16), int(y + to - 10), int(tx + tw + 16), int(y + bo + 10), title)]
        y += ih + 46
        draw.line([(120, y - 14), (width - 120, y - 14)], fill=(230, 232, 236), width=1)

        # Centered subtitles (strictly centered ink boxes!)
        f_sub = get_font("sans_bold", 27)
        s_to, s_bo, s_ih = line_ink_metrics(draw, f_sub)
        for idx, line in enumerate(doc_spec.get("subtitles", [])):
            sw = text_width(draw, line, f_sub)
            sx = (width - sw) // 2
            draw.text((sx, y), line, font=f_sub, fill=(38, 42, 48))
            anchors[f"para:{idx}"] = [(int(sx - 10), int(y + s_to - 7), int(sx + sw + 10), int(y + s_bo + 7), line)]
            y += s_ih + 34

        y += 16
        # Dual-tone crisp Shields.io badges with tiny geometric icons!
        badges = doc_spec.get("badges", [])
        f_b = get_font("mono_bold", 15)
        b_dims = []
        for k, v, _ in badges:
            b_dims.append((text_width(draw, k, f_b) + 32, text_width(draw, v, f_b) + 20))
        total_bw = sum(a + b for a, b in b_dims) + max(0, len(badges) - 1) * 12
        bx = (width - total_bw) // 2
        bh = 34
        for idx, ((k, v, col_hex), (kw, vw)) in enumerate(zip(badges, b_dims)):
            c = tuple(int(col_hex.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))
            draw.rounded_rectangle([bx, y, bx + kw + vw, y + bh], radius=4, fill=c)
            draw.rounded_rectangle([bx, y, bx + kw, y + bh], radius=4, fill=(68, 72, 78))
            draw.rectangle([bx + kw - 4, y, bx + kw, y + bh], fill=(68, 72, 78))
            # Crisp tiny icon dot/diamond inside left dark half
            icx, icy = bx + 11, y + bh // 2
            draw.polygon([(icx, icy - 4), (icx + 4, icy), (icx, icy + 4), (icx - 4, icy)], fill=(225, 232, 240))
            kb = draw.textbbox((0, 0), k, font=f_b)
            vb = draw.textbbox((0, 0), v, font=f_b)
            draw.text((bx + 21 - kb[0], y + (bh - (kb[3] - kb[1])) // 2 - kb[1]), k, font=f_b, fill=(255, 255, 255))
            draw.text((bx + kw + 10 - vb[0], y + (bh - (vb[3] - vb[1])) // 2 - vb[1]), v, font=f_b, fill=(255, 255, 255))
            bx += kw + vw + 12

        y += 72
        # Iconic purple-bordered GitHub Trending badge with symmetrical laurel wreath! (u10d_gh.png!)
        trophy = doc_spec.get("trophy", "#1 Repository Of The Day")
        t_box_w, t_box_h = 410, 88
        tx0 = (width - t_box_w) // 2
        draw.rounded_rectangle([tx0, y, tx0 + t_box_w, y + t_box_h], radius=16, fill=(253, 252, 255), outline=(142, 132, 188), width=2)
        _draw_laurel_wreath(draw, tx0 + 56, y + t_box_h // 2, r=23, col=(128, 118, 178))
        draw.text((tx0 + 104, y + 18), "GITHUB TRENDING", font=get_font("mono_bold", 14), fill=(138, 130, 178))
        draw.text((tx0 + 104, y + 41), trophy, font=get_font("sans_bold", 22), fill=(86, 78, 132))
        y += 126

        # Crisp bottom features strip (faint background text for realistic webpage continuation)
        f_ft = get_font("sans_reg", 20)
        draw.line([(140, y - 16), (width - 140, y - 16)], fill=(226, 228, 232), width=1)
        for ft in doc_spec.get("features", []):
            fw = text_width(draw, f"•  {ft}", f_ft)
            draw.text(((width - fw) // 2, y), f"•  {ft}", font=f_ft, fill=(106, 112, 122))
            y += 38
        return img, anchors

    # 7. DARK FORUM DOUBT POST (U09a)
    if doc_type == "dark_forum_doubt":
        tex = generate_paper_texture(width, height, base_rgb=(17, 19, 24), kind="dark_matte", seed=109)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        lx = 92
        rw = width - 184
        y = 70
        draw.ellipse([lx, y - 2, lx + 30, y + 28], fill=(72, 104, 224))
        draw.text((lx + 40, y + 3), doc_spec.get("forum_meta", "r/SiliconAudit · Posted by Prof. K. Lin · 4h ago"), font=get_font("mono", 17), fill=(142, 150, 166))
        y += 46
        y, tb = draw_wrapped_tracked(draw, lx, y, doc_spec.get("title_en", ""), get_font("sans_bold", 37), (242, 245, 250), rw, 1.38, pad_x=7, pad_y_ratio=0.18)
        anchors["title"] = tb
        if doc_spec.get("title_zh"):
            f_zh = get_font("sans_bold", 31)
            zlines = wrap_text(draw, doc_spec["title_zh"], f_zh, rw)
            zboxes = []
            cy = y + 8
            for zl in zlines:
                zw = text_width(draw, zl, f_zh)
                zboxes.append((int(lx - 6), int(cy), int(lx + zw + 18), int(cy + 48), zl))
                cy += 54
            anchors["bilingual_zh"] = zboxes
            y = cy + 24
        else:
            y += 24
        draw.line([(lx, y - 8), (lx + rw, y - 8)], fill=(42, 48, 58), width=1)
        y += 10
        for idx, p in enumerate(doc_spec.get("paragraphs", [])):
            y, pb = draw_wrapped_tracked(draw, lx, y, p, get_font("sans_reg", 23), (186, 194, 206), rw, 1.66)
            anchors[f"para:{idx}"] = pb
            y += 24
        return img, anchors

    # 8. FINANCE REPORT (U10e textured paper article)
    if doc_type == "finance_report":
        tex = generate_paper_texture(width, height, base_rgb=(245, 244, 240), kind="editorial_white", seed=115)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        lx = 98
        rw = width - 196
        y = 58
        draw.text((lx, y), doc_spec.get("masthead", "EQUITY RESEARCH · 2026 Q1 EARNINGS FLASH"), font=get_font("mono_bold", 16), fill=(112, 118, 126))
        y += 30
        draw.line([(lx, y), (width - 98, y)], fill=(198, 200, 204), width=2)
        y += 30
        y, tb = draw_wrapped_tracked(draw, lx, y, doc_spec.get("title", ""), get_font("sans_bold", 40), (18, 20, 24), rw, 1.36)
        anchors["title"] = tb
        y += 26
        for idx, p in enumerate(doc_spec.get("paragraphs", [])):
            y, pb = draw_wrapped_tracked(draw, lx, y, p, get_font("sans_reg", 24), (42, 46, 54), rw, 1.72, pad_x=6, pad_y_ratio=0.20)
            anchors[f"para:{idx}"] = pb
            y += 26
        return img, anchors

    # 9. SOCIAL POST CARD (U11 / U12 — Crisp X/Twitter style + real embedded photo!)
    if doc_type == "social_post_card":
        tex = generate_paper_texture(width, height, base_rgb=(252, 252, 251), kind="editorial_white", seed=120 + len(doc_spec.get("author", "")))
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        draw.rounded_rectangle([1, 1, width - 2, height - 2], radius=16, outline=(212, 216, 222), width=2)
        av_col = tuple(doc_spec.get("avatar_color", [36, 108, 198]))
        draw.ellipse([22, 22, 68, 68], fill=av_col)
        ini = doc_spec.get("initials", "AX")
        fi = get_font("sans_bold", 19)
        ib = draw.textbbox((0, 0), ini, font=fi)
        draw.text((45 - (ib[2] - ib[0]) // 2 - ib[0], 45 - (ib[3] - ib[1]) // 2 - ib[1]), ini, font=fi, fill=(255, 255, 255))
        draw.text((80, 24), doc_spec.get("author", "DevAuthor"), font=get_font("sans_bold", 20), fill=(18, 20, 24))
        # Blue verified check dot
        aw = text_width(draw, doc_spec.get("author", "DevAuthor"), get_font("sans_bold", 20))
        draw.ellipse([86 + aw, 29, 102 + aw, 45], fill=(29, 155, 240))
        draw.text((80, 49), doc_spec.get("handle", "@dev · 2h"), font=get_font("mono", 14), fill=(116, 122, 132))
        y = 88
        y, pb = draw_wrapped_tracked(draw, 24, y, doc_spec.get("text", ""), get_font("sans_reg", 20), (26, 30, 36), width - 48, 1.56, pad_x=4, pad_y_ratio=0.18)
        anchors["text"] = pb
        y += 12
        if doc_spec.get("image_path") and y + 100 < height - 18:
            paste_editorial_photo(img, (24, y, width - 24, height - 42), doc_spec["image_path"], base_dir, radius=10, border_col=(214, 218, 224), shadow=False, paper_blend=0.02)
            draw = ImageDraw.Draw(img)
        # Subtle social engagement footer metrics
        draw.line([(24, height - 34), (width - 24, height - 34)], fill=(232, 234, 238), width=1)
        draw.text((26, height - 26), doc_spec.get("metrics", "Reply 184    Repost 1.2K    Like 8.4K"), font=get_font("mono", 12), fill=(132, 138, 148))
        return img, anchors

    # 10. ALERT / SUSPENSION CARD (U12)
    if doc_type == "alert_suspension_card":
        tex = generate_paper_texture(width, height, base_rgb=(252, 252, 251), kind="editorial_white", seed=125)
        img = Image.fromarray(tex)
        draw = ImageDraw.Draw(img)
        draw.rounded_rectangle([1, 1, width - 2, height - 2], radius=16, outline=(206, 210, 218), width=2)
        cx = width // 2
        draw.ellipse([cx - 28, 32, cx + 28, 88], fill=(22, 24, 28))
        fb = get_font("impact", 32)
        eb = draw.textbbox((0, 0), "!", font=fb)
        draw.text((cx - (eb[2] - eb[0]) // 2 - eb[0], 60 - (eb[3] - eb[1]) // 2 - eb[1]), "!", font=fb, fill=(255, 255, 255))
        hdr = doc_spec.get("header", "Sign in · Platform Security")
        hw = text_width(draw, hdr, get_font("sans_bold", 27))
        draw.text((cx - hw // 2, 106), hdr, font=get_font("sans_bold", 27), fill=(22, 24, 28))
        bx0, by0, bx1, by1 = 44, 158, width - 44, 304
        draw.rounded_rectangle([bx0, by0, bx1, by1], radius=10, fill=(253, 236, 234), outline=(224, 92, 92), width=2)
        draw_wrapped_tracked(draw, bx0 + 24, by0 + 28, doc_spec.get("alert_text", ""), get_font("sans_bold", 21), (172, 30, 30), (bx1 - bx0) - 48, 1.54)
        draw.rounded_rectangle([44, 336, width - 44, 390], radius=8, fill=(238, 240, 244), outline=(206, 210, 218), width=1)
        sub = doc_spec.get("footer", "Contact Support · Appeal Case #8492")
        sw = text_width(draw, sub, get_font("mono", 16))
        draw.text((cx - sw // 2, 354), sub, font=get_font("mono", 16), fill=(96, 102, 112))
        return img, anchors

    tex = generate_paper_texture(width, height, base_rgb=(246, 246, 243), kind="editorial_white", seed=99)
    return Image.fromarray(tex), anchors
