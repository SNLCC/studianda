#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Generate six original Studianda Word Ribbon icons from geometric primitives.

These images are drawn from scratch in the project palette. No Office, Zotero,
or third-party icon artwork is read. No font is loaded or text rendered: the
author-note mark is a six-spoke geometric asterisk, not a glyph from a font.
Run from any directory: python make_ribbon_icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

S = 512  # supersampled canvas, downscaled to 32x32
INK = (44, 42, 36, 255)
VERMILION = (177, 58, 42, 255)
PAPER = (244, 238, 223, 255)
OUT = Path(__file__).resolve().parent


def canvas():
    return Image.new("RGBA", (S, S), (0, 0, 0, 0))


def rounded(draw, box, radius, fill=None, outline=None, width=0):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def save(img, name):
    img.resize((32, 32), Image.LANCZOS).save(OUT / name, "PNG")


def icon_insert():
    img = canvas()
    d = ImageDraw.Draw(img)
    rounded(d, (92, 60, 360, 430), 28, fill=PAPER, outline=INK, width=18)
    d.polygon([(300, 60), (360, 120), (300, 120)], fill=PAPER, outline=INK)
    d.line([(300, 60), (300, 120), (360, 120)], fill=INK, width=14)
    for y in (180, 240, 300):
        d.line([(140, y), (300, y)], fill=INK, width=14)
    d.ellipse((320, 300, 470, 450), fill=VERMILION, outline=PAPER, width=12)
    d.line([(395, 335), (395, 415)], fill=PAPER, width=22)
    d.line([(355, 375), (435, 375)], fill=PAPER, width=22)
    save(img, "insert.png")


def icon_update():
    img = canvas()
    d = ImageDraw.Draw(img)
    box = (80, 80, 432, 432)
    d.arc(box, start=200, end=340, fill=INK, width=30)
    d.arc(box, start=20, end=160, fill=INK, width=30)
    d.polygon([(420, 150), (300, 190), (360, 260)], fill=VERMILION)
    d.polygon([(92, 362), (212, 322), (152, 252)], fill=VERMILION)
    d.ellipse((238, 238, 274, 274), fill=INK)
    save(img, "update.png")


def icon_unlink():
    img = canvas()
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((70, 180, 250, 330), radius=70, outline=INK, width=26)
    d.rounded_rectangle((262, 180, 442, 330), radius=70, outline=INK, width=26)
    d.line([(150, 410), (362, 100)], fill=VERMILION, width=28)
    d.line([(232, 160), (232, 210)], fill=VERMILION, width=18)
    d.line([(280, 300), (280, 350)], fill=VERMILION, width=18)
    save(img, "unlink.png")


def icon_test():
    img = canvas()
    d = ImageDraw.Draw(img)
    rounded(d, (150, 70, 362, 250), 36, fill=PAPER, outline=INK, width=20)
    d.line([(210, 60), (210, 130)], fill=INK, width=24)
    d.line([(302, 60), (302, 130)], fill=INK, width=24)
    d.arc((200, 230, 312, 400), start=20, end=160, fill=INK, width=24)
    d.ellipse((300, 300, 460, 460), fill=VERMILION, outline=PAPER, width=12)
    d.line([(330, 382), (372, 422), (432, 338)], fill=PAPER, width=22, joint="curve")
    save(img, "test.png")


def icon_bibliography():
    img = canvas()
    d = ImageDraw.Draw(img)
    for i, y in enumerate((150, 230, 310)):
        fill = PAPER if i % 2 == 0 else (232, 224, 205, 255)
        rounded(d, (100, y, 400, y + 58), 12, fill=fill, outline=INK, width=16)
        d.line([(140, y + 20), (140, y + 38)], fill=VERMILION if i == 0 else INK, width=14)
    d.ellipse((330, 300, 470, 440), fill=VERMILION, outline=PAPER, width=12)
    d.line([(360, 370), (440, 370)], fill=PAPER, width=18)
    d.line([(400, 330), (400, 410)], fill=PAPER, width=18)
    save(img, "bibliography.png")


def icon_authornote():
    img = canvas()
    d = ImageDraw.Draw(img)
    rounded(d, (92, 60, 360, 430), 28, fill=PAPER, outline=INK, width=18)
    d.polygon([(300, 60), (360, 120), (300, 120)], fill=PAPER, outline=INK)
    d.line([(300, 60), (300, 120), (360, 120)], fill=INK, width=14)
    for y in (190, 250, 310):
        d.line([(140, y), (300, y)], fill=INK, width=14)
    # Author-note badge: an original six-spoke geometric asterisk drawn as three
    # rounded line segments. Deliberately no ImageFont / text rendering.
    cx, cy, r = 360, 160, 100
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=VERMILION, outline=PAPER, width=12)
    for dx, dy in ((0, 46), (40, 23), (40, -23)):
        d.line([(cx - dx, cy - dy), (cx + dx, cy + dy)], fill=PAPER, width=18)
    d.ellipse((cx - 10, cy - 10, cx + 10, cy + 10), fill=PAPER)
    save(img, "authornote.png")


icon_insert()
icon_update()
icon_unlink()
icon_test()
icon_bibliography()
icon_authornote()
print("six original ribbon icons written to", OUT)
