# Security

This page says exactly what FluidMusic protects, against whom, and what it
doesn't do yet. FluidMusic's design follows published standards and uses
maintained, widely used libraries, but **it has not been reviewed by a third
party**, so don't treat it as audited. To report a problem, see
[SECURITY.md](../SECURITY.md).

The plan is that each app is secure on its own: its own keys, signed requests
and an end-to-end encrypted channel protect everything even when no tunnel or
gate is in front, or when the provider in the middle (Cloudflare or any other)
is misconfigured, compromised or gone. That is being built in phases; the
tables below mark what's done.

## Done

| What | How |
|---|---|
| Profile data, sync and backups | See [encryption.md](encryption.md): Argon2id, XChaCha20-Poly1305, sync keys wrapped with X25519 + ML-KEM-768 |
| Linking | A one-time code (10 minutes, stored only as a hash) lets a device ask. Scanned as a QR code, it also has the server's key, and then only that server is accepted. Both screens then show the same six digits, made from both ends' keys, and someone has to approve on the server's own command line, at home as an admin, or on a linked device. New devices can only ask on the home listener, or through a device that's already linked |
| Server identity key | ML-DSA-87 + Ed25519, remembered by a device when it links, so another server at the same address is refused whatever the provider does. A new key counts only when the old one signed it |
| Encrypted channel | TLS 1.3 (rustls) inside whatever carries it, with X25519 + ML-KEM-768 as the only key exchange, and both ends proving their pinned keys over that connection. The provider sees ciphertext. Sessions last 10 minutes and are never resumed. rustls has no ML-KEM-1024 hybrid yet |
| Signed requests | Every request in the channel is signed by the device's key (RFC 9421) with a time and one-time number; changed, replayed and more than 60-second-old ones are refused |
| Devices finding each other | While Settings › Sync is open, an app shows its name to the home network and lets others ask to sync; while devices are linked to it, it listens there without giving its name. It only opens the encrypted channel, never the library, and only for addresses on a home network or VPN. Asking needs no code there, so the six digits on both screens and a yes are what decide it; at most 6 tries per address in 10 minutes. A linked app gets Sync only. A server can be asked without a code only while someone is linking a device on it |
| Device keys | When a phone or tablet is linked, the key that signs its requests is made inside its secure hardware (Android Keystore, Secure Enclave) and can't be copied out. Those chips only do classic P-256, so the post-quantum identity key is in the link's file, which is encrypted with a key from the Keystore or Keychain. Without such hardware it's a software key, and the device list says so. Devices linked before this keep their software key until they're linked again |
| Changing the server's key | `fluidmusic-server new-key` makes a new one, signed by the old one, so linked devices and servers follow it by themselves. If the old key may have been copied, link the devices again too |
| Risky actions away from home | Deleting, approving or removing devices, access, plugins and settings done away from home are listed on every other linked device with the full app, the next time it's opened |
| Opening the app again | With a PIN or password, the app asks for it again after 5 minutes away (1 minute, 1 hour and never are choices in Settings › Lock). Playback goes on, and so does syncing until you come back: pausing that sooner is for messages and finances, not for music |
| Recovery words | 24 words (BIP-39) made in Settings › Sync. They give one more pair of sync keys, so the sync key is wrapped for them like for a device, also after it changes. The server never sees the words. New words replace the old ones |
| Permissions | Full app, Listen only, Sync only or Store backups. Servers and scripts can never have the full app. Deleting, approving, tokens, updates and other risky calls also need a second signature from a key made for confirming it's you |
| Removing a device | Its key stops working at once and open connections are cut. The next of your other devices to sync gives the rest a new sync key, so the one it had opens nothing newer. It can be undone for 7 days |
| Separate listeners | `bind` for the home network, `remote_bind` (8921) for the tunnel or proxy. Everything on the remote listener is treated as remote, whatever its headers say, and `/metrics` isn't served there. Without a token or a linked device's key it says nothing about what the app is: no version, no name, no web page (unless `remote_web` is on) |
| Addresses away from home | One is passed on to devices only after this server proved, with its key, that it answers there |
| Cloudflare easy setup | The setup token is hidden while typing, kept in memory for an hour at most, and never logged or written down. It shows what it will add first, only adds its own things, and takes them back if a step fails. The tunnel's key and the small key for passes are encrypted in `away.json`, with a key kept in `link-keys.json`, which only the server's user can read; that protects a copy of the one file, not someone who has both. The server warns when a token can do more than it needs to |
| Gate | With the easy setup, Cloudflare blocks everyone without a client certificate for that address. Each device makes its own key for it, the server gets the certificate, and removing the device revokes it. A pass alone opens nothing: the device's own key is checked inside the channel |
| The tunnel program | Your own `cloudflared` if there is one, or Cloudflare's official release from GitHub, used only if it matches the SHA-256 GitHub publishes. It runs as the server's user and gets the tunnel's key in its environment, not on its command line |
| Forwarding headers | `Forwarded`, `X-Forwarded-For`, `CF-Connecting-IP` and `X-Real-IP` are read only from `trusted_proxies`, and only to find the client's address for rate limiting. Headers from anyone else are ignored. Nothing a tunnel, proxy or neighbouring container sends can make a request count as "this computer" |
| Rate limiting | Wrong tokens are limited per client address by the server itself, whether or not a provider also limits them |
| Caching | Every `/api/` answer carries `Cache-Control: no-store` |
| Tokens | Stored only as SHA-256 hashes and looked up by hash (so lookup timing says nothing about a token), never logged; logs carry the path only |
| Container | Compose runs it non-root, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, with `mem_limit` and a healthcheck, on its own `fm-remote` network shared only with its tunnel or proxy. The remote listener is never published |
| Updates | Releases are signed (see [verify.md](verify.md)); the apps check update signatures against a key built into them |

## Not done yet

| Planned | Status |
|---|---|
| The apps using the channel | The server, its command line, server-to-server copying and linked computer, Android, iPhone and iPad apps use it. The web page and apps that haven't been linked still connect with a token, so for them the provider can read traffic as described below. On a computer the app's keys are in a file only its user can read. "Confirm it's you" asks for a fingerprint or face if the profile uses one, or its PIN or password (just a yes, without any) |
| Personal root key (SLH-DSA + Ed25519) that approves devices | Built and tested in `link/`, and the server checks it, but no app uses one. Devices are approved with the server's own key, after someone says yes on a linked device or on the server. The recovery words below don't approve devices |
| Presence keys in hardware, and hardware keys on computers (TPM, Secure Enclave) | The key behind "Confirm it's you" isn't tied to the phone's own fingerprint check yet; it's in the encrypted link file. Computers and servers use a key file only their own user can read, shown as "Software key" |
| Passkeys for browser sign-in | Not started. A browser signs in with a password and an authenticator code instead (see [Signing in from a browser](#signing-in-from-a-browser)) |
| Asking again before risky actions with a plain token | A device's own token (`fm_…`) from away isn't asked again, so scripts made earlier keep working. Linked devices and signed-in browsers are. Link your devices, and remove the tokens you don't use |
| "Connect away from home" on a TV | A TV uses what is set up, but the setup itself is on the desktop app, the web page, Android phones and tablets, iPhone and iPad, and `fluidmusic-server away` |
| A gate with other providers (Access service tokens, Pangolin rules, forward-auth) | Not started. Without a gate, the server itself turns away every device you didn't link |
| Trying the Cloudflare easy setup on a real account | Not done yet. It was built from Cloudflare's documentation and its own client library, and tested against a stand-in for its API and its edge |
| TLS 1.3 in the server itself | The server speaks plain HTTP; TLS 1.3 comes from your proxy or tunnel |
| Self-update through a socket proxy that allows only pull and restart | Not started. Until then, don't mount the Docker socket; update with `docker compose pull && docker compose up -d` |

## Signing in from a browser

The apps have their own key. A browser can't keep one as safely, so on the web
page a person signs in with a name, a password and a 6-digit code from an
authenticator app. An admin adds people in Settings › Server › Signing in from
a browser.

- Passwords are stored as Argon2id hashes. The authenticator secret is shown
  once, then stored encrypted with a key in the server's key file.
- Codes follow RFC 6238 (`totp-rs`): each works once, for its own 30 seconds
  and the ones just before and after. SHA-1 is used because it's what every
  authenticator app reads.
- After 10 wrong tries a name waits 15 minutes, from any address. Someone who
  knows your name could use that to keep you from signing in with a password;
  apps and browsers that are signed in already keep working.
- A browser stays signed in for 30 days. Away from home, risky actions ask for
  the password and a new code if that was over 5 minutes ago, and your linked
  devices are told about them.
- Removing a person signs out all their browsers.
- A server restored from a backup without a password doesn't have the key
  file, so people have to be added again.

This doesn't change what a tunnel provider can see: it can still read what a
browser sends, including the password (see below). For anything sensitive, use
an app.

## Against whom

- **Someone on the internet:** with nothing forwarded and no tunnel, the server
  isn't reachable from outside. Through a tunnel or proxy, every API call
  needs a token, and wrong tokens are rate limited per client.
- **A tunnel or proxy provider:** it terminates the outer TLS. Between linked
  servers, and between a linked app and its server, it sees only
  ciphertext and can't pretend to be either one. The web page and apps
  that haven't been linked don't use the channel, so it **can read their traffic**, except
  sync data and backups, which are end-to-end encrypted. For those, prefer a self-hosted tunnel or your own proxy if this matters to
  you.
- **Another container or device on your network:** it can reach the LAN
  listener and needs a token like anyone else. It never counts as local.
- **Someone with your unlocked device:** they can use the app like you. Profile
  PINs and decoy mode limit what they see ([encryption.md](encryption.md)).

## Known limits

- A provider can see when you connect and how much data moves, and can block
  it.
- A hacked provider could serve a changed web page, and the page itself can't
  reliably notice. Prefer the apps for anything sensitive.
- Malware on an unlocked device, a hacked server or a stolen release key can
  get around parts of this. The server can read the music it streams.
- The post-quantum signature libraries (`ml-dsa`, `slh-dsa`) haven't had an
  independent audit. That's one reason each is always paired with Ed25519:
  both would have to fail.
- An admin token used at home over plain HTTP can be read by someone on that
  network, and an admin at home can approve devices.
- Restoring an old copy of the server's databases also brings back devices
  removed since. Check the list afterwards.

## What a provider can still see

Any tunnel or proxy provider can see that you connected, when, from where and
how much. A self-hosted tunnel or your own reverse proxy keeps that to
yourself (and your VPS host, who sees traffic pass).

## Keeping the host safe

- Keep Portainer and other admin tools on your home network only, or behind
  their own gate with one allowed user.
- Never mount `/var/run/docker.sock` into FluidMusic or a tunnel container.
- Keep the host, Docker and the images patched.
- Put secrets in `.env` (mode 600) or Docker secrets, never in `compose.yaml`.

## Recovery

With sync on a server, Settings › Sync › Make recovery words gives you 24 words
to write down. FluidMusic checks that you wrote them down, and tries them out.
If you lose every device, connect a new one to the server, choose "Get it from
another device", then "Use my recovery words". That brings back your likes,
playlists, history and settings. Connecting it still needs someone at the
server, or a token.

The words can't bring back what was only on a lost device: a profile that
doesn't sync, or devices that sync with each other without a server. Keep
backups for those.

If you lose every device and the words, that data is lost. Nobody can reset
this.
