#!/usr/bin/env python3
"""
Erika (Herms Niel, 1938) - piano tutorial video.

Draws a keyboard that looks like a Yamaha PSR-E363 with colored letter
stickers (C red, D orange, E yellow, F green, G blue, A teal, B purple,
middle C circled, "C3" mark above it), drops the notes onto the keys,
and shows which key to press and how many times in a row (x3 = press it
3 times). Ends with a cheat sheet that has the total number of presses
for every key. Piano audio is synthesized to match.

Melody: the score in the Wikipedia article on the song (G major, 2/4).
Form: A A B A (A = "Auf der Heide ...", B = "Denn ihr Herz ...").

Usage
    python erika_piano.py                  # encode on the CPU (libx264)
    python erika_piano.py --gpu            # encode on the GPU (NVIDIA NVENC,
                                           # AMD AMF or Intel QSV, if present)
    python erika_piano.py --bpm 80         # slower practice version
    python erika_piano.py --out my.mp4

Needs Python 3.9+, numpy, pillow and ffmpeg on PATH
    pip install numpy pillow
"""
import argparse
import math
import os
import shutil
import subprocess
import sys
import wave
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS, SR = 1920, 1080, 30, 44100

# --------------------------------------------------------------------- music
STEP = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


def to_midi(name):
    letter, rest = name[0], name[1:]
    acc = 0
    if rest.startswith('#'):
        acc, rest = 1, rest[1:]
    return 12 * (int(rest) + 1) + STEP[letter] + acc


DR = 'drum'  # the three "boom boom boom" drum beats in every rest
MEL_A = [('B3', 1.5), ('C4', .5), ('D4', 1), ('D4', 1), ('D4', 1), ('G4', 1), ('G4', 1), ('B4', 1),
         ('B4', 1.5), ('A4', .5), ('G4', 1), DR, DR, DR,
         ('F#4', 1), ('G4', 1), ('A4', 1), DR, DR, DR,
         ('B4', 1.5), ('A4', .5), ('G4', 1), DR, DR, DR]
MEL_B = [('D4', 1.5), ('G4', .5), ('F#4', 1), ('F#4', 1), ('F#4', 1), ('F#4', 1), ('E4', 1),
         ('F#4', 1), ('G4', 1), DR, DR, DR,
         ('F#4', 1.5), ('G4', .5), ('A4', 1), ('A4', 1), ('A4', 1), ('A4', 1), ('D5', 1.5),
         ('C5', .5), ('B4', 1), DR, DR, DR]
# "-" joins a syllable to the next one, "/" starts the second lyric line.
LYR_A1 = "Auf der Hei- de blüht ein klei- nes Blü- me- lein, /und das heißt E- ri- ka."
LYR_A2 = "Heiß von hun- dert- tau- send klei- nen Bie- ne- lein /wird um- schwärmt E- ri- ka."
LYR_B = "Denn ihr Herz ist vol- ler Sü- ßig- keit, /zar- ter Duft ent- strömt dem Blü- ten- kleid."
SONG = [('A', MEL_A, LYR_A1), ('A', MEL_A, LYR_A2), ('B', MEL_B, LYR_B), ('A', MEL_A, LYR_A1)]

# ------------------------------------------------------------ look & layout
BG = (17, 18, 22)
CARD = (30, 32, 39)
CARD_EDGE = (48, 51, 60)
TEXT = (238, 240, 244)
MUTED = (145, 150, 162)
DIM = (88, 92, 104)
HILITE = (255, 206, 72)
IVORY = (247, 245, 238)
BODY = (16, 16, 18)
FELT = (118, 22, 28)
PART_COLOR = {'A': (255, 190, 70), 'B': (110, 185, 255)}
# sticker colors, as on the keys in the photos
LETTER_COLOR = {'C': (222, 36, 36), 'D': (240, 122, 28), 'E': (226, 190, 0), 'F': (40, 158, 64),
                'G': (34, 80, 200), 'A': (22, 168, 168), 'B': (96, 60, 160)}
SOLFEGE = {'C': 'Do', 'D': 'Re', 'E': 'Mi', 'F': 'Fa', 'G': 'Sol', 'A': 'La', 'B': 'Si'}
TAG = {59: 'low', 60: 'middle', 72: 'high', 74: 'high'}
HINT = {59: 'low B: just left of middle C',
        60: 'middle C: the circled C (C3 mark)',
        66: 'the black key between F and G',
        72: 'high C: the next C to the right',
        74: 'high D: right of high C'}

KX0, KW = 60, 120                     # first white key x, white key width
WHITE = [m for m in range(55, 80) if m % 12 in (0, 2, 4, 5, 7, 9, 11)]   # G3 .. G5
BLACK = [m for m in range(56, 80) if m % 12 in (1, 3, 6, 8, 10)]
HEADER_H = 82
CARD_Y0, CARD_Y1 = 94, 296
STRIP_Y, STRIP_H = 306, 58
LANE_TOP, LANE_BOT = 376, 652
KB_Y, KEY_TOP, BLACK_BOT, KEY_BOT = 652, 664, 914, 1060
BW = 72
LOOKAHEAD = 2.0
SPEED = (LANE_BOT - LANE_TOP) / LOOKAHEAD

white_x = {m: KX0 + i * KW for i, m in enumerate(WHITE)}
black_cx = {m: white_x[m + 1] for m in BLACK}


def letter_of(m):
    return NAMES[m % 12][0]


def is_black(m):
    return m % 12 in (1, 3, 6, 8, 10)


def label_of(m):           # sticker style: sharps are written "#F"
    n = NAMES[m % 12]
    return '#' + n[0] if len(n) == 2 else n


def color_of(m):
    return LETTER_COLOR[letter_of(m)]


def key_cx(m):
    return black_cx[m] if is_black(m) else white_x[m] + KW // 2


def mix(a, b, k):          # k of a, (1-k) of b
    return tuple(int(round(a[i] * k + b[i] * (1 - k))) for i in range(3))


def ease(p):
    p = max(0.0, min(1.0, p))
    return p * p * (3 - 2 * p)


# --------------------------------------------------------------------- fonts
FONT_CANDIDATES = {
    'bold': ['/usr/share/fonts/opentype/inter/Inter-Bold.otf', 'C:/Windows/Fonts/segoeuib.ttf',
             '/System/Library/Fonts/Supplemental/Arial Bold.ttf', 'DejaVuSans-Bold.ttf', 'arialbd.ttf'],
    'black': ['/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf', 'C:/Windows/Fonts/seguibl.ttf',
              'C:/Windows/Fonts/ariblk.ttf', '/System/Library/Fonts/Supplemental/Arial Black.ttf',
              'DejaVuSans-Bold.ttf', 'arialbd.ttf'],
    'medium': ['/usr/share/fonts/opentype/inter/Inter-Medium.otf', 'C:/Windows/Fonts/segoeui.ttf',
               '/System/Library/Fonts/Supplemental/Arial.ttf', 'DejaVuSans.ttf', 'arial.ttf'],
    'serif': ['/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf', 'C:/Windows/Fonts/georgiab.ttf',
              'C:/Windows/Fonts/timesbd.ttf', '/System/Library/Fonts/Supplemental/Georgia Bold.ttf',
              'DejaVuSerif-Bold.ttf'],
    'sym': ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'C:/Windows/Fonts/seguisym.ttf',
            '/System/Library/Fonts/Supplemental/Arial Unicode.ttf', 'DejaVuSans-Bold.ttf',
            'C:/Windows/Fonts/segoeuib.ttf'],
}


class Fonts:
    def __init__(self):
        self.paths = {}
        for role, cands in FONT_CANDIDATES.items():
            for c in cands:
                try:
                    ImageFont.truetype(c, 12)
                    self.paths[role] = c
                    break
                except OSError:
                    continue
        self.cache = {}

    def __call__(self, role, size):
        key = (role, size)
        if key not in self.cache:
            path = self.paths.get(role) or self.paths.get('bold')
            self.cache[key] = (ImageFont.truetype(path, size) if path
                               else ImageFont.load_default(size))
        return self.cache[key]


# --------------------------------------------------------------------- song
def build_song(bpm, t_start):
    spb = 60.0 / bpm
    events, lyric_lines, beat = [], [], 0.0
    for pi, (pname, mel, lyr) in enumerate(SONG):
        syls = lyr.split()
        assert len(syls) == sum(1 for x in mel if x != DR), pname
        lines, si, line = [[]], 0, 0
        for item in mel:
            if item == DR:
                events.append(dict(kind='drum', midi=None, beat=beat, length=1.0, part=pi,
                                   pname=pname, line=line, pos=len(lines[line])))
                beat += 1.0
                continue
            name, ln = item
            s = syls[si]
            si += 1
            if s.startswith('/'):
                s = s[1:]
                line += 1
                lines.append([])
            lines[line].append(s)
            events.append(dict(kind='note', midi=to_midi(name), beat=beat, length=float(ln),
                               part=pi, pname=pname, line=line, pos=len(lines[line]) - 1))
            beat += ln
        lyric_lines.append(lines)
    for e in events:
        e['t0'] = t_start + e['beat'] * spb
        e['t1'] = e['t0'] + e['length'] * spb
        e['gap'] = min(0.09, 0.3 * e['length'] * spb)
    groups = []
    for e in events:
        g = groups[-1] if groups else None
        if g and g['kind'] == e['kind'] and g['midi'] == e['midi'] and g['part'] == e['part']:
            g['events'].append(e)
        else:
            groups.append(dict(kind=e['kind'], midi=e['midi'], part=e['part'], pname=e['pname'],
                               events=[e]))
        e['group'] = len(groups) - 1
        e['gi'] = len(groups[-1]['events']) - 1
    for g in groups:
        g['n'] = len(g['events'])
        g['t0'] = g['events'][0]['t0']
        g['t1'] = g['events'][-1]['t1']
    return events, groups, lyric_lines, beat * spb


# ---------------------------------------------------------------- renderer
class Renderer:
    def __init__(self, bpm):
        self.bpm = bpm
        self.spb = 60.0 / bpm
        self.F = Fonts()
        self.intro_len = 6.5
        self.song_t0 = self.intro_len + 4 * self.spb          # 4-beat count-in
        self.events, self.groups, self.lyrics, song_len = build_song(bpm, self.song_t0)
        self.notes = [e for e in self.events if e['kind'] == 'note']
        self.song_end = self.song_t0 + song_len
        self.end = self.song_end + 0.7
        self.total = self.end + 13.0
        self.used = sorted({e['midi'] for e in self.notes})
        self.totals = {m: sum(1 for e in self.notes if e['midi'] == m) for m in self.used}
        self._static = {}
        self._prerender()

    # ---------------------------------------------------------- primitives
    def text_fit(self, d, xy, s, role, size, max_w, fill, anchor='la', min_size=14):
        while size > min_size and d.textlength(s, font=self.F(role, size)) > max_w:
            size -= 1
        d.text(xy, s, font=self.F(role, size), fill=fill, anchor=anchor)
        return size

    def sticker(self, d, m, x, oy):
        """The colored letter sticker on a white key (left edge x, image y offset oy)."""
        L = letter_of(m)
        col = color_of(m)
        y0, y1 = 924 - oy, 1046 - oy
        d.rounded_rectangle([x + 12, y0, x + KW - 12, y1], radius=6, fill=(252, 252, 250),
                            outline=(206, 206, 200), width=2)
        sym = self.F('sym', 15)
        if L in 'DEGAB':
            d.text((x + 19, y0 + 8), '\u266d' + L, font=sym, fill=col, anchor='lt')
        if L in 'CDFGA':
            d.text((x + KW - 19, y0 + 8), '#' + L, font=sym, fill=col, anchor='rt')
        cy = y0 + 56
        kw = dict(stroke_width=1, stroke_fill=(150, 120, 0)) if L == 'E' else {}
        d.text((x + KW // 2, cy), L, font=self.F('serif', 52), fill=col, anchor='mm', **kw)
        if m == 60:   # middle C is circled on the sticker
            d.ellipse([x + KW // 2 - 31, cy - 31, x + KW // 2 + 31, cy + 31], outline=col, width=3)
        d.text((x + KW - 18, y1 - 10), SOLFEGE[L], font=self.F('bold', 16), fill=col, anchor='rs')

    def keyboard(self, mode=None, pressed=None):
        img = Image.new('RGB', (W, H - KB_Y), BODY)
        d = ImageDraw.Draw(img)
        oy = KB_Y
        d.rectangle([KX0 - 12, 0, KX0 + len(WHITE) * KW + 12, KEY_TOP - oy], fill=FELT)
        for m in WHITE:
            x = white_x[m]
            fill = IVORY
            if mode == 'used' and m in self.used:
                fill = mix(color_of(m), IVORY, 0.22)
            if pressed == m:
                fill = mix(color_of(m), (255, 255, 255), 0.62)
            d.rounded_rectangle([x + 2, KEY_TOP - oy - 8, x + KW - 2, KEY_BOT - oy], radius=8,
                                fill=fill, outline=(70, 70, 70), width=1)
            d.rectangle([x + 3, KEY_BOT - oy - 9, x + KW - 3, KEY_BOT - oy - 2],
                        fill=mix(fill, (0, 0, 0), 0.86))
            if pressed == m:
                d.rectangle([x + 3, KEY_TOP - oy, x + KW - 3, KEY_TOP - oy + 6],
                            fill=color_of(m))
            self.sticker(d, m, x, oy)
        d.rectangle([KX0 - 12, 0, KX0 + len(WHITE) * KW + 12, KEY_TOP - oy], fill=FELT)
        for m in BLACK:
            cx = black_cx[m]
            top, bot = KEY_TOP - oy, BLACK_BOT - oy
            if pressed == m:
                body, face = mix(color_of(m), (0, 0, 0), 0.55), mix(color_of(m), (0, 0, 0), 0.8)
            else:
                body, face = (10, 10, 12), (36, 36, 40)
            d.rectangle([cx - BW // 2, top, cx + BW // 2, bot], fill=body)
            d.rounded_rectangle([cx - BW // 2 + 6, top, cx + BW // 2 - 6, bot - 16], radius=4,
                                fill=face)
            if (mode == 'used' and m in self.used) or pressed == m:
                if pressed != m:
                    d.rectangle([cx - BW // 2, top, cx + BW // 2, bot], outline=color_of(m), width=4)
                d.text((cx, bot - 34), label_of(m), font=self.F('bold', 24),
                       fill=(255, 255, 255) if pressed == m else color_of(m), anchor='mm')
        return img

    def tile(self, m, size):
        """Big sticker-style tile for the NOW / NEXT cards."""
        img = Image.new('RGB', (size, size), CARD)
        d = ImageDraw.Draw(img)
        col = color_of(m)
        if is_black(m):
            d.rounded_rectangle([0, 0, size - 1, size - 1], radius=14, fill=(12, 12, 14),
                                outline=col, width=5)
            d.text((size // 2, int(size * 0.44)), label_of(m), font=self.F('black', int(size * 0.42)),
                   fill=col, anchor='mm')
            d.text((size // 2, int(size * 0.84)), 'black key', font=self.F('bold', int(size * 0.12)),
                   fill=MUTED, anchor='mm')
            return img
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=14, fill=(252, 252, 250),
                            outline=col, width=5)
        L = letter_of(m)
        cy = int(size * 0.45)
        kw = dict(stroke_width=2, stroke_fill=(150, 120, 0)) if L == 'E' else {}
        d.text((size // 2, cy), L, font=self.F('serif', int(size * 0.58)), fill=col, anchor='mm', **kw)
        if m == 60:
            r = int(size * 0.31)
            d.ellipse([size // 2 - r, cy - r, size // 2 + r, cy + r], outline=col, width=4)
        tag = TAG.get(m, SOLFEGE[L])
        d.text((size // 2, int(size * 0.86)), tag, font=self.F('bold', int(size * 0.13)),
               fill=mix(col, (90, 90, 90), 0.75), anchor='mm')
        return img

    def wait_tile(self, size, lit=0):
        img = Image.new('RGB', (size, size), CARD)
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=14, fill=(46, 48, 56),
                            outline=(80, 84, 96), width=3)
        cx, cy, r = size // 2, int(size * 0.46), int(size * 0.3)
        d.ellipse([cx - r, cy - r * 0.55 - r * 0.35, cx + r, cy + r * 0.55 - r * 0.35],
                  outline=(170, 174, 186), width=4)
        d.line([cx - r, cy - r * 0.35, cx - r, cy + r * 0.55], fill=(170, 174, 186), width=4)
        d.line([cx + r, cy - r * 0.35, cx + r, cy + r * 0.55], fill=(170, 174, 186), width=4)
        d.arc([cx - r, cy + r * 0.55 - r * 0.9, cx + r, cy + r * 0.55 + r * 0.2], 0, 180,
              fill=(170, 174, 186), width=4)
        d.text((cx, int(size * 0.88)), 'drum', font=self.F('bold', int(size * 0.13)),
               fill=MUTED, anchor='mm')
        return img

    def chip(self, g, h=52):
        """One step of the step strip: key letter and how many presses."""
        f = self.F('black', 28)
        fx = self.F('bold', 24)
        if g['kind'] == 'drum':
            w = 66
            img = Image.new('RGB', (w, h), BG)
            d = ImageDraw.Draw(img)
            d.rounded_rectangle([0, 0, w - 1, h - 1], radius=10, fill=(42, 44, 52))
            d.text((w // 2, h // 2 - 7), '• • •', font=self.F('bold', 16), fill=MUTED, anchor='mm')
            d.text((w // 2, h // 2 + 12), 'wait', font=self.F('bold', 14), fill=MUTED, anchor='mm')
            return img
        m, n = g['midi'], g['n']
        lab = label_of(m)
        d0 = ImageDraw.Draw(Image.new('RGB', (1, 1)))
        tw = d0.textlength(lab, font=f)
        xw = d0.textlength('×%d' % n, font=fx) if n > 1 else 0
        ft = self.F('bold', 15)
        tag = TAG.get(m)
        gw = d0.textlength(tag, font=ft) + 6 if tag else 0
        w = int(max(58, 26 + tw + gw + (8 + xw if n > 1 else 0)))
        img = Image.new('RGB', (w, h), BG)
        d = ImageDraw.Draw(img)
        col = color_of(m)
        if is_black(m):
            d.rounded_rectangle([0, 0, w - 1, h - 1], radius=10, fill=(10, 10, 12), outline=col, width=3)
            fg = col
        else:
            d.rounded_rectangle([0, 0, w - 1, h - 1], radius=10, fill=col)
            fg = (40, 32, 0) if letter_of(m) == 'E' else (255, 255, 255)
        x = 13
        d.text((x, h // 2 + 1), lab, font=f, fill=fg, anchor='lm')
        x += tw
        if tag:
            d.text((x + 4, h // 2 + 10), tag, font=ft, fill=fg, anchor='ls')
            x += gw
        if n > 1:
            d.text((x + 8, h // 2 + 2), '×%d' % n, font=fx, fill=fg, anchor='lm')
        return img

    def part_chip(self, pname, h=52):
        w = 44
        img = Image.new('RGB', (w, h), BG)
        d = ImageDraw.Draw(img)
        col = PART_COLOR[pname]
        d.rounded_rectangle([0, 0, w - 1, h - 1], radius=10, outline=col, width=3)
        d.text((w // 2, h // 2), pname, font=self.F('black', 26), fill=col, anchor='mm')
        return img

    # -------------------------------------------------------- prerender
    def _prerender(self):
        F = self.F
        # keyboards
        self.kb = {None: self.keyboard()}
        for m in self.used:
            self.kb[m] = self.keyboard(pressed=m)
        self.kb_used = self.keyboard(mode='used')
        # tiles
        self.tile_big = {m: self.tile(m, 140) for m in self.used}
        self.tile_small = {m: self.tile(m, 104) for m in self.used}
        self.wait_big = self.wait_tile(140)
        self.wait_small = self.wait_tile(104)

        # step strip: all groups, with part markers
        pad = 1100
        pieces, x = [], pad
        self.chip_l, self.chip_r = [], []
        last_part = None
        for g in self.groups:
            if g['part'] != last_part:
                last_part = g['part']
                pc = self.part_chip(g['pname'])
                pieces.append((x, pc))
                x += pc.width + 14
            c = self.chip(g)
            pieces.append((x, c))
            self.chip_l.append(x)
            self.chip_r.append(x + c.width)
            x += c.width + 8
        self.strip = Image.new('RGB', (x + pad, STRIP_H), BG)
        for px, c in pieces:
            self.strip.paste(c, (px, (STRIP_H - c.height) // 2))
        arr = np.asarray(self.strip).astype(np.float32)
        bg = np.array(BG, np.float32)
        self.strip_dim = Image.fromarray((bg + (arr - bg) * 0.33).astype(np.uint8))
        self.chip_c = [(l + r) / 2 for l, r in zip(self.chip_l, self.chip_r)]

        # shared background
        base = Image.new('RGB', (W, H), BG)
        d = ImageDraw.Draw(base)
        d.text((40, 22), 'ERIKA', font=F('black', 40), fill=TEXT)
        tx = 40 + d.textlength('ERIKA', font=F('black', 40)) + 18
        d.text((tx, 36), 'piano tutorial  ·  which key, and how many times', font=F('medium', 24),
               fill=MUTED)
        d.text((W - 40, 36), 'tempo %d  ·  march (2/4)  ·  G major' % self.bpm, font=F('medium', 22),
               fill=MUTED, anchor='ra')
        d.rectangle([0, HEADER_H - 6, W, HEADER_H - 1], fill=(38, 40, 48))
        self.base_common = base

        play = base.copy()
        d = ImageDraw.Draw(play)
        for x0, x1 in ((40, 600), (620, 1300), (1320, 1880)):
            d.rounded_rectangle([x0, CARD_Y0, x1, CARD_Y1], radius=16, fill=CARD, outline=CARD_EDGE)
        self._draw_lane_bg(d)
        self.base_play = play

        self.layer_intro = self._make_intro()
        self.layer_outro = self._make_outro()

    def _draw_lane_bg(self, d):
        d.rectangle([KX0 - 12, LANE_TOP, KX0 + len(WHITE) * KW + 12, LANE_BOT], fill=(23, 25, 31))
        for m in BLACK:
            cx = black_cx[m]
            d.rectangle([cx - BW // 2, LANE_TOP, cx + BW // 2, LANE_BOT], fill=(19, 20, 25))
        for m in WHITE:
            x = white_x[m]
            d.line([x, LANE_TOP, x, LANE_BOT], fill=(33, 35, 43), width=1)
        cx = key_cx(60)
        d.text((cx, LANE_BOT - 6), '\u25bcC3', font=self.F('bold', 18), fill=(120, 124, 136),
               anchor='mb')

    def _make_intro(self):
        F = self.F
        img = self.base_common.copy()
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([40, CARD_Y0, 1880, CARD_Y1 + 70], radius=16, fill=CARD, outline=CARD_EDGE)
        d.text((80, 118), 'ERIKA', font=F('black', 92), fill=TEXT)
        d.text((84, 228), 'Herms Niel, 1938  ·  German march', font=F('medium', 28), fill=MUTED)
        d.text((84, 270), 'played in the order  A → A → B → A', font=F('medium', 28), fill=MUTED)
        lines = [
            ('1', 'Find the 10 glowing keys on the keyboard below.'),
            ('2', 'Middle C = the circled C sticker, under the C3 mark.'),
            ('3', 'Only one black key: #F, between F and G.'),
            ('4', 'The big number tells you how often:  ×3 = press it 3 times.'),
            ('5', '"wait" = drum beats (boom boom boom): don\'t press.'),
        ]
        y = 116
        for num, s in lines:
            d.ellipse([600, y + 2, 636, y + 38], fill=HILITE)
            d.text((618, y + 20), num, font=F('black', 22), fill=(30, 30, 30), anchor='mm')
            d.text((654, y + 20), s, font=F('bold', 28), fill=TEXT, anchor='lm')
            y += 48
        self._draw_lane_bg(d)
        d.rectangle([KX0 - 12, LANE_TOP, KX0 + len(WHITE) * KW + 12, LANE_TOP + 12], fill=BG)
        # name tags above every used key
        for m in self.used:
            cx = key_cx(m)
            lab = label_of(m) + ((' ' + TAG[m]) if m in TAG else '')
            f = F('bold', 20)
            tw = d.textlength(lab, font=f)
            y = 560 if is_black(m) else 604
            col = color_of(m)
            d.line([cx, y + 18, cx, LANE_BOT - (28 if m == 60 else 0)], fill=col, width=3)
            d.rounded_rectangle([cx - tw / 2 - 10, y - 16, cx + tw / 2 + 10, y + 18], radius=9, fill=col)
            d.text((cx, y + 1), lab, font=f, anchor='mm',
                   fill=(40, 32, 0) if letter_of(m) == 'E' else (255, 255, 255))
        img.paste(self.kb_used, (0, KB_Y))
        return img

    def _make_outro(self):
        F = self.F
        img = self.base_common.copy()
        d = ImageDraw.Draw(img)
        d.rectangle([0, HEADER_H - 6, W, HEADER_H - 1], fill=HILITE)
        self._draw_lane_bg(d)
        d.rectangle([KX0 - 12, LANE_TOP, KX0 + len(WHITE) * KW + 12, 524], fill=BG)
        d.rounded_rectangle([40, CARD_Y0, 1880, 512], radius=16, fill=CARD, outline=CARD_EDGE)
        d.text((72, 112), 'CHEAT SHEET', font=F('black', 40), fill=TEXT)
        d.text((72 + d.textlength('CHEAT SHEET', font=F('black', 40)) + 20, 128),
               'play the parts in this order:', font=F('medium', 26), fill=MUTED)
        x = 760
        for i, p in enumerate('AABA'):
            col = PART_COLOR[p]
            d.rounded_rectangle([x, 112, x + 46, 158], radius=10, fill=col)
            d.text((x + 23, 135), p, font=F('black', 28), fill=(25, 25, 25), anchor='mm')
            if i < 3:
                d.text((x + 64, 135), '→', font=F('bold', 30), fill=MUTED, anchor='mm')
            x += 84
        rows = [('A', 0, 'Auf der Heide blüht ein kleines Blümelein … und das heißt: Erika.'),
                ('B', 2, 'Denn ihr Herz ist voller Süßigkeit, zarter Duft entströmt dem Blütenkleid.')]
        y = 190
        for pname, part_i, lyric in rows:
            col = PART_COLOR[pname]
            d.rounded_rectangle([72, y, 132, y + 60], radius=12, fill=col)
            d.text((102, y + 30), pname, font=F('black', 34), fill=(25, 25, 25), anchor='mm')
            x = 156
            for g in self.groups:
                if g['part'] != part_i:
                    continue
                c = self.chip(g, h=60)
                img.paste(c, (x, y))
                x += c.width + 10
            d.text((156, y + 76), lyric, font=F('medium', 22), fill=MUTED)
            y += 140
        total = sum(self.totals.values())
        d.text((72, 470), 'Presses per key for the whole song (%d presses in total):' % total,
               font=F('bold', 28), fill=TEXT, anchor='lm')
        for m in self.used:
            cx = key_cx(m)
            col = color_of(m)
            s = '×%d' % self.totals[m]
            f = F('black', 30)
            tw = d.textlength(s, font=f)
            y = 566 if is_black(m) else 612
            d.line([cx, y + 20, cx, LANE_BOT - (28 if m == 60 else 0)], fill=col, width=3)
            if is_black(m):
                d.rounded_rectangle([cx - tw / 2 - 12, y - 20, cx + tw / 2 + 12, y + 20], radius=10,
                                    fill=(10, 10, 12), outline=col, width=3)
                fg = col
            else:
                d.rounded_rectangle([cx - tw / 2 - 12, y - 20, cx + tw / 2 + 12, y + 20], radius=10,
                                    fill=col)
                fg = (40, 32, 0) if letter_of(m) == 'E' else (255, 255, 255)
            d.text((cx, y + 1), s, font=f, fill=fg, anchor='mm')
        img.paste(self.kb_used, (0, KB_Y))
        return img

    # ---------------------------------------------------------- per frame
    def event_at(self, t):
        if t < self.song_t0:
            return None
        lo, hi = 0, len(self.events) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if self.events[mid]['t0'] <= t:
                lo = mid
            else:
                hi = mid - 1
        return self.events[lo]

    def draw_lane(self, d, t):
        fl = self.F('black', 26)
        fs = self.F('bold', 18)
        for e in self.notes:
            if e['t0'] > t + LOOKAHEAD:
                break
            if e['t1'] - e['gap'] <= t:
                continue
            m = e['midi']
            bot = LANE_BOT - (e['t0'] - t) * SPEED
            top = LANE_BOT - (e['t1'] - e['gap'] - t) * SPEED
            bot, top = min(bot, LANE_BOT), max(top, LANE_TOP)
            if bot - top < 3:
                continue
            col = color_of(m)
            if is_black(m):
                x0, x1 = black_cx[m] - 28, black_cx[m] + 28
                d.rounded_rectangle([x0, top, x1, bot], radius=9, fill=(12, 12, 14), outline=col, width=4)
                fg = col
            else:
                x0, x1 = white_x[m] + 10, white_x[m] + KW - 10
                d.rounded_rectangle([x0, top, x1, bot], radius=10, fill=col,
                                    outline=mix(col, (255, 255, 255), 0.7), width=2)
                fg = (40, 32, 0) if letter_of(m) == 'E' else (255, 255, 255)
            n = self.groups[e['group']]['n']
            cx, hgt = (x0 + x1) / 2, bot - top
            if hgt >= 60 and n > 1:
                d.text((cx, (top + bot) / 2 - 11), label_of(m), font=fl, fill=fg, anchor='mm')
                d.text((cx, (top + bot) / 2 + 15), '%d/%d' % (e['gi'] + 1, n), font=fs, fill=fg,
                       anchor='mm')
            elif hgt >= 30:
                d.text((cx, (top + bot) / 2), label_of(m), font=fl, fill=fg, anchor='mm')
            if e['t0'] <= t:   # being played: glow where it meets the key
                d.rectangle([x0 - 4, LANE_BOT - 5, x1 + 4, LANE_BOT], fill=mix(col, (255, 255, 255), 0.5))

    def draw_strip(self, img, d, t, gidx):
        if gidx is None:
            off = self.chip_c[0]
        else:
            off = self.chip_c[gidx]
            if gidx > 0:
                p = ease((t - self.groups[gidx]['t0']) / 0.22)
                off = self.chip_c[gidx - 1] + (off - self.chip_c[gidx - 1]) * p
        off = int(round(off))
        half = 920
        crop = self.strip.crop((off - half, 0, off + half, STRIP_H))
        if gidx is not None:
            bx = self.chip_l[gidx] - 4 - (off - half)
            if bx > 0:
                crop.paste(self.strip_dim.crop((off - half, 0, off - half + bx, STRIP_H)), (0, 0))
        img.paste(crop, (960 - half, STRIP_Y))
        if gidx is not None:
            l = self.chip_l[gidx] - off + 960
            r = self.chip_r[gidx] - off + 960
            d.rounded_rectangle([l - 5, STRIP_Y + 3 - 4, r + 5, STRIP_Y + STRIP_H - 3 + 4], radius=13,
                                outline=(255, 255, 255), width=3)

    def draw_now(self, img, d, t, e):
        F = self.F
        x0 = 64
        if e is None:          # count-in
            beat = int((t - self.intro_len) / self.spb) + 1
            d.text((x0, 106), 'GET READY', font=F('bold', 22), fill=MUTED)
            tl = Image.new('RGB', (140, 140), CARD)
            td = ImageDraw.Draw(tl)
            td.rounded_rectangle([0, 0, 139, 139], radius=14, fill=HILITE)
            td.text((70, 72), str(max(1, min(4, beat))), font=F('black', 90), fill=(30, 30, 30),
                    anchor='mm')
            img.paste(tl, (x0, 138))
            d.text((236, 150), 'count in…', font=F('black', 50), fill=TEXT)
            d.text((236, 214), 'first key: low B', font=F('bold', 26), fill=MUTED)
            return
        g = self.groups[e['group']]
        k = e['gi'] + 1
        if g['kind'] == 'drum':
            d.text((x0, 106), 'WAIT  ·  drum beats, don\'t press', font=F('bold', 22), fill=MUTED)
            img.paste(self.wait_big, (x0, 138))
            d.text((236, 128), 'WAIT', font=F('black', 84), fill=TEXT)
            for i in range(g['n']):
                cx, cy = 252 + i * 40, 254
                on = i < k
                r = 15 if i == k - 1 and t < e['t0'] + 0.25 else 12
                if on:
                    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(190, 194, 206))
                else:
                    d.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], outline=DIM, width=3)
            d.text((252 + g['n'] * 40 + 4, 254), 'boom' if k else '', font=F('bold', 22), fill=MUTED,
                   anchor='lm')
            return
        m = g['midi']
        col = color_of(m)
        hint = HINT.get(m)
        d.text((x0, 106), 'PLAY NOW' + ('  ·  ' + hint if hint else ''), font=F('bold', 22), fill=MUTED)
        img.paste(self.tile_big[m], (x0, 138))
        d.text((236, 120), '×%d' % g['n'], font=F('black', 96), fill=TEXT)
        word = 'press once' if g['n'] == 1 else 'press %d times' % g['n']
        tx = 236 + d.textlength('×%d' % g['n'], font=F('black', 96)) + 22
        d.text((tx, 186), word, font=F('bold', 26), fill=MUTED, anchor='ls')
        dot_col = col
        for i in range(g['n']):
            cx, cy = 252 + i * 42, 256
            pressed_now = (i == k - 1) and t < e['t1'] - e['gap']
            if i < k:
                r = 16 if pressed_now else 13
                d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=dot_col)
                d.text((cx, cy + 1), str(i + 1), font=F('black', 16),
                       fill=(40, 32, 0) if letter_of(m) == 'E' else (255, 255, 255), anchor='mm')
            else:
                d.ellipse([cx - 13, cy - 13, cx + 13, cy + 13], outline=DIM, width=3)
                d.text((cx, cy + 1), str(i + 1), font=F('black', 15), fill=DIM, anchor='mm')

    def draw_middle(self, d, t, e):
        F = self.F
        part = 0 if e is None else e['part']
        line = 0 if e is None else e['line']
        pos = -1 if e is None else e['pos']
        is_drum = e is not None and e['kind'] == 'drum'
        pname = SONG[part][0]
        col = PART_COLOR[pname]
        d.text((644, 106), 'PART %s' % pname, font=F('black', 26), fill=col)
        d.text((644 + d.textlength('PART %s' % pname, font=F('black', 26)) + 12, 110),
               '·  %d of 4' % (part + 1), font=F('bold', 22), fill=MUTED)
        x = 1276 - 4 * 44
        for i, p in enumerate('AABA'):
            pc = PART_COLOR[p]
            box = [x + i * 44, 102, x + i * 44 + 36, 138]
            if i == part:
                d.rounded_rectangle(box, radius=8, fill=pc)
                d.text((box[0] + 18, 120), p, font=F('black', 20), fill=(25, 25, 25), anchor='mm')
            elif i < part:
                d.rounded_rectangle(box, radius=8, fill=mix(pc, CARD, 0.3))
                d.text((box[0] + 18, 120), p, font=F('black', 20), fill=CARD, anchor='mm')
            else:
                d.rounded_rectangle(box, radius=8, outline=mix(pc, CARD, 0.6), width=2)
                d.text((box[0] + 18, 120), p, font=F('black', 20), fill=mix(pc, CARD, 0.6), anchor='mm')
        # lyrics: current line with the sung syllable highlighted, next line below
        syls = self.lyrics[part][line]
        max_w = 1276 - 644
        size = 32
        while size > 18:
            f = F('bold', size)
            width = sum(d.textlength(s.rstrip('-'), font=f) for s in syls) + \
                sum(d.textlength(' ', font=f) for s in syls[:-1] if not s.endswith('-'))
            if width <= max_w:
                break
            size -= 1
        f = F('bold', size)
        x = 644
        for i, s in enumerate(syls):
            txt = s.rstrip('-')
            if i < pos:
                c = TEXT
            elif i == pos and not is_drum:
                c = HILITE
            else:
                c = MUTED
            if e is None:
                c = MUTED
            d.text((x, 196), txt, font=f, fill=c, anchor='ls')
            x += d.textlength(txt, font=f)
            if not s.endswith('-') and i < len(syls) - 1:
                x += d.textlength(' ', font=f)
        # next line
        if line + 1 < len(self.lyrics[part]):
            nxt = self.lyrics[part][line + 1]
        elif part + 1 < len(self.lyrics):
            nxt = self.lyrics[part + 1][0]
        else:
            nxt = None
        if nxt:
            s = ''.join(w[:-1] if w.endswith('-') else w + ' ' for w in nxt).strip()
            self.text_fit(d, (644, 244), s, 'medium', 24, max_w, DIM, anchor='ls')
        d.text((644, 280), 'sing along (German)', font=F('medium', 18), fill=(80, 84, 96), anchor='ls')

    def draw_next(self, img, d, t, e):
        F = self.F
        x0 = 1344
        gidx = -1 if e is None else e['group']
        nxt, waited = None, False
        for j in range(gidx + 1, len(self.groups)):
            if self.groups[j]['kind'] == 'note':
                nxt = self.groups[j]
                break
            waited = True
        if nxt is None:
            d.text((x0, 106), 'NEXT', font=F('bold', 22), fill=MUTED)
            d.text((x0, 160), 'the end!', font=F('black', 56), fill=TEXT)
            return
        d.text((x0, 106), 'NEXT' + ('  ·  after the drums' if waited else ''), font=F('bold', 22),
               fill=MUTED)
        img.paste(self.tile_small[nxt['midi']], (x0, 150))
        d.text((x0 + 128, 140), '×%d' % nxt['n'], font=F('black', 76), fill=TEXT)
        hint = HINT.get(nxt['midi'])
        word = 'press once' if nxt['n'] == 1 else 'press %d times' % nxt['n']
        d.text((x0 + 130, 236), word, font=F('bold', 24), fill=MUTED)
        if hint:
            self.text_fit(d, (x0 + 130, 266), hint, 'medium', 20, 1860 - x0 - 130, DIM)

    def key_bubble(self, d, e, t):
        g = self.groups[e['group']]
        if g['n'] < 2 or t >= e['t1'] - e['gap']:
            return
        m = e['midi']
        if is_black(m):
            cx, cy = black_cx[m], 820
        else:
            x = white_x[m]
            left = x + (BW // 2 if (m - 1) in black_cx else 0)
            right = x + KW - (BW // 2 if (m + 1) in black_cx else 0)
            cx, cy = (left + right) / 2, 790
        col = color_of(m)
        d.ellipse([cx - 23, cy - 23, cx + 23, cy + 23], fill=col, outline=(255, 255, 255), width=3)
        d.text((cx, cy + 1), str(e['gi'] + 1), font=self.F('black', 26),
               fill=(40, 32, 0) if letter_of(m) == 'E' else (255, 255, 255), anchor='mm')

    def render(self, t):
        if t < self.intro_len:
            return self.layer_intro
        if t >= self.end:
            return self.layer_outro
        img = self.base_play.copy()
        d = ImageDraw.Draw(img)
        prog = max(0.0, min(1.0, (t - self.song_t0) / (self.song_end - self.song_t0)))
        d.rectangle([0, HEADER_H - 6, int(W * prog), HEADER_H - 1], fill=HILITE)
        e = self.event_at(t)
        pressed = None
        if e is not None and e['kind'] == 'note' and t < e['t1'] - e['gap']:
            pressed = e['midi']
        img.paste(self.kb[pressed], (0, KB_Y))
        self.draw_lane(d, t)
        self.draw_strip(img, d, t, None if e is None else e['group'])
        self.draw_now(img, d, t, e)
        self.draw_middle(d, t, e)
        self.draw_next(img, d, t, e)
        if pressed is not None:
            self.key_bubble(d, e, t)
        return img


# ------------------------------------------------------------------- audio
def synth_audio(r, path):
    n = int(math.ceil(r.total * SR)) + SR
    out = np.zeros(n, np.float64)
    rng = np.random.default_rng(7)

    def add(sig, t0, gain):
        i = int(round(t0 * SR))
        j = min(n, i + len(sig))
        out[i:j] += gain * sig[:j - i]

    for e in r.notes:
        f0 = 440.0 * 2 ** ((e['midi'] - 69) / 12)
        hold = e['t1'] - e['t0'] - e['gap']
        dur = hold + 0.45
        t = np.arange(int(dur * SR)) / SR
        s = np.zeros_like(t)
        for k, a in enumerate((1.0, 0.55, 0.3, 0.17, 0.09, 0.05), 1):
            fk = f0 * k * math.sqrt(1 + 0.0003 * k * k)
            s += a * np.sin(2 * np.pi * fk * t) * np.exp(-t * (0.9 + 0.8 * k))
        env = np.minimum(1.0, t / 0.004) * np.exp(-t * 1.1)
        env *= np.where(t < hold, 1.0, np.exp(-(t - hold) * 14.0))
        s *= env
        click = rng.standard_normal(int(0.012 * SR)) * np.exp(-np.arange(int(0.012 * SR)) / (0.002 * SR))
        s[:len(click)] += 0.04 * click
        add(s, e['t0'], 0.42)

    boom_t = np.arange(int(0.5 * SR)) / SR
    freq = 46 + 75 * np.exp(-boom_t * 28)
    boom = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-boom_t * 7.5)
    noise = rng.standard_normal(len(boom_t)) * np.exp(-boom_t * 45)
    noise = np.convolve(noise, np.ones(24) / 24, mode='same')
    boom = boom + 0.5 * noise
    for e in r.events:
        if e['kind'] == 'drum':
            add(boom, e['t0'], 0.5)

    ct = np.arange(int(0.06 * SR)) / SR
    for b in range(4):
        f = 1900 if b == 0 else 1400
        add(np.sin(2 * np.pi * f * ct) * np.exp(-ct * 80), r.intro_len + b * r.spb, 0.3)

    peak = np.max(np.abs(out)) or 1.0
    out = out / peak * 0.89
    tail = int(1.0 * SR)
    pcm = (out[:int(r.total * SR)] * 32767).astype('<i2')
    pcm[-tail:] = (pcm[-tail:] * np.linspace(1, 0, tail)).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


# ---------------------------------------------------------------- encoding
GPU_ENCODERS = [
    ('h264_nvenc', ['-c:v', 'h264_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', '19', '-b:v', '0']),
    ('h264_amf', ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '18', '-qp_p', '20']),
    ('h264_qsv', ['-c:v', 'h264_qsv', '-global_quality', '20']),
]
CPU_ENCODER = ('libx264', ['-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-tune', 'animation'])


def pick_encoder(ffmpeg, want_gpu):
    if not want_gpu:
        return CPU_ENCODER
    for name, args in GPU_ENCODERS:
        test = [ffmpeg, '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
                'color=c=black:s=640x360:r=30:d=0.3', '-pix_fmt', 'yuv420p'] + args + ['-f', 'null', '-']
        try:
            if subprocess.run(test, capture_output=True, timeout=60).returncode == 0:
                return name, args
        except (OSError, subprocess.TimeoutExpired):
            pass
    print('No working GPU encoder found (NVENC / AMF / QSV): using the CPU instead.')
    return CPU_ENCODER


_R = None


def _init(bpm):
    global _R
    _R = Renderer(bpm)


def _frame(i):
    return _R.render(i / FPS).tobytes()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default='erika_piano.mp4')
    ap.add_argument('--bpm', type=int, default=100, help='tempo in beats per minute (default 100)')
    ap.add_argument('--gpu', action='store_true', help='encode the video on the GPU')
    ap.add_argument('--workers', type=int, default=max(1, os.cpu_count() or 1))
    ap.add_argument('--preview', type=float, nargs='*', help='only save PNG frames at these seconds')
    args = ap.parse_args()

    r = Renderer(args.bpm)
    if args.preview is not None:
        for s in args.preview:
            p = '%s_%05.1f.png' % (os.path.splitext(args.out)[0], s)
            r.render(s).save(p)
            print('saved', p)
        return

    ffmpeg = shutil.which('ffmpeg')
    if not ffmpeg:
        sys.exit('ffmpeg was not found on PATH. Install it from https://ffmpeg.org and try again.')
    enc_name, enc_args = pick_encoder(ffmpeg, args.gpu)
    wav = os.path.splitext(args.out)[0] + '_audio.wav'
    synth_audio(r, wav)
    nframes = int(round(r.total * FPS))
    print('Rendering %d frames (%.1f s) at tempo %d, encoder: %s' % (nframes, r.total, args.bpm, enc_name))
    cmd = [ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
           '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '%dx%d' % (W, H), '-r', str(FPS), '-i', '-',
           '-i', wav, '-map', '0:v', '-map', '1:a',
           '-vf', 'fade=t=in:st=0:d=0.6,fade=t=out:st=%.2f:d=1.0' % (r.total - 1.0),
           '-pix_fmt', 'yuv420p'] + enc_args + \
          ['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', args.out]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    with Pool(args.workers, initializer=_init, initargs=(args.bpm,)) as pool:
        for i, buf in enumerate(pool.imap(_frame, range(nframes), chunksize=6)):
            proc.stdin.write(buf)
            if i % (FPS * 5) == 0:
                print('  %3d%%' % (100 * i // nframes), flush=True)
    proc.stdin.close()
    if proc.wait() != 0:
        sys.exit('ffmpeg failed')
    os.remove(wav)
    print('Done:', args.out)


if __name__ == '__main__':
    main()
