# Contributing to FluidMusic

Thanks for helping. FluidMusic is in early development, so expect things to
move.

## Before you start

- Read the [plan](docs/PLAN.md) and look at the approved design mockup in
  [`mockups/fluidmusic`](mockups/fluidmusic) (open its `index.html`). New
  screens should follow it.
- For anything large, open an issue first so we can agree on the approach.

## Making a change

1. Set up with `scripts/setup.sh` and `scripts/doctor.sh`, then run the app
   with `scripts/try.sh`, or `scripts/dev.sh` for hot reload (see
   [docs/building.md](docs/building.md)).
2. Add or update tests for what you change. Never skip or weaken existing
   tests to make a change pass.
3. Run every check:

   ```bash
   scripts/check.sh
   ```

   It runs `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`,
   the front-end tests and build, the desktop shell checks, and the Android
   build, tests and lint when the Android SDK is installed.
4. Use [Conventional Commits](https://www.conventionalcommits.org)
   (`feat:`, `fix:`, `perf:`, `docs:`, `chore:` …), so the changelog and
   version numbers can be generated, and say what changed and why in plain
   words. Commits and tags are SSH-signed.
5. For any new or reworked screen, start with a mockup and get it approved
   first (see [mockups/README.md](mockups/README.md)).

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
