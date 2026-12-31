# Reach FluidMusic from anywhere

Your phone, laptop and TV can reach your server away from home without a VPN.
Pick one way in from outside below. You can add another later; apps try your
home network first, then each address in order.

Whatever you pick, the service in the middle only carries traffic. It can see
that you connected, when, from where and how much. Switching to another one
never means linking your devices again.

**In the app:** Settings, Server, Connect away from home. **On the command
line:** `fluidmusic-server away`. Both show the steps below, and check that
your address really reaches your server before they pass it on to your devices.

Linked devices talk to your server through their own encrypted channel, inside
the provider's HTTPS. A device that signs in the old way, with an address and a
token, doesn't have that: a provider that ends HTTPS can read what it sends,
except sync data and backups. [security.md](security.md) lists what is built.

## Compare

{{compare}}

In every case except a VPN, point the tunnel or proxy at the **remote
listener**, `http://fluidmusic:8921` in Docker or `http://127.0.0.1:8921`
otherwise, never at 8920. Everything arriving on 8921 is treated as remote,
whatever its headers say. The app shows the right value for your server.

## Cloudflare, the easy way

{{easy}}

The setup token can do this, for the domain you pick, and nothing else:

{{token}}

What it creates in your account:

- a tunnel called FluidMusic, which your server runs itself. If the server
  has no `cloudflared` program, it downloads Cloudflare's official one and
  uses it only when it matches the published checksum
- one address, `music-api.` in front of your domain
- a gate on that address: a rule that blocks every device without its own pass

It changes nothing else. When a step fails, it takes back what it made. The
setup token is only kept in memory, for an hour at most.

For the gate, the server keeps a second, smaller key that can only add and
remove device passes. It needs that to cut off a lost device. You can leave the
gate out: your server still turns away every device you didn't link.

**Turning it off:** the server stops the tunnel and revokes the passes. The
setup token is gone by then, so the tunnel, address and rule stay in Cloudflare,
doing nothing, until you delete them. The app shows their names.

**Good to know**

- The free plan gives out up to 100 passes for each domain.
- Bot Fight Mode works on the whole domain and can block apps. The test tells
  you when it might be the cause.
- FluidMusic doesn't change settings for the whole domain, such as the oldest
  TLS version, HSTS or caching, because your other sites use them too. It
  doesn't need them: everything runs inside its own encrypted channel. The
  server limits sign-in tries itself.
- Cloudflare's terms let it limit accounts that send a lot of audio or video
  through its free plan. If streaming gets slow, use another way in for it.

{{methods}}

**frp or rathole instead of Pangolin:** run the server side on your rented
server, and on this machine point a TCP proxy at `fluidmusic:8921`, for example
in `frpc.toml`:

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

**nginx or Traefik instead of Caddy:** proxy to `fluidmusic:8921`, let
WebSockets through, allow TLS 1.3 only, and put the proxy's address in
`TRUSTED_PROXIES`. Our [Caddyfile](../server/deploy/Caddyfile) has optional
lines for a login in front of the web app. CrowdSec or fail2ban is a good idea:
your home address is public now, and bots will find it within hours.

## The web app in a browser

The steps above are for the apps. Browsers only get the web app away from home
when you set `FLUIDMUSIC_REMOTE_WEB=true`. Give it an address of its own, such
as `music.example.com`, with a login in front of it: in Cloudflare Access, add
a self-hosted app for that address only, and sign in with a passkey, or with
GitHub, Google, Microsoft, Pocket ID or Authentik set to ask for one. Never use
email codes alone. *Check:* a private browser window is stopped.

Then add yourself in Settings › Server › **Signing in from a browser**. The web
page asks for your password and a code from an authenticator app.

## Trusted proxies

`FLUIDMUSIC_TRUSTED_PROXIES` lists the addresses whose forwarding headers
(`Forwarded`, `X-Forwarded-For`, `CF-Connecting-IP`, `X-Real-IP`) the server
reads, only to find each client's address for rate limiting. The Compose file
sets it to its own `fm-remote` network. Headers from anyone else are ignored,
and no header can make a request count as local.

## Something isn't working

{{trouble}}
