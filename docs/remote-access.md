<!-- Generated from guide/remote-access.md by scripts/guide.sh. Edit that file, not this one. -->

# Reach FluidMusic from anywhere

Your phone, laptop and TV can reach your server away from home without a VPN.
Pick one way in from outside below. You can add another later; apps try your
home network first, then each address in order.

Whatever you pick, the service in the middle only carries traffic. It can see
that you connected, when, from where and how much. Switching to another one
never means linking your devices again.

> **What works today.** The server has a separate remote listener (port
> 8921), the Docker Compose profiles below, and linking between servers over an
> encrypted channel. The apps don't use that channel yet: until they do, a
> provider that ends HTTPS, like Cloudflare, can read what the apps send,
> except sync data and backups. The in-app guide and gate credentials aren't
> built yet either; [security.md](security.md) lists what is.

## Compare

| | Setup | Cost | Open ports at home | Who can see what |
|---|---|---|---|---|
| Cloudflare Tunnel | About 10 minutes | Free | None | Cloudflare sees that you connected, when, from where and how much |
| Self-hosted tunnel (Pangolin, frp, rathole) | About 30 minutes, plus a VPS | A small VPS | None | Nobody else; your VPS host sees traffic pass |
| Own domain + reverse proxy (Caddy, nginx, Traefik) | About 30 minutes | A domain, or free dynamic DNS | 443 | No third party, but your home IP address becomes public |
| Other hosted tunnel (Tailscale Funnel, ngrok…) | About 5 minutes | Free tiers | None | The provider sees that you connected, when, from where and how much |
| VPN (Tailscale, WireGuard, ZeroTier) | About 15 minutes, plus each device | Free for personal use | None (WireGuard: one UDP port) | The coordination service sees which devices connect |
| Home only | Nothing | Free | None | Nothing leaves your home network |

In every case, point the tunnel or proxy at the **remote listener**,
`http://fluidmusic:8921`, never at 8920. Everything arriving on 8921 is treated
as remote, whatever its headers say.

## Cloudflare Tunnel

1. **Create a tunnel.** In Cloudflare, open Zero Trust, then Networks, then
   Tunnels. Create a tunnel and copy its token into `.env` as
   `CLOUDFLARED_TOKEN`, then run `docker compose --profile cloudflared up -d`.
   *Check:* the tunnel shows as connected.
2. **Add two public hostnames**, both with the service `http://fluidmusic:8921`:
   `music-api.example.com` for the apps and `music.example.com` for browsers.
   Browsers only get the web app away from home when you set
   `FLUIDMUSIC_REMOTE_WEB=true` in `.env`; leave it off if you only use the apps.
   *Check:* `https://music-api.example.com/healthz` says `ok`.
3. **Let your apps in (optional gate).** Turn on client certificates for
   `music-api.example.com` (SSL/TLS, Client Certificates, Hosts) and add a WAF
   custom rule that blocks
   `(http.host eq "music-api.example.com" and (not cf.tls_client_auth.cert_verified or cf.tls_client_auth.cert_revoked))`.
   The apps will get one certificate each from their own hardware key once
   device keys ship; until then, leave this step for later. If your plan
   doesn't offer client certificates, apps fall back to a per-device Access
   service token.
4. **Gate browsers with a passkey (optional).** In Access, add a self-hosted
   app for `music.example.com` only, signing in through a passkey-capable
   login: GitHub, Google, Microsoft, a self-hosted Pocket ID or Authentik, or
   Access MFA with security keys or biometrics. Never email one-time codes
   alone. Set the session to 30 days. *Check:* a private browser window is
   stopped.
   Cloudflare's terms let it limit accounts that send a lot of audio or video
   through its free plan. If streaming gets slow, use another way in for it.
5. **Harden both hostnames:** minimum TLS 1.3, HSTS on, cache bypass, Bot Fight
   Mode off for `/api/` paths, and a rate limit on sign-in.

## Self-hosted tunnel (Pangolin)

1. Install Pangolin on a VPS by following its docs, and point your domain at it.
2. Add a site and put its credentials in `.env` as `NEWT_ID`, `NEWT_SECRET` and
   `PANGOLIN_ENDPOINT`, then run `docker compose --profile pangolin-newt up -d`.
   *Check:* the site is online.
3. Add a resource `music.example.com` with the target `http://fluidmusic:8921`.
4. Optional gate: Pangolin auth for browsers, and a rule letting the apps
   through on their per-device header.

**frp or rathole instead:** run the server side on your VPS, and on this
machine point a TCP proxy at `fluidmusic:8921`, for example in `frpc.toml`:

```toml
serverAddr = "vps.example.com"
serverPort = 7000
[[proxies]]
name = "fluidmusic"
type = "tcp"
localIP = "fluidmusic"
localPort = 8921
remotePort = 8921
```

## Own domain + reverse proxy

1. Point your domain, or a dynamic DNS name, at your home IP address.
2. Forward port 443 on your router to this machine.
3. Set `FLUIDMUSIC_DOMAIN` in `.env` and run `docker compose --profile caddy up -d`.
   It uses [server/deploy/Caddyfile](../server/deploy/Caddyfile): automatic
   HTTPS, TLS 1.3 only. With nginx or Traefik, proxy to `fluidmusic:8921`,
   allow TLS 1.3 only, and put the proxy's address in `TRUSTED_PROXIES`.
4. Optional gate: Authelia, Authentik or oauth2-proxy forward-auth for
   browsers, with `/api/` let through (see the commented lines in the Caddyfile).
5. Recommended: CrowdSec or fail2ban. **Your home IP address is now public**,
   and bots will find it within hours.

## Other hosted tunnel

Point the tunnel at `http://fluidmusic:8921` and add the public HTTPS address
it gives you to the server's addresses.

## VPN

Install Tailscale, WireGuard or ZeroTier on the server and on each device, then
add the server's VPN address. Only devices with the VPN app can reach it.

## Home only

Nothing to set up. Away from home, apps play what they've downloaded; sync,
streaming and new downloads wait until you're back.

## Trusted proxies

`FLUIDMUSIC_TRUSTED_PROXIES` lists the addresses whose forwarding headers
(`Forwarded`, `X-Forwarded-For`, `CF-Connecting-IP`, `X-Real-IP`) the server
reads, only to find each client's address for rate limiting. The Compose file
sets it to its own `fm-remote` network. Headers from anyone else are ignored,
and no header can make a request count as local.

## Troubleshooting

- **Works at home but not away:** remote access isn't set up, or the tunnel is
  offline. Check the tunnel container's logs.
- **Keeps asking to log in:** a gate is asking the apps for a login. The apps
  hostname needs its rule for apps, not a browser login.
- **Uploads stop at 100 MB:** your provider limits one request. Uploads go in
  chunks under 100 MB; a proxy limiting it lower needs a higher limit.
- **Certificate changed / this isn't your server:** don't continue. Link the
  device again at home.
- **Access denied by the gate:** the device's credential may have been revoked
  or the gate's rule for apps changed.
- **Streaming stutters away from home:** your home upload speed is the limit.
  Lower the streaming quality for away from home.
- **Lost a device:** remove its token in the app's server settings. For a linked
  device or server, run `fluidmusic-server revoke <name>`.
- **Lost recovery words:** while a device still works, make new ones. Lost
  recovery words and all devices means lost data. Nobody can reset this.
- **Switching to a different provider:** set up the new one, then remove the
  old one. Devices keep working; only the address changes.
