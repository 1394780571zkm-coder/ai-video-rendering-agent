from __future__ import annotations
import argparse
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage


def remove_white(source: Path, destination: Path) -> None:
    im = ImageOps.exif_transpose(Image.open(source)).convert('RGBA')
    a = np.asarray(im).copy()
    rgb = a[:, :, :3].astype(np.float32)
    # Seed only pixels connected to the image border. Never erase isolated white
    # features (eye highlights, text on clothes, etc.) inside the foreground.
    distance = np.max(255 - rgb, axis=2)
    candidate = distance < 35
    seed = np.zeros(candidate.shape, dtype=bool)
    seed[0, :] = candidate[0, :]; seed[-1, :] = candidate[-1, :]
    seed[:, 0] = candidate[:, 0]; seed[:, -1] = candidate[:, -1]
    if seed.mean() < 0.0001:
        raise ValueError('未检测到边缘白色背景；请改用适合该图片的主体分割方法。')
    background = ndimage.binary_propagation(seed, mask=candidate)
    # Soften near-white pixels connected to the background; keep the rest opaque.
    alpha = np.ones(distance.shape, dtype=np.float32) * 255
    alpha[background] = np.clip((distance[background] - 2) * (255 / 33), 0, 255)
    alpha = np.minimum(alpha, a[:, :, 3])
    # Undo the white background mixed into partially transparent edge pixels.
    partial = (alpha > 0) & (alpha < 255)
    frac = np.maximum(alpha[partial, None] / 255, 1 / 255)
    a[:, :, :3][partial] = np.clip((rgb[partial] - 255 * (1 - frac)) / frac, 0, 255).astype('uint8')
    a[:, :, 3] = alpha.astype('uint8')
    destination.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(a, 'RGBA').save(destination)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='抠除与图像边缘连通的近白色背景；保留原图尺寸。')
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error('输出不能覆盖原图')
    remove_white(args.source, args.output)
