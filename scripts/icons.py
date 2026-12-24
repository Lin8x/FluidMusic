#!/usr/bin/env python3
"""Exports the app icon for every platform from the layered SVG in design/icons/app.

Run it with scripts/icons.sh. Each source is 1024 x 1024 and edge to edge, with a
"background" and an "object" group; parts with class="fine" are left out of small sizes.
This script adds the shape (rounded square, circle, or none) and draws every size on its
own with Chrome or Chromium, so nothing is resized from a bigger picture.
"""

import io
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "design/icons/app"
WEB = ROOT / "apps/desktop/public"
TAURI = ROOT / "apps/desktop/src-tauri/icons"
ANDROID = ROOT / "apps/android/app/src/main/res"
APPLE = ROOT / "apps/apple/FluidMusic/Assets.xcassets"
LINUX = ROOT / "packaging/linux/icons/hicolor"
STORE = ROOT / "packaging/store"
IMAGES = ROOT / "docs/images"

# The icons offered in Settings > Appearance > App icon. "default" comes first.
CHOICES = ("default", "dark", "light", "minimal", "ocean", "sunset")
SMALL = 32  # this size and below use the simpler drawing

HIDE_FINE = ".fine{display:none}#object{transform:translate(512px,512px) scale(1.12) translate(-512px,-512px)}"
# Android shows the middle 72dp of a 108dp adaptive layer.
ADAPTIVE = "translate(512 512) scale(.6667) translate(-512 -512)"


def squircle(x: float, y: float, w: float, r: float) -> str:
    """A square with smooth (continuous) corners, the shape macOS and iOS icons have."""
    right, bottom = x + w, y + w
    # One corner as three curves, as (toward the corner's start, away from its edge) in radii.
    top = [((1.0885, 0), (0.8684, 0), (0.6315, 0.0749)), ((0.3728, 0.1691), (0.1691, 0.3728), (0.0749, 0.6315)),
           ((0, 0.8684), (0, 1.0885), (0, 1.5287))]
    corners = [
        lambda a, b: (right - a * r, y + b * r),
        lambda a, b: (right - b * r, bottom - a * r),
        lambda a, b: (x + a * r, bottom - b * r),
        lambda a, b: (x + b * r, y + a * r),
    ]
    path = f"M{x + 1.5287 * r:.2f} {y:.2f}"
    for at in corners:
        px, py = at(1.5287, 0)
        path += f"L{px:.2f} {py:.2f}"
        for curve in top:
            path += "C" + " ".join(f"{v:.2f}" for a, b in curve for v in at(a, b))
    return path + "Z"


def source(name: str) -> str:
    text = (SOURCE / f"{name}.svg").read_text()
    return re.sub(r"^\s*<svg[^>]*>|</svg>\s*$", "", text)


def icon(name: str, shape: str = "tile", simple: bool = False, layer: str | None = None) -> str:
    """The SVG for one icon.

    shape: "mac" (Big Sur grid, with a margin and shadow), "tile" (the same tile without the
    margin), "full" (edge to edge), "round", or "adaptive" (an Android layer).
    layer: only the "background" or the "object".
    """
    body, css = source(name), ""
    if simple:
        css += HIDE_FINE
    if layer:
        css += ("#object" if layer == "background" else "#background") + "{display:none}"
    if css:
        body = f"<style>{css}</style>{body}"
    view, extra = "0 0 1024 1024", ""
    if shape == "round":
        body = f'<clipPath id="shape"><circle cx="512" cy="512" r="512"/></clipPath><g clip-path="url(#shape)">{body}</g>'
    elif shape == "adaptive" and layer == "object":
        body = f'<g transform="{ADAPTIVE}">{body}</g>'
    elif shape in ("mac", "tile"):
        if shape == "tile":
            view = "96 96 832 832"
        else:
            extra = (f'<filter id="under" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="12"/></filter>'
                     f'<path d="{squircle(100, 100, 824, 185.4)}" opacity=".32" transform="translate(0 12)" filter="url(#under)"/>')
        body = (
            f'<defs><clipPath id="shape"><path d="{squircle(0, 0, 1024, 230.4)}"/></clipPath>'
            '<linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/>'
            '<stop offset=".12" stop-color="#fff" stop-opacity=".12"/><stop offset=".8" stop-color="#fff" stop-opacity="0"/>'
            '<stop offset="1" stop-color="#000" stop-opacity=".25"/></linearGradient></defs>'
            f'{extra}<g transform="translate(100 100) scale(.8046875)"><g clip-path="url(#shape)">{body}</g></g>'
            f'<path d="{squircle(102.5, 102.5, 819, 184.3)}" fill="none" stroke="url(#edge)" stroke-width="5"/>'
        )
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}">{body}</svg>\n'


def chrome() -> str:
    for c in (os.environ.get("CHROME", ""), "google-chrome", "chromium", "chromium-browser",
              "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"):
        if c and (shutil.which(c) or Path(c).exists()):
            return shutil.which(c) or c
    sys.exit("Chrome or Chromium is needed to draw the icons")


class Sheet:
    """Collects pictures to draw, then draws them together (Chrome is slow to start)."""

    WIDTH, HEIGHT = 2400, 4000

    def __init__(self) -> None:
        self.jobs: list[tuple[str, int, int]] = []

    def add(self, content: str, w: int, h: int | None = None) -> int:
        self.jobs.append((content, w, h or w))
        return len(self.jobs) - 1

    def draw(self) -> list[Image.Image]:
        done: dict[int, Image.Image] = {}
        order = sorted(range(len(self.jobs)), key=lambda i: -self.jobs[i][2])
        while order:
            placed, x, y, row, rest = [], 0, 0, 0, []
            for i in order:
                _, w, h = self.jobs[i]
                if x + w > self.WIDTH:
                    x, y, row = 0, y + row, 0
                if y + h > self.HEIGHT:
                    rest.append(i)
                    continue
                placed.append((i, x, y))
                x, row = x + w, max(row, h)
            self._page(placed, done)
            order = rest
        return [done[i] for i in range(len(self.jobs))]

    def _page(self, placed: list[tuple[int, int, int]], done: dict[int, Image.Image]) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            html = "<!doctype html><style>*{margin:0}img{position:absolute}</style>"
            for i, x, y in placed:
                content, w, h = self.jobs[i]
                (t / f"{i}.svg").write_text(content)
                html += f'<img src="{i}.svg" style="left:{x}px;top:{y}px;width:{w}px;height:{h}px">'
            (t / "page.html").write_text(html)
            args = [chrome(), "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={t / 'profile'}",
                    "--default-background-color=00000000", f"--window-size={self.WIDTH},{self.HEIGHT}",
                    f"--screenshot={t / 'page.png'}", (t / "page.html").as_uri()]
            if hasattr(os, "geteuid") and os.geteuid() == 0:
                args.insert(1, "--no-sandbox")
            subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            page = Image.open(t / "page.png").convert("RGBA")
            for i, x, y in placed:
                _, w, h = self.jobs[i]
                done[i] = page.crop((x, y, x + w, y + h))


def banner(w: int, h: int, size: int, tagline: str = "") -> str:
    """The icon next to the app's name on the brand background (TV banner, social preview)."""
    x = w * 0.06
    inner = icon("default", "mac").replace("<svg ", f'<svg x="{x:.0f}" y="{(h - size) / 2:.0f}" width="{size}" height="{size}" ', 1)
    tx = x + size * 1.02
    font = "font-family=\"Inter, 'SF Pro Display', Cantarell, 'Noto Sans', system-ui, sans-serif\" fill=\"#fff\""
    title = size * 0.33
    text = f'<text x="{tx:.0f}" y="{h / 2 + title * (0.02 if tagline else 0.35):.0f}" {font} font-size="{title:.0f}" font-weight="700" letter-spacing="{-title * 0.03:.1f}">FluidMusic</text>'
    if tagline:
        text += f'<text x="{tx:.0f}" y="{h / 2 + title * 0.62:.0f}" {font} font-size="{title * 0.38:.0f}" font-weight="500" opacity=".85">{tagline}</text>'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}"><defs>'
        '<linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a1f6e"/><stop offset="1" stop-color="#150c2e"/></linearGradient>'
        f'</defs><rect width="{w}" height="{h}" fill="url(#b)"/>{inner}{text}</svg>\n'
    )


def write_icns(images: dict[int, Image.Image], out: Path) -> None:
    """macOS .icns: PNG entries for 16 to 512 pt, at 1x and 2x."""
    kinds = [("icp4", 16), ("ic11", 32), ("icp5", 32), ("ic12", 64), ("ic07", 128), ("ic13", 256), ("ic08", 256),
             ("ic14", 512), ("ic09", 512), ("ic10", 1024)]
    data = b""
    for kind, px in kinds:
        buf = io.BytesIO()
        images[px].save(buf, "PNG", optimize=True)
        data += kind.encode() + struct.pack(">I", len(buf.getvalue()) + 8) + buf.getvalue()
    out.write_bytes(b"icns" + struct.pack(">I", len(data) + 8) + data)


def main() -> None:
    sheet = Sheet()
    outputs: list[tuple[int, Path, str]] = []

    def out(path: Path, content: str, w: int, h: int | None = None, mode: str = "RGBA") -> None:
        outputs.append((sheet.add(content, w, h), path, mode))

    def tile(name: str, px: int) -> str:
        return icon(name, "tile", simple=px <= SMALL)

    # Web app, and the pictures and browser-tab icons for the picker.
    out(WEB / "icon-192.png", tile("default", 192), 192)
    out(WEB / "icon-512.png", tile("default", 512), 512)
    out(WEB / "icon-maskable-512.png", icon("default", "full"), 512, mode="RGB")
    out(WEB / "apple-touch-icon.png", icon("default", "full"), 180, mode="RGB")
    for name in CHOICES:
        out(WEB / f"icons/{name}.png", tile(name, 192), 192)
        out(WEB / f"icons/{name}-32.png", tile(name, 32), 32)

    # Desktop: PNGs for Linux, Start menu tiles for Windows, and the icons to switch to.
    for px in (16, 24, 32, 48, 64, 128, 256, 512):
        out(TAURI / f"{px}x{px}.png", tile("default", px), px)
        out(LINUX / f"{px}x{px}/apps/fluidmusic.png", tile("default", px), px)
    out(TAURI / "128x128@2x.png", tile("default", 256), 256)
    out(TAURI / "icon.png", tile("default", 512), 512)
    for px in (30, 44, 71, 89, 107, 142, 150, 284, 310):
        out(TAURI / f"Square{px}x{px}Logo.png", tile("default", px), px)
    out(TAURI / "StoreLogo.png", tile("default", 50), 50)
    for name in CHOICES:
        out(TAURI / f"alt/{name}.png", tile(name, 256), 256)
        out(TAURI / f"alt/{name}-mac.png", icon(name, "mac"), 512)
    ico = {px: sheet.add(tile("default", px), px) for px in (16, 20, 24, 32, 40, 48, 64, 128, 256)}
    icns = {px: sheet.add(icon("default", "mac", simple=px <= SMALL), px) for px in (16, 32, 64, 128, 256, 512, 1024)}

    # iPhone and iPad: light, dark and tinted, then the ones to switch to.
    main_set = APPLE / "AppIcon.appiconset"
    for name, file in (("default", "icon-1024"), ("dark", "icon-1024-dark"), ("tinted", "icon-1024-tinted")):
        out(main_set / f"{file}.png", icon(name, "full"), 1024, mode="RGB")
    for name in CHOICES:
        if name != "default":
            folder = APPLE / f"AppIcon-{name.capitalize()}.appiconset"
            out(folder / "icon-1024.png", icon(name, "full"), 1024, mode="RGB")
            contents(folder, '{ "filename" : "icon-1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" }')
        folder = APPLE / f"IconChoice-{name.capitalize()}.imageset"
        out(folder / "icon.png", tile(name, 192), 192)
        contents(folder, '{ "filename" : "icon.png", "idiom" : "universal" }')

    # Android: adaptive layers, a one-color layer for themed icons, and older square and round icons.
    for folder, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        d, layer = ANDROID / f"mipmap-{folder}", px * 108 // 48
        out(d / "ic_launcher.png", tile("default", px), px)
        out(d / "ic_launcher_round.png", icon("default", "round"), px)
        out(d / "ic_launcher_foreground.png", icon("default", "adaptive", layer="object"), layer)
        out(d / "ic_launcher_background.png", icon("default", "adaptive", layer="background"), layer, mode="RGB")
        out(d / "ic_launcher_monochrome.png", icon("monochrome", "adaptive", layer="object"), layer)
    for name in CHOICES:
        out(ANDROID / f"drawable-nodpi/app_icon_{name}.png", tile(name, 192), 192)
        if name == "default":
            continue
        # Android scales these down for lower densities; five sets of five would be 50 more files.
        d = ANDROID / "mipmap-xxxhdpi"
        out(d / f"ic_{name}_foreground.png", icon(name, "adaptive", layer="object"), 432)
        out(d / f"ic_{name}_background.png", icon(name, "adaptive", layer="background"), 432, mode="RGB")
        (ANDROID / f"mipmap-anydpi-v26/ic_{name}.xml").write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
            f'  <background android:drawable="@mipmap/ic_{name}_background"/>\n  <foreground android:drawable="@mipmap/ic_{name}_foreground"/>\n'
            '  <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>\n</adaptive-icon>\n')
    out(ANDROID / "drawable-xhdpi/tv_banner.png", banner(640, 360, 204), 640, 360, mode="RGB")

    # Stores and README.
    out(STORE / "icon-512.png", icon("default", "full"), 512, mode="RGB")
    out(IMAGES / "social-preview.png", banner(1280, 640, 400, "Your music, on your terms"), 1280, 640, mode="RGB")

    images = sheet.draw()
    for i, path, mode in outputs:
        path.parent.mkdir(parents=True, exist_ok=True)
        images[i].convert(mode).save(path, optimize=True)
    frames = [images[ico[px]] for px in sorted(ico, reverse=True)]
    frames[0].save(TAURI / "icon.ico", sizes=[f.size for f in frames], append_images=frames[1:])
    write_icns({px: images[i] for px, i in icns.items()}, TAURI / "icon.icns")

    # SVG: web, README, Linux.
    for path in (WEB / "icon.svg", IMAGES / "logo.svg", LINUX / "scalable/apps/fluidmusic.svg"):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(icon("default", "tile"))
    symbolic = LINUX / "symbolic/apps/fluidmusic-symbolic.svg"
    symbolic.parent.mkdir(parents=True, exist_ok=True)
    symbolic.write_text(icon("monochrome", "full").replace('viewBox="0 0 1024 1024"', 'viewBox="64 64 896 896" width="16" height="16"')
                        .replace("#fff", "#2e3436"))
    print(f"{len(outputs) + 2} pictures and 4 SVG files written")


def contents(folder: Path, image: str) -> None:
    """The Contents.json an Xcode asset needs."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "Contents.json").write_text(f'{{\n  "images" : [\n    {image}\n  ],\n  "info" : {{ "author" : "xcode", "version" : 1 }}\n}}\n')


if __name__ == "__main__":
    main()
