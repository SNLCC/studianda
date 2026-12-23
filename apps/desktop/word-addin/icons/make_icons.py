#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 Word 加载项 Ribbon 的两张原创图标：citestyle.png 与 journalabbr.png。

全部为几何图形绘制；不引用任何第三方图标/字体资源。
不渲染任何文字（避免字体许可问题），只用矩形、圆角、三角形、线段等基本形状。
脚本不依赖随机数、不依赖字体，重复运行输出逐字节稳定。

绘制方式：先在 4 倍画布（128x128）上用硬边几何图形绘制，再按「预乘 alpha」缩小到
32x32（LANCZOS），得到干净的抗锯齿边缘与透明背景。色板与既有 6 张图标一致：
米色纸张 #F4EEDF、深墨描边 #3A342E、朱红点缀 #B5442F、青灰 #6F8F7A。

用法（在工作区根目录或本目录执行均可）：
    python make_icons.py                 # 生成 citestyle.png / journalabbr.png
    python make_icons.py --preview DIR   # 额外输出 4x / 16x 自查预览图到 DIR
"""

from __future__ import annotations

import argparse
import os

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

# ---------------------------------------------------------------------------
# 基本设置
# ---------------------------------------------------------------------------
SIZE = 32           # 输出尺寸（Word Ribbon 图标 32x32）
SS = 4              # 超采样倍数
N = SIZE * SS       # 实际绘制画布边长（128）

# 与既有 6 张图标统一的色板（数值取自既有图标的原始生成脚本
# dev-notes/word-addin-spike/make-icons.py，保证新旧并排时颜色一致）
PAPER = (244, 238, 223, 255)        # #F4EEDF 米色纸张
PAPER_SHADE = (232, 224, 205, 255)  # 折角、书脊用的暗一档米色
INK = (44, 42, 36, 255)             # 深墨色描边（≈#3A342E）
RED = (177, 58, 42, 255)            # 朱红点缀（≈#B5442F）
SAGE = (111, 143, 122, 255)         # #6F8F7A 青灰（本项目色板的第三色）

STROKE = 1.15       # 32px 下的描边宽度（既有图标纸张轮廓为 18/16≈1.13px）
LINE = 0.95         # 图标里「文字行」的粗细（既有图标为 14/16≈0.88px）
HALO = 1.15         # 前景物件与纸张之间的米色缺口（既有图标红徽标外的纸色描边）

HERE = os.path.dirname(os.path.abspath(__file__))


# ---------------------------------------------------------------------------
# 几何小工具（所有坐标都用 32px 坐标系书写，内部按 SS 放大）
# ---------------------------------------------------------------------------
def _c(v: float) -> int:
    """32px 坐标 -> 画布像素坐标。"""
    return int(round(v * SS))


def _new_layer() -> Image.Image:
    return Image.new("RGBA", (N, N), (0, 0, 0, 0))


def _rounded(d: ImageDraw.ImageDraw, box, radius: float, fill=None,
             outline=None, width: float = 0.0) -> None:
    d.rounded_rectangle(
        [_c(box[0]), _c(box[1]), _c(box[2]), _c(box[3])],
        radius=_c(radius),
        fill=fill,
        outline=outline,
        width=max(1, _c(width)) if outline is not None else 0,
    )


def _hline(d: ImageDraw.ImageDraw, x0: float, x1: float, y: float,
           w: float, color) -> None:
    """两端圆头的横线（图标里的「文字行」）。"""
    _rounded(d, (x0, y - w / 2.0, x1, y + w / 2.0), w / 2.0, fill=color)


def _stroke(d: ImageDraw.ImageDraw, pts, color, width: float = STROKE,
            closed: bool = True) -> None:
    """给折线/多边形描边，joint='curve' 让转角成为圆角。"""
    ip = [(_c(x), _c(y)) for x, y in pts]
    if closed:
        ip = ip + [ip[0]]
    d.line(ip, fill=color, width=max(1, _c(width)), joint="curve")


def _poly(d: ImageDraw.ImageDraw, pts, fill, outline=None,
          width: float = STROKE) -> None:
    """填充多边形，可选描边（描边用圆角 joint）。"""
    d.polygon([(_c(x), _c(y)) for x, y in pts], fill=fill)
    if outline is not None:
        _stroke(d, pts, outline, width)


def _composite_with_halo(canvas: Image.Image, doc_mask: Image.Image,
                         layer: Image.Image) -> None:
    """把前景物件叠到画布上，并在它与纸张之间留一道米色缺口。

    缺口只出现在纸张上（用 doc_mask 裁剪），所以物件超出纸张的部分仍保持透明，
    不会在图标四周多出一圈米色描边。
    """
    radius = max(1, int(round(HALO * SS)))
    halo_alpha = layer.getchannel("A").filter(ImageFilter.MaxFilter(2 * radius + 1))
    halo = Image.new("RGBA", (N, N), PAPER)
    halo.putalpha(ImageChops.multiply(halo_alpha, doc_mask))
    canvas.alpha_composite(halo)
    canvas.alpha_composite(layer)


def _arrow_left(tip_x: float, tail_x: float, cy: float, head_h: float,
                head_len: float, shaft_h: float):
    """返回一个左向箭头的多边形点列（箭杆 + 箭头，整体平直）。"""
    base_x = tip_x + head_len
    return [
        (tip_x, cy),
        (base_x, cy - head_h / 2.0),
        (base_x, cy - shaft_h / 2.0),
        (tail_x, cy - shaft_h / 2.0),
        (tail_x, cy + shaft_h / 2.0),
        (base_x, cy + shaft_h / 2.0),
        (base_x, cy + head_h / 2.0),
    ]


# ---------------------------------------------------------------------------
# 图标一：引用样式库（citestyle）
#   带折角的纸张 + 3 条文字行 = 稿件；右下角 3 色色板（朱红 / 墨 / 青灰）= 样式。
# ---------------------------------------------------------------------------
def draw_citestyle() -> Image.Image:
    canvas = _new_layer()

    # ---- 纸张（右上角折角，与 insert.png 同一套画法）----
    x0, y0, x1, y1 = 3.4, 3.0, 20.9, 27.2
    fold = 3.6
    fold_a = (x1 - fold, y0)
    fold_b = (x1, y0 + fold)
    page = [(x0, y0), fold_a, fold_b, (x1, y1), (x0, y1)]

    doc = _new_layer()
    d = ImageDraw.Draw(doc)
    d.polygon([(_c(x), _c(y)) for x, y in page], fill=PAPER)
    _stroke(d, page, INK, STROKE)
    # 折角小三角：填暗一档米色，再描两条边（斜边已由纸张轮廓描过）
    flap = [fold_a, fold_b, (x1 - fold, y0 + fold)]
    d.polygon([(_c(x), _c(y)) for x, y in flap], fill=PAPER_SHADE)
    _stroke(d, flap, INK, STROKE * 0.85)
    # 文字行
    for y in (9.0, 12.5, 16.0):
        _hline(d, 6.9, 17.5, y, LINE, INK)

    doc_mask = doc.getchannel("A")
    canvas.alpha_composite(doc)

    # ---- 右下角色板：圆角卡片里 3 枚竖色块（朱红 / 墨 / 青灰 = 本项目色板）----
    card = _new_layer()
    cd = ImageDraw.Draw(card)
    cx0, cy0, cx1, cy1 = 18.6, 17.8, 29.4, 28.8
    _rounded(cd, (cx0, cy0, cx1, cy1), 2.0, fill=PAPER)
    inset, gap = 0.9, 0.45
    top, bottom = cy0 + inset, cy1 - inset
    chip_w = ((cx1 - inset) - (cx0 + inset) - 2 * gap) / 3.0
    bx = cx0 + inset
    for color in (RED, INK, SAGE):
        _rounded(cd, (bx, top, bx + chip_w, bottom), 0.4, fill=color)
        bx += chip_w + gap
    _rounded(cd, (cx0, cy0, cx1, cy1), 2.0, outline=INK, width=STROKE)

    _composite_with_halo(canvas, doc_mask, card)
    return canvas


# ---------------------------------------------------------------------------
# 图标二：期刊缩写（journalabbr）
#   书脊 + 文字行的期刊/合订本；右下角朱红左向箭头 = 缩写（把长标题压短）。
# ---------------------------------------------------------------------------
def draw_journalabbr() -> Image.Image:
    canvas = _new_layer()

    bx0, by0, bx1, by1 = 3.8, 3.0, 20.9, 28.2
    radius = 1.6
    spine_x = 8.4

    doc = _new_layer()
    d = ImageDraw.Draw(doc)
    # 封面
    _rounded(d, (bx0, by0, bx1, by1), radius, fill=PAPER)
    # 书脊（暗一档米色 + 一条分隔线）
    _rounded(d, (bx0, by0, spine_x, by1), radius, fill=PAPER_SHADE)
    d.line([(_c(spine_x), _c(by0 + 0.9)), (_c(spine_x), _c(by1 - 0.9))],
           fill=INK, width=max(1, _c(1.0)))
    # 外轮廓最后画，保证书脊不盖住描边
    _rounded(d, (bx0, by0, bx1, by1), radius, outline=INK, width=STROKE)

    # 文字行：前两行完整，第三行明显更短（被「缩写」的对象）
    for y in (9.2, 12.8):
        _hline(d, 10.2, 18.9, y, LINE, INK)
    _hline(d, 10.2, 15.8, 16.4, LINE, INK)

    doc_mask = doc.getchannel("A")
    canvas.alpha_composite(doc)

    # 右下角朱红左向箭头（压在封面上，周围留米色缺口）
    arrow = _new_layer()
    ad = ImageDraw.Draw(arrow)
    pts = _arrow_left(tip_x=17.6, tail_x=28.8, cy=23.2,
                      head_h=6.6, head_len=4.4, shaft_h=2.7)
    _poly(ad, pts, RED)  # 纯朱红、无描边（与 update.png 的箭头一致）

    _composite_with_halo(canvas, doc_mask, arrow)
    return canvas


# ---------------------------------------------------------------------------
# 缩小到 32x32（预乘 alpha，避免透明背景边缘出现黑边）
# ---------------------------------------------------------------------------
def _resize_premultiplied(img: Image.Image, size) -> Image.Image:
    arr = np.asarray(img, dtype=np.float64)
    alpha = arr[..., 3:4] / 255.0
    rgb = arr[..., :3]

    premul = np.empty_like(arr)
    premul[..., :3] = np.clip(np.round(rgb * alpha), 0, 255)
    premul[..., 3] = np.round(arr[..., 3])

    chans = [
        Image.fromarray(premul[..., i].astype(np.uint8), "L").resize(
            size, Image.LANCZOS
        )
        for i in range(4)
    ]
    out = np.stack([np.asarray(ch, dtype=np.float64) for ch in chans], axis=-1)

    a = out[..., 3]
    # LANCZOS 会在硬边外产生极低 alpha 的振铃（alpha 1~5），肉眼看不见但会撑大
    # 图标的有效范围；这里直接清掉，保证四周是干净的透明边距。
    a = np.where(a < 6.0, 0.0, a)
    scale = np.where(a > 0.0, a / 255.0, 1.0)
    rgb_out = np.clip(np.round(out[..., :3] / scale[..., None]), 0, 255)
    a_out = np.clip(np.round(a), 0, 255)
    return Image.fromarray(
        np.dstack([rgb_out, a_out]).astype(np.uint8), "RGBA"
    )


def build() -> dict:
    """绘制并缩小，返回 {文件名: 32x32 RGBA 图像}。"""
    return {
        "citestyle.png": _resize_premultiplied(draw_citestyle(), (SIZE, SIZE)),
        "journalabbr.png": _resize_premultiplied(draw_journalabbr(), (SIZE, SIZE)),
    }


def _write_previews(icons: dict, out_dir: str) -> list:
    """自查用：输出 4x 放大图与 16x16 缩小图（白底，便于人眼检查）。"""
    os.makedirs(out_dir, exist_ok=True)
    written = []
    for name, img in icons.items():
        stem = os.path.splitext(name)[0]
        for suffix, size in (("@4x", SIZE * 4), ("@16x", 16)):
            scaled = _resize_premultiplied(img, (size, size))
            sheet = Image.new("RGBA", (size, size), (255, 255, 255, 255))
            sheet.alpha_composite(scaled)
            path = os.path.join(out_dir, f"{stem}{suffix}.png")
            sheet.save(path)
            written.append(path)
    return written


def main() -> int:
    parser = argparse.ArgumentParser(description="生成 Word Ribbon 原创图标")
    parser.add_argument("--preview", metavar="DIR", default=None,
                        help="额外输出 4x / 16x 自查预览图到该目录")
    args = parser.parse_args()

    icons = build()
    for name, img in icons.items():
        path = os.path.join(HERE, name)
        img.save(path, format="PNG", optimize=True)
        print(f"wrote {path} ({img.size[0]}x{img.size[1]} RGBA, "
              f"{os.path.getsize(path)} bytes)")

    if args.preview:
        for path in _write_previews(icons, args.preview):
            print(f"preview {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
