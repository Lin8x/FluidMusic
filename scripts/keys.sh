#!/usr/bin/env bash
# Creates FluidMusic's release signing keys once, on your own computer, stores them as GitHub
# secrets, and writes an encrypted offline backup. Keys that already exist are kept.
#
#   scripts/keys.sh            create what's missing, upload the secrets, write the public keys
#   scripts/keys.sh --check    only report which secrets exist
#
# It creates:
#   1. the OpenPGP release key "FluidMusic Releases" (Ed25519): signs SHA256SUMS -> SHA256SUMS.asc
#      public: docs/release-key.asc, docs/release-key.fingerprint (+ keys.openpgp.org)
#   2. the updater key (minisign, Tauri's format): signs the desktop updates and SHA256SUMS ->
#      SHA256SUMS.sig, which every app checks before installing an update. public: docs/updater-key.pub
#   3. the Android signing keystore, kept forever: signs FluidMusic.apk. public: docs/android-cert.sha256
#
# The private keys only go to GitHub's encrypted secrets and to one encrypted file in
# ~/Lin8x-signing-backup/fluidmusic/. You type that file's passphrase yourself (twice); it's never
# shown, stored or logged. The backup includes the GPG revocation certificate. Afterwards, copy the
# backup somewhere safe and offline, and commit the public files (scripts/release.sh does that).
#
# Needs: gpg, gh (signed in, with admin access to the repo), npx (Node.js), keytool (a JDK), curl.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

NAME="FluidMusic Releases"
EMAIL="lin8x.github@gmail.com"
REPO="Lin8x/FluidMusic"
BACKUP_DIR="$HOME/Lin8x-signing-backup/fluidmusic"
check_only=0
[[ "${1:-}" == "--check" ]] && check_only=1
[[ "${1:-}" == -h || "${1:-}" == --help ]] && { sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0; }

for t in gpg gh npx keytool curl openssl; do have "$t" || die "$t is not installed. See scripts/doctor.sh"; done
gh auth status >/dev/null 2>&1 || die "Sign in to GitHub first: gh auth login"
secrets="$(gh secret list --repo "$REPO" --json name -q '.[].name' 2>/dev/null)" || die "Can't read the secrets of $REPO. You need admin access."
has_secret() { grep -qx "$1" <<<"$secrets"; }
report() { for s in "$@"; do if has_secret "$s"; then ok "$s"; else warn "$s missing"; fi; done; }
if (( check_only )); then
  report RELEASE_GPG_PRIVATE_KEY RELEASE_GPG_PASSPHRASE TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS
  exit 0
fi

put_secret() { printf '%s' "$2" | gh secret set "$1" --repo "$REPO" >/dev/null && ok "secret $1 saved on GitHub"; }
pass() { openssl rand -base64 48 | tr -d '\n/+=' | head -c 48; }

# Work in memory where possible, and always clean up.
work="$(mktemp -d "${XDG_RUNTIME_DIR:-/tmp}/fluidmusic-keys.XXXXXX")"
chmod 700 "$work"
cleanup() { find "$work" -type f -exec sh -c 'command -v shred >/dev/null && shred -u "$1" || rm -f "$1"' _ {} \; 2>/dev/null; rm -rf "$work"; }
trap cleanup EXIT
made=0

say "1. OpenPGP release key"
if has_secret RELEASE_GPG_PRIVATE_KEY; then
  ok "already in GitHub secrets (kept)"
else
  export GNUPGHOME="$work/gnupg"; mkdir -m 700 "$GNUPGHOME"
  gpass="$(pass)"
  gpg --batch --quiet --pinentry-mode loopback --passphrase "$gpass" --quick-gen-key "$NAME <$EMAIL>" ed25519 sign never
  fpr="$(gpg --with-colons --list-keys "$EMAIL" | awk -F: '/^fpr/ {print $10; exit}')"
  gpg --armor --export "$fpr" > "$ROOT/docs/release-key.asc"
  echo "$fpr" > "$ROOT/docs/release-key.fingerprint"
  gpg --batch --pinentry-mode loopback --passphrase "$gpass" --armor --export-secret-keys "$fpr" > "$work/release-key-private.asc"
  printf '%s\n' "$gpass" > "$work/release-key-passphrase.txt"
  cp "$GNUPGHOME/openpgp-revocs.d/$fpr.rev" "$work/release-key-revocation.rev"
  put_secret RELEASE_GPG_PRIVATE_KEY "$(cat "$work/release-key-private.asc")"
  put_secret RELEASE_GPG_PASSPHRASE "$gpass"
  unset gpass
  ok "fingerprint $fpr"
  made=1
  # keys.openpgp.org sends one email to confirm the address; click its link once.
  token="$(curl -fsS -H 'content-type: application/json' --data "$(python3 -c 'import json,sys; print(json.dumps({"keytext": open(sys.argv[1]).read()}))' "$ROOT/docs/release-key.asc")" https://keys.openpgp.org/vks/v1/upload | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])' 2>/dev/null || true)"
  if [[ -n "$token" ]] && curl -fsS -o /dev/null -H 'content-type: application/json' \
       --data "{\"token\":\"$token\",\"addresses\":[\"$EMAIL\"]}" https://keys.openpgp.org/vks/v1/request-verify; then
    ok "uploaded to keys.openpgp.org; it emailed $EMAIL a link to confirm"
  else
    warn "couldn't upload to keys.openpgp.org; upload docs/release-key.asc at https://keys.openpgp.org/upload later"
  fi
fi

say "2. Updater key (minisign)"
if has_secret TAURI_SIGNING_PRIVATE_KEY; then
  ok "already in GitHub secrets (kept)"
else
  upass="$(pass)"
  (cd "$ROOT/apps/desktop" && npx --yes @tauri-apps/cli signer generate --ci -p "$upass" -w "$work/updater.key" -f >/dev/null)
  cp "$work/updater.key.pub" "$ROOT/docs/updater-key.pub"
  printf '%s\n' "$upass" > "$work/updater-key-passphrase.txt"
  put_secret TAURI_SIGNING_PRIVATE_KEY "$(cat "$work/updater.key")"
  put_secret TAURI_SIGNING_PRIVATE_KEY_PASSWORD "$upass"
  unset upass
  made=1
fi

say "3. Android signing keystore"
if has_secret ANDROID_KEYSTORE_BASE64; then
  ok "already in GitHub secrets (kept)"
else
  apass="$(pass)"
  ks="$work/fluidmusic-release.p12"
  keytool -genkeypair -keystore "$ks" -storetype PKCS12 -alias fluidmusic -keyalg RSA -keysize 4096 \
    -validity 36500 -storepass "$apass" -keypass "$apass" -dname "CN=$NAME, O=FluidMusic" >/dev/null 2>&1
  printf '%s\n' "$apass" > "$work/android-keystore-passphrase.txt"
  keytool -list -v -keystore "$ks" -storepass "$apass" -alias fluidmusic \
    | awk '/SHA256:/ {print $2; exit}' > "$ROOT/docs/android-cert.sha256"
  put_secret ANDROID_KEYSTORE_BASE64 "$(base64 < "$ks" | tr -d '\n')"
  put_secret ANDROID_KEYSTORE_PASSWORD "$apass"
  put_secret ANDROID_KEY_ALIAS fluidmusic
  unset apass
  ok "certificate SHA-256 $(cat "$ROOT/docs/android-cert.sha256")"
  made=1
fi

if (( made )); then
  say "Encrypted offline backup"
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  out="$BACKUP_DIR/fluidmusic-keys-$(date +%Y%m%d-%H%M%S).tar.gpg"
  cat > "$work/README.txt" <<TXT
FluidMusic release keys, made $(date -u +%Y-%m-%dT%H:%MZ) by scripts/keys.sh.
- release-key-private.asc + release-key-passphrase.txt: the OpenPGP release key ($NAME <$EMAIL>)
- release-key-revocation.rev: revokes that key if it's ever lost or leaked (gpg --import it)
- updater.key + updater-key-passphrase.txt: the minisign updater key (Tauri format)
- fluidmusic-release.p12 + android-keystore-passphrase.txt: the Android keystore (alias fluidmusic)
Restore one into GitHub with: gh secret set <NAME> --repo $REPO < file
TXT
  echo "Choose a passphrase for the backup and type it twice. It isn't shown or saved anywhere;"
  echo "without it the backup can't be opened."
  mkdir -m 700 "$work/gpg-sym"
  export GPG_TTY="$(tty 2>/dev/null || true)"
  # gpg asks for the passphrase itself (pinentry), so it never passes through this script.
  (cd "$work" && tar --exclude ./gnupg --exclude ./gpg-sym -cf - .) \
    | gpg --homedir "$work/gpg-sym" --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 \
        --s2k-mode 3 --s2k-count 65011712 --output "$out"
  chmod 600 "$out"
  ok "Backup: $out"
  echo "  Copy it somewhere safe and offline (a USB drive, a password manager)."
  echo "  To open it: gpg --decrypt \"$out\" | tar -xf -"
fi

say "Done"
echo "Commit the public halves (scripts/release.sh does it with the release):"
echo "  git add docs/release-key.asc docs/release-key.fingerprint docs/updater-key.pub docs/android-cert.sha256"
