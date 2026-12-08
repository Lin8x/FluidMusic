#!/usr/bin/env python3
"""Draws the FluidMusic app icon and writes it for every platform.

The artwork lives in this file as SVG. It is rendered with Chrome or
Chromium (headless), then the desktop set comes from `tauri icon`.

    python3 scripts/icons.py          # needs Chrome/Chromium, Pillow, npm deps in apps/desktop
"""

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

DEFS = """
    <linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="102" y1="0" x2="870" y2="1024">
      <stop offset="0" stop-color="#A48CFF"/>
      <stop offset="0.48" stop-color="#5B57EE"/>
      <stop offset="1" stop-color="#1AA7E6"/>
    </linearGradient>
    <radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="225" cy="123" r="768">
      <stop offset="0" stop-color="#fff" stop-opacity="0.38"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="gloss" gradientUnits="userSpaceOnUse" x1="0" y1="-40" x2="0" y2="520">
      <stop offset="0" stop-color="#fff" stop-opacity="0.30"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="glyph" gradientUnits="userSpaceOnUse" x1="0" y1="190" x2="0" y2="770">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="#E9ECFF"/>
    </linearGradient>
    <filter id="sh" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="22" stdDeviation="26" flood-color="#1E1B6B" flood-opacity="0.35"/>
    </filter>
    <mask id="note" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
      <g fill="#fff" transform="translate(-14 -36)">
        <ellipse cx="424" cy="698" rx="126" ry="96" transform="rotate(-24 424 698)"/>
        <rect x="503" y="262" width="46" height="396" rx="23"/>
        <path d="M526 262 C 610 268 700 300 730 380 C 752 440 728 500 690 548 C 700 480 682 430 630 410 C 600 398 570 396 549 400 L 549 285 Z"/>
      </g>
    </mask>"""

# The glossy background: gradient, a soft light from the top left, two
# translucent waves (the "fluid") and a sheen over the top half.
BACKGROUND = """
    <rect width="1024" height="1024" fill="url(#bg)"/>
    <rect width="1024" height="1024" fill="url(#glow)"/>
    <path d="M0 760 C 180 690 330 830 520 770 S 860 680 1024 740 V1024 H0Z" fill="#fff" fill-opacity="0.09"/>
    <path d="M0 850 C 200 790 360 900 560 850 S 880 780 1024 830 V1024 H0Z" fill="#fff" fill-opacity="0.11"/>
    <path d="M-40 -40 H1064 V420 C 820 470 300 520 -40 470 Z" fill="url(#gloss)"/>"""

# A single note with a flowing flag, lifted off the background.
GLYPH = """
    <g filter="url(#sh)"><rect width="1024" height="1024" fill="url(#glyph)" mask="url(#note)"/></g>"""


def svg(body: str, clip: str | None = None, view: str = "0 0 1024 1024") -> str:
    defs = DEFS
    if clip:
        defs += f'\n    <clipPath id="shape">{clip}</clipPath>'
        body = f'<g clip-path="url(#shape)">{body}\n  </g>'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}" width="100%" height="100%" '
        f'preserveAspectRatio="xMidYMid slice">\n  <defs>{defs}\n  </defs>\n  {body}\n</svg>\n'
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
    "foreground": svg(
        f'<g transform="translate(512 512) scale(0.667) translate(-512 -512)">{GLYPH}</g>'
    ),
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
{svg(BACKGROUND, view="0 300 1024 576").replace("<svg ", '<svg class="bg" ', 1)}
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

    # Android launcher icons, legacy and adaptive.
    for folder, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        d = ANDROID_RES / f"mipmap-{folder}"
        render(src["rounded"], d / "ic_launcher.png", px)
        render(src["round"], d / "ic_launcher_round.png", px)
        render(src["foreground"], d / "ic_launcher_foreground.png", px * 108 // 48)
        render(src["background"], d / "ic_launcher_background.png", px * 108 // 48)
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
