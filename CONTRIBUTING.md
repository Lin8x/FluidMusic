# Contributing to FluidMusic

Thanks for helping. FluidMusic is in early development, so expect things to
move.

## Before you start

- Read the [plan](docs/PLAN.md) and look at the approved design mockup in
  [`mockups/fluidmusic`](mockups/fluidmusic) (open its `index.html`). New
  screens should follow it.
- For anything large, open an issue first so we can agree on the approach.

## Making a change

1. Run the app locally with `scripts/try.sh` (see the [README](README.md)).
2. Add or update tests for what you change. Never skip or weaken existing
   tests to make a change pass.
3. Run every check:

   ```bash
   scripts/check.sh
   ```

   It runs `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`,
   the front-end tests and build, the desktop shell checks, and the Android
   build, tests and lint when the Android SDK is installed.
4. Write a commit message that says what changed and why, in plain words.

## Rules

- **No real personal data.** Use only made-up names, songs and sample data in
  code, tests, fixtures and screenshots. No real album art or brand logos.
- **No secrets.** Never commit tokens, keys or passwords. Never log a PIN,
  password or token.
- **No audio files in the repository.** Tests generate their own audio at run
  time.
- **Privacy first.** Nothing leaves the user's devices and servers unless
  they turned it on, and every outside lookup is listed in the app.

## License

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).
