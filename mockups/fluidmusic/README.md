# FluidMusic mockup

Interactive prototype for FluidMusic, published at https://claude.ai/artifact/3V1jFB6ZeGokNMpGzNEdAA.
Status: draft, waiting for approval. Open `index.html` in a browser, or serve this folder with any static server.

- `index.html`: the page and the templates for the apps (desktop and web, phone, tablet, Android TV)
- `styles.css`: shared styles
- `app.js`: a small template engine, the made-up library, the three apps and the page shell
- `images/`: made-up covers and artwork
- `mockup.json`: status, link and notes

There are no built-in profiles or PINs. On first open each app asks for your name, a color, an optional photo and an optional PIN or password (8 to 64 characters). Add more people from the profile menu or Settings.

## Status

Approved on 2026-12-06 as the reference for the real app (prototype version 1796575049-e7e2).

## Source

`source/` holds what produces the three files above: the app templates (`*.src.html`), the made-up library (`data.js`), shared logic (`patches/`), the page shell (`index.shell.html`, `proto-shell/`) and the build scripts. Run `build.py <App>` for each app, then `build_proto.py`, then `flatten.py`. The scripts use absolute paths from the machine they were written on, so adjust the paths at the top of each before running.
