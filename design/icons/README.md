# App icon

A vinyl record on a lit rounded square, in the 3D style of macOS Big Sur. All art is original.

| Path | |
|---|---|
| `app/default.svg` | The app icon |
| `app/dark.svg`, `light.svg`, `minimal.svg`, `ocean.svg`, `sunset.svg` | The other choices in Settings, Appearance, App icon |
| `app/tinted.svg` | iPhone and iPad's tinted look, in gray (iOS adds the color) |
| `app/monochrome.svg` | One color, for Android's themed icons and Linux's symbolic icon |
| `concepts/` | The 12 ideas the record was picked from |

Each file is 1024 x 1024 and edge to edge, with a `background` and an `object` group. Parts with
`class="fine"` (the grooves) are left out at 32 px and below, where the record is also drawn a little larger.

```bash
scripts/icons.sh   # needs Chrome or Chromium, and Python with Pillow
```

This writes every size, format and variant for every platform. Don't edit those files by hand.

## The family look

Other Fluid apps can use the same recipe with their own object and color:

- The rounded square is 824 px on a 1024 px canvas on macOS (Apple's grid), with a corner radius of 185 px
  and smooth corners. Elsewhere it fills the canvas, or the system adds the shape.
- One object, seen from the front, about 70% as wide as the square.
- Light comes from the top: a soft glow above, a thin bright upper edge, a darker lower edge.
- The object has a soft shadow below it.

## Icons inside the app

Settings sections use a white glyph on a small tile lit the same way, with one color for each section on
every platform. Toolbar and action icons stay flat.

| Section | Color |
|---|---|
| Profile | `#5E5CE6` |
| Lock and decoy | `#8E8E93` |
| Playback | `#FF375F` |
| Following | `#FF6B2C` |
| Appearance | `#BF5AF2` |
| Library, music folders and import | `#FF9F0A` |
| Sync | `#0A84FF` |
| Backups | `#30D158` |
| Privacy | `#64D2FF` |
| Sources | `#00B8A9` |
| Server | `#636366` |
| Keyboard shortcuts, plugins | `#A2845E` |
| About and updates | `#3D7DD8` |
