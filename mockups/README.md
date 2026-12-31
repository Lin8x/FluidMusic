# UI/UX mockups

Every new or reworked screen, flow or layout starts as a clickable HTML
prototype, and is built only after Dan approves it. Mockups are plain web
pages (no framework): `index.html`, one stylesheet and `app.js`. They only
simulate the app, use made-up people and music, and are never shipped. The
real apps stay native on each platform.

Each mockup is also published as a Claude Artifact, which gives a shareable
link to click through. Feedback goes into the mockup and it's republished to
the same link until it's approved.

| Mockup | Status | Approved | Covers |
|---|---|---|---|
| [fluidmusic](fluidmusic) | approved | 2026-12-21 | Every screen of the desktop and web, phone, tablet and Android TV apps |
| [app-icons](app-icons) | approved | 2026-12-23 | 12 app icon concepts to pick from, and the App icon setting |
| [remote-access](remote-access) | superseded | 2026-12-10 | The first remote access and linking screens; replaced by connections |
| [connections](connections) | approved | 2026-12-30 | Connect away from home, linking, Test connection and Linked devices in every app and the command line |
| [simple-start](simple-start) | draft | | First start in every app: one welcome screen with one big button |
| [bring-music](bring-music) | draft | | Bringing playlists over: choosing songs, stop and continue, the ones not found, downloads |

## Layout

```
mockups/<name>/
  index.html
  styles.css
  app.js
  images/        made-up covers and pictures
  mockup.json
```

`mockup.json` records:

| Field | |
|---|---|
| `artifact` | The published link |
| `status` | `draft`, `approved` or `superseded` |
| `approved_on` | The approval date |
| `approved_app_version`, `approved_commit` | What it was approved against |
| `real_source_files` | Paths or globs of the real screens it stands for |
| `superseded_by` | The replacement, when superseded |
| `stale_after_days` | Optional; defaults to 90 |
| `notes` | Short notes on the decisions made |

## Is it still current?

```bash
scripts/mockup-status.sh          # a table and a summary line
scripts/mockup-status.sh --json   # for scripts
```

A mockup is:

- **current** when none of its real source files changed since its approval
  commit,
- **stale** when they did (the commits are listed), or it's older than its
  `stale_after_days`,
- **superseded** when it was replaced (it points to the replacement),
- **missing link** when it has no artifact link or no real source files.

It exits with 1 if an approved mockup is stale. Run it before using a mockup
as a reference: if one is stale, check the real app instead, and update the
mockup (and republish it) or mark it superseded.
