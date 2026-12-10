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

DROP = "M512 176 C 548 226 772 446 772 610 A 260 260 0 1 1 252 610 C 252 446 476 226 512 176 Z"
NOTE = """
        <ellipse cx="478" cy="700" rx="86" ry="65" transform="rotate(-22 478 700)"/>
        <rect x="522" y="446" width="34" height="240" rx="17"/>
        <path d="M539 446 C 600 452 650 480 662 534 C 670 570 656 604 632 630 C 636 596 626 572 598 560 C 584 554 570 552 556 553 L 556 470 Z"/>"""

DEFS = f"""
    <linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="300" y1="0" x2="724" y2="1024">
      <stop offset="0" stop-color="#9C8DFF"/>
      <stop offset="0.55" stop-color="#6A5CF6"/>
      <stop offset="1" stop-color="#4434DC"/>
    </linearGradient>
    <radialGradient id="light" gradientUnits="userSpaceOnUse" cx="512" cy="-80" r="900">
      <stop offset="0" stop-color="#fff" stop-opacity="0.28"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="drop" gradientUnits="userSpaceOnUse" x1="0" y1="180" x2="0" y2="860">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="#ECEBFF"/>
    </linearGradient>
    <filter id="sh" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="18" stdDeviation="28" flood-color="#2A1FA8" flood-opacity="0.35"/>
    </filter>
    <mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
      <path fill="#fff" d="{DROP}"/>
      <g fill="#000">{NOTE}
      </g>
    </mask>"""

# A soft violet gradient, lit from the top.
BACKGROUND = """
    <rect width="1024" height="1024" fill="url(#bg)"/>
    <rect width="1024" height="1024" fill="url(#light)"/>"""

# A white drop (the "fluid") with a note cut out of it.
GLYPH = """
    <g filter="url(#sh)"><rect width="1024" height="1024" fill="url(#drop)" mask="url(#cut)"/></g>"""

# Android 13+ themed icons: the same shape in one color, no shadow.
MONO = """
    <rect width="1024" height="1024" fill="#fff" mask="url(#cut)"/>"""

# Android shows the middle 72dp of a 108dp adaptive icon.
ADAPTIVE = "translate(512 512) scale(0.667) translate(-512 -512)"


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
    "foreground": svg(f'<g transform="{ADAPTIVE}">{GLYPH}</g>'),
    "monochrome": svg(f'<g transform="{ADAPTIVE}">{MONO}</g>'),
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
