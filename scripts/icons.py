#!/usr/bin/env python3
"""Draws the FluidMusic app icon and writes it for every platform.

The artwork lives in this file as SVG. It is rendered with Chrome or
Chromium (headless), then the desktop set comes from `tauri icon`.

    python3 scripts/icons.py          # needs Chrome/Chromium, Pillow, npm deps in apps/desktop
"""

import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "apps/desktop"
ANDROID_RES = ROOT / "apps/android/app/src/main/res"
IOS_ICON = ROOT / "apps/apple/FluidMusic/Assets.xcassets/AppIcon.appiconset/icon-1024.png"

# A vinyl record with a note on it: a dark disc, two grooves near the edge,
# the classic two-wedge shine, and a magenta-to-purple note in the middle.
NOTE = """
        <ellipse cx="438" cy="712" rx="128" ry="98" transform="rotate(-22 438 712)"/>
        <rect x="510" y="236" width="56" height="490" rx="28"/>
        <path d="M538 236 C 620 246 700 296 728 370 C 748 424 738 484 700 532 C 708 476 690 436 650 414 C 620 398 590 392 566 394 L 566 300 Z"/>"""
NOTE_AT = "translate(512 520) scale(0.575) translate(-529 -523)"
DISC_R = 350
GROOVES = (275, 318)


def _wedge(a0: float, a1: float, r: float = DISC_R) -> str:
    x0, y0 = 512 + r * math.cos(math.radians(a0)), 512 + r * math.sin(math.radians(a0))
    x1, y1 = 512 + r * math.cos(math.radians(a1)), 512 + r * math.sin(math.radians(a1))
    return f"M512 512 L{x0:.1f} {y0:.1f} A{r} {r} 0 0 1 {x1:.1f} {y1:.1f} Z"


SHINE = f"{_wedge(-150, -112)} {_wedge(30, 68)}"

# Colors for each look: iOS shows light, dark and tinted icons; everything else uses light.
LOOKS = {
    "light": dict(bg=("#FF4FA3", "#B23AF2", "#5B2BE0"), glow=0.28, disc="#16131A", rim=False,
                  groove="#FFFFFF", note=("#FF8CC8", "#CF7BFF", "#8F75FF"), shine=0.30, shadow=0.30),
    "dark": dict(bg=("#2C2C30", "#1C1C1F", "#0C0C0E"), glow=0.07, disc="#2A2631", rim=True,
                 groove="#FFFFFF", note=("#FF8CC8", "#CF7BFF", "#8F75FF"), shine=0.24, shadow=0.55),
    # Tinted icons are grayscale: the system adds the color.
    "tinted": dict(bg=("#1A1A1A", "#0D0D0D", "#000000"), glow=0.05, disc="#2A2A2A", rim=True,
                   groove="#FFFFFF", note=("#FFFFFF", "#E6E6E6", "#C8C8C8"), shine=0.18, shadow=0.45),
}


def defs(look: str = "light") -> str:
    c = LOOKS[look]
    return f"""
    <linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="300" y1="0" x2="724" y2="1024">
      <stop offset="0" stop-color="{c['bg'][0]}"/>
      <stop offset="0.55" stop-color="{c['bg'][1]}"/>
      <stop offset="1" stop-color="{c['bg'][2]}"/>
    </linearGradient>
    <radialGradient id="light" gradientUnits="userSpaceOnUse" cx="512" cy="-80" r="900">
      <stop offset="0" stop-color="#fff" stop-opacity="{c['glow']}"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="note" gradientUnits="userSpaceOnUse" x1="200" y1="200" x2="824" y2="824">
      <stop offset="0" stop-color="{c['note'][0]}"/>
      <stop offset="0.5" stop-color="{c['note'][1]}"/>
      <stop offset="1" stop-color="{c['note'][2]}"/>
    </linearGradient>
    <radialGradient id="shine" gradientUnits="userSpaceOnUse" cx="512" cy="512" r="{DISC_R}">
      <stop offset="0.25" stop-color="#fff" stop-opacity="0"/>
      <stop offset="0.8" stop-color="#fff" stop-opacity="0.9"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0.3"/>
    </radialGradient>
    <filter id="sh" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="18" stdDeviation="26" flood-color="#000" flood-opacity="{c['shadow']}"/>
    </filter>
    <mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
      <circle cx="512" cy="512" r="{DISC_R}" fill="#fff"/>
      <g fill="none" stroke="#000" stroke-width="12">{''.join(f'<circle cx="512" cy="512" r="{r}"/>' for r in GROOVES)}</g>
      <g fill="#000" transform="{NOTE_AT}">{NOTE}
      </g>
    </mask>"""


DEFS = defs()

# The brand gradient, lit from the top.
BACKGROUND = """
    <rect width="1024" height="1024" fill="url(#bg)"/>
    <rect width="1024" height="1024" fill="url(#light)"/>"""


def glyph(look: str = "light") -> str:
    c = LOOKS[look]
    grooves = "".join(
        f'<circle cx="512" cy="512" r="{r}" fill="none" stroke="{c["groove"]}" stroke-opacity="0.34" stroke-width="8"/>'
        for r in GROOVES
    )
    rim = (f'<circle cx="512" cy="512" r="{DISC_R - 3}" fill="none" stroke="{c["groove"]}" stroke-opacity="0.14" stroke-width="6"/>'
           if c["rim"] else "")
    return f"""
    <g filter="url(#sh)"><circle cx="512" cy="512" r="{DISC_R}" fill="{c['disc']}"/></g>
    {grooves}
    <path d="{SHINE}" fill="url(#shine)" opacity="{c['shine']}"/>{rim}
    <g fill="url(#note)" transform="{NOTE_AT}">{NOTE}
    </g>"""


GLYPH = glyph()

# Android 13+ themed icons: the record in one color, grooves and note cut out.
MONO = """
    <rect width="1024" height="1024" fill="#fff" mask="url(#cut)"/>"""

# Android shows the middle 72dp of a 108dp adaptive icon.
ADAPTIVE = "translate(512 512) scale(0.667) translate(-512 -512)"


def svg(body: str, clip: str | None = None, view: str = "0 0 1024 1024", look: str = "light") -> str:
    d = defs(look)
    if clip:
        d += f'\n    <clipPath id="shape">{clip}</clipPath>'
        body = f'<g clip-path="url(#shape)">{body}\n  </g>'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}" width="100%" height="100%" '
        f'preserveAspectRatio="xMidYMid slice">\n  <defs>{d}\n  </defs>\n  {body}\n</svg>\n'
    )


ROUNDED = '<rect width="1024" height="1024" rx="230"/>'
CIRCLE = '<circle cx="512" cy="512" r="512"/>'

VARIANTS = {
    # Rounded square with clear corners: desktop, web, README.
    "rounded": svg(BACKGROUND + GLYPH, ROUNDED),
    # Edge to edge: iOS and maskable web icons (the system rounds them).
    "square": svg(BACKGROUND + GLYPH),
    "round": svg(BACKGROUND + GLYPH, CIRCLE),
    # Android adaptive layers: 108dp canvas, about 72dp of it shows.
    "background": svg(BACKGROUND),
    "foreground": svg(f'<g transform="{ADAPTIVE}">{GLYPH}</g>'),
    "monochrome": svg(f'<g transform="{ADAPTIVE}">{MONO}</g>'),
    # iOS 18 dark and tinted app icons.
    "ios-dark": svg(BACKGROUND + glyph("dark"), look="dark"),
    "ios-tinted": svg(BACKGROUND + glyph("tinted"), look="tinted"),
}

BANNER = f"""<!doctype html><html><head><style>
html,body{{margin:0;width:320px;height:180px;overflow:hidden}}
.b{{position:relative;width:320px;height:180px;overflow:hidden}}
.b svg.bg{{position:absolute;inset:0}}
.i{{position:absolute;left:26px;top:42px;width:96px;height:96px;filter:drop-shadow(0 6px 10px rgba(30,27,107,.35))}}
.t{{position:absolute;left:136px;top:0;height:180px;display:flex;align-items:center;color:#fff;
font:600 30px/1 "SF Pro Display","Inter","Cantarell","Noto Sans",system-ui,sans-serif;letter-spacing:-.5px;
text-shadow:0 2px 8px rgba(30,27,107,.3)}}
</style></head><body><div class="b">
{svg(BACKGROUND, view="0 224 1024 576").replace("<svg ", '<svg class="bg" ', 1)}
<div class="i">{VARIANTS["rounded"]}</div><div class="t">FluidMusic</div>
</div></body></html>"""


def chrome() -> str:
    for c in ("google-chrome", "chromium", "chromium-browser", "/opt/google/chrome/chrome", "/opt/pw-browsers/chromium"):
        if shutil.which(c) or Path(c).exists():
            return shutil.which(c) or c
    sys.exit("Chrome or Chromium is needed to draw the icons")


def render(src: Path, out: Path, w: int, h: int | None = None, scale: int = 1) -> None:
    h = h or w
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as profile:
        subprocess.run(
            [chrome(), "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={profile}",
             "--default-background-color=00000000", f"--force-device-scale-factor={scale}",
             f"--window-size={w},{h}", f"--screenshot={out}", src.as_uri()],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    Image.open(out).convert("RGBA").save(out, optimize=True)


def main() -> None:
    work = Path(tempfile.mkdtemp())
    src = {}
    for name, text in VARIANTS.items():
        src[name] = work / f"{name}.svg"
        src[name].write_text(text)

    # Web and README.
    for p in (DESKTOP / "public/icon.svg", ROOT / "docs/images/logo.svg"):
        p.write_text(VARIANTS["rounded"].replace('width="100%" height="100%" ', ""))
    render(src["rounded"], DESKTOP / "public/icon-192.png", 192)
    render(src["rounded"], DESKTOP / "public/icon-512.png", 512)
    render(src["square"], DESKTOP / "public/icon-maskable-512.png", 512)
    render(src["square"], DESKTOP / "public/apple-touch-icon.png", 180)

    # iOS: one 1024 icon with no transparency.
    render(src["square"], work / "ios.png", 1024)
    Image.open(work / "ios.png").convert("RGB").save(IOS_ICON, optimize=True)
    for look in ("dark", "tinted"):
        render(src[f"ios-{look}"], work / f"ios-{look}.png", 1024)
        Image.open(work / f"ios-{look}.png").convert("RGB").save(
            IOS_ICON.with_name(f"icon-1024-{look}.png"), optimize=True)

    # Android launcher icons, legacy and adaptive.
    for folder, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        d = ANDROID_RES / f"mipmap-{folder}"
        render(src["rounded"], d / "ic_launcher.png", px)
        render(src["round"], d / "ic_launcher_round.png", px)
        render(src["foreground"], d / "ic_launcher_foreground.png", px * 108 // 48)
        render(src["background"], d / "ic_launcher_background.png", px * 108 // 48)
        render(src["monochrome"], d / "ic_launcher_monochrome.png", px * 108 // 48)
    # Android TV banner (320x180dp, drawn at xhdpi).
    (work / "banner.html").write_text(BANNER)
    render(work / "banner.html", ANDROID_RES / "drawable-xhdpi/tv_banner.png", 320, 180, scale=2)

    # Desktop (Linux, Windows, macOS) from one large render.
    render(src["rounded"], work / "desktop.png", 1024)
    out = work / "tauri"
    subprocess.run(
        ["npx", "--no-install", "tauri", "icon", str(work / "desktop.png"), "-o", str(out)],
        cwd=DESKTOP, check=True, stdout=subprocess.DEVNULL,
    )
    icons = DESKTOP / "src-tauri/icons"
    for f in icons.iterdir():
        if (out / f.name).is_file():
            shutil.copy(out / f.name, f)
    shutil.rmtree(work)
    print("icons written")


if __name__ == "__main__":
    os.chdir(ROOT)
    main()
