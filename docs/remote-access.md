<!-- Generated from guide/ by scripts/guide.sh. Edit the files there, not this one. -->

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

| | Time | Cost | Open ports at home | Who can see what |
|---|---|---|---|---|
| Cloudflare | About 5 minutes | Free | None | Cloudflare sees that you connected, when, from where and how much |
| Cloudflare, by hand | About 15 minutes | Free | None | Cloudflare sees that you connected, when, from where and how much |
| Your own rented server | About 30 minutes | A small rented server | None | Whoever runs your rented server sees that you connected, when, from where and how much |
| VPN | About 10 minutes, then each device | Free for personal use | None (WireGuard: one UDP port) | The VPN’s own service, if it has one, sees which devices connect |
| Another tunnel | About 2 minutes | Often free | None | The provider sees that you connected, when, from where and how much |
| Your own domain and proxy | About 30 minutes | A domain name | 443 | No company in the middle, but your home internet address becomes public |
| Home only | Done already | Free | None | Nothing leaves your home network |

In every case except a VPN, point the tunnel or proxy at the **remote
listener**, `http://fluidmusic:8921` in Docker or `http://127.0.0.1:8921`
otherwise, never at 8920. Everything arriving on 8921 is treated as remote,
whatever its headers say. The app shows the right value for your server.

## Cloudflare, the easy way

1. **Protect your Cloudflare account.** Cloudflare is a free service that gives your server a private way in. Turn on a passkey there first. Whoever controls that account controls your connection.
2. **Create a setup token.** The right boxes are already ticked. Pick your domain, press Create on that page, then copy the token. A setup token lets FluidMusic do the setup for you, once. You’ll delete it at the end.
3. **Set it up.** Paste the token and choose your domain. You see what will be created before anything is made.
4. **Test it and clean up.** FluidMusic checks your address from outside. Then delete the setup token in Cloudflare.

The setup token can do this, for the domain you pick, and nothing else:

- Create the tunnel (Account: Cloudflare Tunnel, Edit)
- Add your address (Zone: DNS, Edit)
- Give each device its own pass (Zone: SSL and Certificates, Edit)
- Block strangers (Zone: Zone WAF, Edit)
- See your domains (Zone: Zone, Read)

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

## Cloudflare, by hand

One setting at a time, without a setup token. Your server turns strangers away itself: the extra gate comes only with the easy setup. You need: a Cloudflare account and a domain name.

1. **Protect your Cloudflare account.** Turn on a passkey or security key for your sign-in. Whoever controls this account controls your connection. [Open sign-in settings](https://dash.cloudflare.com/profile/authentication).
2. **Create a tunnel.** Create a tunnel under Networking, Tunnels, and follow its steps to run the connector next to your server. With our compose file: put the tunnel’s token in .env as CLOUDFLARED_TOKEN, then run docker compose --profile cloudflared up -d. [Open tunnels](https://dash.cloudflare.com/?to=/:account/tunnels).
3. **Add the address for your apps.** In the tunnel, add a published application with these two values. Put your own domain in place of example.com.
   - Address: `music-api.example.com`
   - Send it to: `http://fluidmusic:8921`
4. **Give FluidMusic the address.** Paste it in the app, or run `fluidmusic-server away add cloudflare https://music-api.example.com`. It’s added once your server answers there.

## Your own rented server

Pangolin, frp or rathole. No tunnel company carries your traffic. You need: a small rented server and a domain name.

1. **Install Pangolin on your rented server.** Follow its quick install there, and point your domain at it. [Open the Pangolin guide](https://docs.pangolin.net/self-host/quick-install).
2. **Connect this server to it.** Add a site in Pangolin and run its connector, Newt, next to your server. With our compose file: put the site’s values in .env as NEWT_ID, NEWT_SECRET and PANGOLIN_ENDPOINT, then run docker compose --profile pangolin-newt up -d. [How to add a site](https://docs.pangolin.net/manage/sites/add-site).
3. **Add your address.** Add a public resource with these two values, and turn its login off. Put your own domain in place of example.com. Apps can’t fill in Pangolin’s login page. Your server still turns away every device you didn’t link.
   - Address: `music-api.example.com`
   - Send it to: `http://fluidmusic:8921`
4. **Give FluidMusic the address.** Paste it in the app, or run `fluidmusic-server away add own https://music-api.example.com`. It’s added once your server answers there.

## VPN

Tailscale, WireGuard or ZeroTier. No public address at all. You need: the VPN app on this server and on every device.

1. **Turn on the VPN on this server.** Install your VPN app here and sign in. Then do the same on each device. [Get Tailscale](https://tailscale.com/download).
2. **Find this server’s VPN address.** Your VPN app shows it. With Tailscale it starts with 100.
3. **Give FluidMusic the address.** Paste it in the app, or run `fluidmusic-server away add vpn 100.64.0.7`. It’s added once your server answers there.

## Another tunnel

Tailscale Funnel, ngrok or similar. Paste its address. You need: a tunnel that’s already running.

1. **Point your tunnel at this server.** In the tunnel’s settings, send it here.
   - Send it to: `http://fluidmusic:8921`
2. **Give FluidMusic the address.** Paste it in the app, or run `fluidmusic-server away add other https://…`. It’s added once your server answers there.

## Your own domain and proxy

Caddy, nginx or Traefik at home. You need: a domain name and access to your router.

**This opens a door on your router and shows your home address to everyone.**

1. **Point your domain at home.** Where you bought your domain, add a record of type A with your home’s public internet address.
   - Name: `music-api.example.com`
2. **Open port 443 on your router.** Send it to the computer that runs your proxy. This is the door your devices come in through. Anyone can knock on it.
3. **Add this to Caddy.** Paste it into your Caddyfile, with your own domain, and reload. With our compose file: put FLUIDMUSIC_DOMAIN in .env, then run docker compose --profile caddy up -d.
   - Caddyfile:

   ```
   music-api.example.com {
     reverse_proxy http://fluidmusic:8921 {
       flush_interval -1
     }
   }
   ```
4. **Give FluidMusic the address.** Paste it in the app, or run `fluidmusic-server away add domain https://music-api.example.com`. It’s added once your server answers there.

## Home only

Nothing to set up. Away from home you can play what you downloaded. You need: nothing.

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

- **It works at home but not away:** The way in from outside is off, or was never set up. Run Test connection.
- **It says “This isn’t your server”:** Something else answered at your address. FluidMusic stopped before sending anything. Check where the address is sent to.
- **It says the gate blocked this device:** Its pass ran out or was removed. Open the app once at home and it gets a new one by itself.
- **A linked device is blocked, but the gate is right:** Bot Fight Mode in Cloudflare is on for your whole domain and stops apps too. Turn it off, then test again.
- **Uploads stop partway:** The connection dropped. Uploads go in small pieces and carry on where they stopped.
- **Music stutters:** Your home internet can’t send that much at once. Lower the quality when you’re away.
- **I lost a device:** Cut it off from any device you still have, under Linked devices, or run fluidmusic-server revoke with its name.
- **I lost my recovery words:** If you still have a device that works, make new ones now. If you lost those too, nobody can reset them.
- **I want to use a different provider:** Set up the new one, then turn the old one off. You never need to link devices again.
