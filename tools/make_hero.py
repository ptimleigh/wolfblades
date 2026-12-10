#!/usr/bin/env python3
"""Draws the home-screen backdrop: a snowy pine forest (css/hero-forest.svg) and, over it, a wolf-head emblem
with crossed blades (css/hero-emblem.svg). Both are used as CSS masks, so the app colours them per theme.
Deterministic (seeded).   python3 tools/make_hero.py"""
import math, random, pathlib
OUT = pathlib.Path(__file__).resolve().parent.parent / "css"
W, H = 800, 640
f = lambda x: f"{x:.1f}"
FADE = ('<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".0"/><stop offset=".25" stop-color="#fff"/>'
        '<stop offset=".85" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient>'
        f'<mask id="m"><rect width="{W}" height="{H}" fill="url(#b)"/></mask>')

def pine(x, base, h, w):
    tiers = 5; p = []
    for i in range(tiers):
        t0 = i / tiers; top = base - h * (1 - t0 * .0) + h * t0 * .82
        y1 = base - h + h * i / tiers * .9; y2 = y1 + h / tiers * 1.9; ww = w * (.35 + .65 * (i + 1) / tiers)
        p.append(f"M{f(x)} {f(y1)}L{f(x+ww/2)} {f(y2)}L{f(x-ww/2)} {f(y2)}Z")
    p.append(f"M{f(x-w*.04)} {f(base-h*.1)}h{f(w*.08)}v{f(h*.12)}h{f(-w*.08)}z")
    return "".join(p)

def forest():
    r = random.Random(11); o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice"><defs>{FADE}</defs><g mask="url(#m)">']
    for layer, (base, hmin, hmax, op, n) in enumerate([(470, 120, 190, .35, 16), (540, 170, 270, .6, 12), (640, 240, 400, 1, 8)]):
        d = "".join(pine(r.uniform(-20, W + 20), base + r.uniform(-12, 12), r.uniform(hmin, hmax), r.uniform(.4, .55) * (hmax)) for _ in range(n))
        o.append(f'<path d="{d}" fill="#000" fill-opacity="{op}"/>')
    # drifts of snow along the bottom
    o.append(f'<path d="M0 560 Q150 520 300 548 T600 540 T800 556 V640 H0Z" fill="#000" fill-opacity=".5"/>')
    for _ in range(90):
        o.append(f'<circle cx="{f(r.uniform(0,W))}" cy="{f(r.uniform(0,H*.85))}" r="{f(r.uniform(1,2.8))}" fill="#000" fill-opacity="{r.uniform(.3,.9):.2f}"/>')
    o.append("</g></svg>"); (OUT / "hero-forest.svg").write_text("\n".join(o), encoding="utf-8")

def sword(angle, cx, cy):
    L = 360; return (f'<g transform="rotate({angle} {cx} {cy})"><path d="M{cx} {cy-L/2}L{cx+11} {cy-L/2+40}V{cy+L/2-80}H{cx-11}V{cy-L/2+40}Z"/>'
        f'<rect x="{cx-44}" y="{cy+L/2-84}" width="88" height="12" rx="5"/><rect x="{cx-6}" y="{cy+L/2-74}" width="12" height="62"/><circle cx="{cx}" cy="{cy+L/2-4}" r="11"/></g>')

def emblem():
    cx, cy = 400, 285
    left = [(400,180),(368,186),(338,112),(312,212),(286,252),(298,300),(322,344),(352,384),(382,420),(400,448)]
    pts = left + [(800 - x, y) for x, y in reversed(left[1:-1])]
    head = "M" + "L".join(f"{x} {y}" for x, y in pts) + "Z"
    eyes = "".join("M" + "L".join(f"{x} {y}" for x, y in e) + "Z" for e in [[(346,262),(388,274),(374,288),(342,274)], [(454,262),(412,274),(426,288),(458,274)]])
    nose = "M382 384L418 384L400 408Z"
    brow = "M400 200L388 238L400 252L412 238Z"
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice"><defs>{FADE}</defs><g mask="url(#m)">',
         '<g fill="#000" fill-opacity=".85">', sword(-38, cx, cy), sword(38, cx, cy), '</g>',
         f'<circle cx="{cx}" cy="{cy}" r="250" fill="none" stroke="#000" stroke-width="3" stroke-opacity=".6"/>',
         f'<circle cx="{cx}" cy="{cy}" r="262" fill="none" stroke="#000" stroke-width="1.5" stroke-opacity=".5" stroke-dasharray="3 9"/>']
    for k in range(12):   # ice-crystal ticks around the ring
        a = k * math.pi / 6 + .26
        o.append(f'<path d="M{f(cx+270*math.cos(a))} {f(cy+270*math.sin(a))}L{f(cx+292*math.cos(a))} {f(cy+292*math.sin(a))}" stroke="#000" stroke-width="3" stroke-opacity=".6"/>')
    o.append(f'<path d="{head}{eyes}{nose}{brow}" fill="#000" fill-rule="evenodd"/></g></svg>')
    (OUT / "hero-emblem.svg").write_text("\n".join(o), encoding="utf-8")

forest(); emblem(); print("wrote css/hero-forest.svg, css/hero-emblem.svg")
