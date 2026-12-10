/* The one source for the "Reach from anywhere" guide's text.
   In the real app this becomes guide/remote-access.md, rendered in every app
   and published as docs/remote-access.md. Every value here is a placeholder:
   example.com domains, documentation IP ranges, no real tokens or keys. */
const GUIDE = {
  app: 'FluidMusic',
  host: 'music.example.com',
  apihost: 'music-api.example.com',
  target: 'http://fluidmusic:8921',
  lanAddr: 'https://192.168.1.20:8920',
  homeIp: '203.0.113.24',
  methods: [
    {
      id: 'cloudflare', name: 'Cloudflare Tunnel', sub: 'Free, no open ports', badge: 'Easiest',
      effort: 'About 10 minutes', cost: 'Free', ports: 'None',
      sees: 'Cloudflare sees that you connected, when, from where and how much. It sees only encrypted traffic, never your music or data.',
      dash: 'Open Cloudflare dashboard',
      steps: [
        { t: 'Create a tunnel', d: 'In Cloudflare, open Zero Trust, then Networks, then Tunnels. Create a tunnel, copy its token and paste it here.',
          illo: { nav: ['Overview', 'Networks', 'Tunnels', 'Access', 'Settings'], hi: 2, btn: 'Create a tunnel', field: 'Tunnel token' },
          input: { label: 'Tunnel token', ph: 'Paste the token here' },
          run: ['Starting the tunnel connector', 'Waiting for the tunnel to come up'],
          ok: 'Connected. The tunnel is up.', fail: "The tunnel didn't connect. Check that the whole token was copied, then check again." },
        { t: 'Add two public hostnames', d: 'In the tunnel, add two public hostnames, both pointing at the service below: one for the apps and one for browsers. Each gets its own gate in the next steps.',
          illo: { nav: ['Overview', 'Networks', 'Tunnels', 'Access', 'Settings'], hi: 2, btn: 'Add a public hostname', field: 'Service' },
          copy: [{ k: 'For the apps', v: '{apihost}' }, { k: 'For browsers', v: '{host}' }, { k: 'Service (both)', v: '{target}' }],
          run: ['Looking up {apihost} and {host}', 'Asking each for the server identity key', 'Comparing them with this server'],
          ok: 'Both reach this server, and the server identity key matches.', fail: "{apihost} answered, but not with this server's identity key. Check that its service is {target}." },
        { t: 'Let your apps in', optional: true, d: 'Apps prove themselves with a client certificate made from their own hardware key. Turn on client certificates for {apihost} (SSL/TLS, Client Certificates, Hosts), add the block rule below in WAF custom rules, then paste an API token limited to SSL/TLS client certificates for this zone, so {app} can issue and revoke each device\'s certificate.',
          illo: { nav: ['SSL/TLS', 'Client Certificates', 'Security', 'WAF', 'API tokens'], hi: 1, btn: 'Edit hosts', field: '{apihost}' },
          copy: [{ k: 'Client certificate host', v: '{apihost}' }, { k: 'WAF custom rule (action: Block)', v: '(http.host eq "{apihost}" and not cf.tls_client_auth.cert_verified)' }],
          input: { label: 'API token (SSL/TLS client certificates, this zone only)', ph: 'Paste the token here' },
          note: "If your plan doesn't offer client certificates, this step switches to Access service tokens: each device gets its own token, and shows Token gate instead of Certificate gate.",
          run: ['Checking client certificates are on for {apihost}', 'Sending a request without a certificate', 'Issuing a test certificate and sending a request with it', 'Revoking the test certificate'],
          ok: 'A request without a certificate is blocked, and the test certificate gets through.', fail: 'A request without a certificate got through. Check that the WAF rule is deployed and set to Block.' },
        { t: 'Gate browsers with a passkey', optional: true, d: 'In Access, add a self-hosted app for {host} only. Sign in through a passkey-capable login: GitHub, Google, Microsoft, or a self-hosted Pocket ID or Authentik, or Access MFA with security keys or biometrics where your plan has it. Never email one-time codes alone. Set its session to 30 days to match {app}.',
          illo: { nav: ['Overview', 'Access', 'Applications', 'Login methods', 'Policies'], hi: 3, btn: 'Add a login method', field: 'Passkey-capable' },
          copy: [{ k: 'Application domain', v: '{host}' }, { k: 'Session duration', v: '30 days' }],
          run: ['Opening {host} as an anonymous browser', 'Checking the login methods'],
          ok: 'An anonymous browser is stopped, and every login method can use a passkey.', fail: 'Email one-time codes are the only login method. Add a passkey-capable one, then check again.' },
        { t: 'Harden both hostnames', d: 'For {host} and {apihost}: minimum TLS 1.3, HSTS on, cache bypass, Bot Fight Mode off for /api/ paths, and a rate limit on sign-in.',
          illo: { nav: ['SSL/TLS', 'Edge certificates', 'Caching', 'Security', 'Rules'], hi: 1, btn: 'Minimum TLS version', field: 'TLS 1.3' },
          copy: [{ k: 'Cache bypass path', v: '{host}/*' }, { k: 'Rate limit path', v: '/auth/sign-in' }],
          run: ['Checking TLS version', 'Checking HSTS', 'Checking caching and bot rules', 'Checking the sign-in rate limit'],
          ok: 'All five are set on both hostnames.', fail: 'Missing: minimum TLS is 1.2, and responses are being cached.' }
      ]
    },
    {
      id: 'pangolin', name: 'Self-hosted tunnel', sub: 'Pangolin, frp or rathole on a VPS', badge: 'No third party',
      effort: 'About 30 minutes', cost: 'A small VPS, a few dollars a month', ports: 'None at home',
      sees: 'Nobody else: the VPS is yours. Your VPS host can see that traffic passes through, but not read it.',
      dash: 'Open Pangolin dashboard',
      steps: [
        { t: 'Set up Pangolin on a VPS', d: 'Install Pangolin on a VPS by following its docs, and point your domain at the VPS.',
          illo: { nav: ['Docs', 'Install', 'Domain', 'First login'], hi: 1, btn: 'Install', field: 'Domain' },
          link: 'Open Pangolin docs', copy: [{ k: 'Domain to point at the VPS', v: '*.example.com' }],
          run: ['Looking up pangolin.example.com'],
          ok: 'pangolin.example.com answers.', fail: "pangolin.example.com doesn't answer yet. DNS changes can take a few minutes." },
        { t: 'Add a site', d: 'In Pangolin, add a site and paste its Newt ID and secret here, or into the server\'s .env file.',
          illo: { nav: ['Sites', 'Resources', 'Users', 'Settings'], hi: 0, btn: 'Add a site', field: 'Newt credentials' },
          input: { label: 'Newt ID and secret', ph: 'Paste the credentials here' },
          copy: [{ k: '.env lines', v: 'NEWT_ID=paste-id-here\nNEWT_SECRET=paste-secret-here\nPANGOLIN_ENDPOINT=https://pangolin.example.com', block: true }],
          run: ['Starting Newt', 'Waiting for the site to connect'],
          ok: 'Connected. The site is online.', fail: 'The site is offline. Check the ID and secret, and that the server can reach pangolin.example.com.' },
        { t: 'Add a resource', d: 'Add a resource for this server with the hostname and target below.',
          illo: { nav: ['Sites', 'Resources', 'Users', 'Settings'], hi: 1, btn: 'Add a resource', field: 'Target' },
          copy: [{ k: 'Hostname', v: '{host}' }, { k: 'Target', v: '{target}' }],
          run: ['Looking up {host}', 'Asking for the server identity key', 'Comparing it with this server'],
          ok: 'It reaches this server, and the server identity key matches.', fail: "{host} answered, but not with this server's identity key. Check the resource's target." },
        { t: 'Add a gate (optional)', optional: true, d: 'Turn on Pangolin auth for browsers, and add a rule that lets the apps through when they send their per-device header.',
          illo: { nav: ['Resources', 'Authentication', 'Rules', 'Users'], hi: 2, btn: 'Add a rule', field: 'Header' },
          copy: [{ k: 'Rule: header name', v: 'X-Fluid-Gate' }, { k: 'Rule: action', v: 'Bypass auth when the header matches' }],
          run: ['Opening {host} as an anonymous browser', 'Sending a test request as an app'],
          ok: 'An anonymous browser is stopped, and an app gets through.', fail: 'The app was stopped too. Check that the bypass rule is above the auth rule.' }
      ],
      extra: {
        t: 'Using frp or rathole instead?',
        frp: '# frpc.toml on this server\nserverAddr = "vps.example.com"\nserverPort = 7000\nauth.token = "paste-your-frp-token"\n\n[[proxies]]\nname = "fluidmusic"\ntype = "tcp"\nlocalIP = "fluidmusic"\nlocalPort = 8921\nremotePort = 8921',
        rathole: '# client.toml on this server\n[client]\nremote_addr = "vps.example.com:2333"\n\n[client.services.fluidmusic]\ntoken = "paste-your-rathole-token"\nlocal_addr = "fluidmusic:8921"'
      }
    },
    {
      id: 'domain', name: 'Own domain + reverse proxy', sub: 'Caddy, nginx or Traefik at home', badge: 'No third party',
      effort: 'About 30 minutes', cost: 'A domain, or a free dynamic DNS name', ports: '443 forwarded',
      sees: 'No third party is in the path. Your home IP address becomes public, so anyone can find and probe it.',
      steps: [
        { t: 'Point your domain at home', d: 'Point your domain, or a dynamic DNS name, at your home IP address.',
          illo: { nav: ['Domains', 'DNS records', 'Dynamic DNS'], hi: 1, btn: 'Add record', field: 'A record' },
          copy: [{ k: 'Name', v: '{host}' }, { k: 'Your home IP right now', v: '{homeIp}' }],
          run: ['Looking up {host}'],
          ok: '{host} points at {homeIp}.', fail: '{host} points somewhere else. Check the A record.' },
        { t: 'Forward port 443', d: 'On your router, forward port 443 to this machine.',
          illo: { nav: ['Status', 'Network', 'Port forwarding', 'Wi-Fi'], hi: 2, btn: 'Add a rule', field: 'Port 443' },
          copy: [{ k: 'External port', v: '443' }, { k: 'Forward to', v: '192.168.1.20:443' }],
          run: ['Asking a checker outside your network to connect'],
          ok: 'Port 443 reaches this machine from outside.', fail: 'Nothing answered on port 443 from outside. Check the router rule, and whether your internet provider blocks it.' },
        { t: 'Add the proxy config', d: 'Paste this into your reverse proxy. It turns on automatic HTTPS and TLS 1.3. Then add the proxy to TRUSTED_PROXIES.',
          illo: { nav: ['Caddyfile', 'nginx.conf', 'traefik.yml'], hi: 0, btn: 'Save and reload', field: 'Config' },
          snippets: true,
          copy: [{ k: 'Server setting', v: 'TRUSTED_PROXIES=172.20.0.2' }],
          run: ['Checking the certificate', 'Asking for the server identity key', 'Comparing it with this server'],
          ok: 'The certificate is valid, it reaches this server, and the identity key matches.', fail: 'The certificate is not valid for {host} yet. Caddy may still be getting it; check again in a minute.' },
        { t: 'Add a gate (optional)', optional: true, d: 'Put Authelia, Authentik or oauth2-proxy in front with forward-auth, and let app paths through when they carry a per-device credential.',
          illo: { nav: ['Access control', 'Rules', 'Clients'], hi: 1, btn: 'Add a rule', field: 'Bypass for /api/' },
          copy: [{ k: 'App header', v: 'X-Fluid-Gate' }],
          run: ['Opening {host} as an anonymous browser', 'Sending a test request as an app'],
          ok: 'An anonymous browser is stopped, and an app gets through.', fail: 'The app was stopped too. Check the rule for the X-Fluid-Gate header.' },
        { t: 'Block repeated attacks (recommended)', warn: 'Your home IP address is now public. Bots will find it within hours.', d: 'Install CrowdSec or fail2ban to block addresses that keep failing to sign in.',
          illo: { nav: ['Install', 'Collections', 'Bouncers'], hi: 2, btn: 'Add a bouncer', field: 'caddy' },
          link: 'Open CrowdSec docs',
          run: ['Looking for CrowdSec or fail2ban'],
          ok: 'CrowdSec is running and reading the proxy logs.', fail: "Neither CrowdSec nor fail2ban was found. This step is recommended, not required." }
      ]
    },
    {
      id: 'other', name: 'Other hosted tunnel', sub: 'Tailscale Funnel, ngrok and similar', badge: 'Quick',
      effort: 'About 5 minutes', cost: 'Free tiers available', ports: 'None',
      sees: 'The provider sees that you connected, when, from where and how much. It sees only encrypted traffic.',
      steps: [
        { t: 'Paste the public address', d: 'Start the tunnel in your provider\'s app, pointing at the target below, then paste the public HTTPS address it gives you.',
          illo: { nav: ['Machines', 'Funnel', 'Tunnels'], hi: 1, btn: 'Copy address', field: 'https://…' },
          copy: [{ k: 'Point the tunnel at', v: '{target}' }],
          input: { label: 'Public HTTPS address', ph: 'https://something.example.net' },
          run: ['Connecting to the address', 'Asking for the server identity key', 'Comparing it with this server'],
          ok: 'It reaches this server, and the identity key matches.', fail: "The address answered, but not with this server's identity key." }
      ]
    },
    {
      id: 'vpn', name: 'VPN', sub: 'Tailscale, WireGuard or ZeroTier', badge: 'Optional',
      effort: 'About 15 minutes, plus each device', cost: 'Free for personal use', ports: 'None (WireGuard: one UDP port)',
      sees: 'The coordination service sees which of your devices connect. Only devices with the VPN app installed can reach the server.',
      steps: [
        { t: 'Add the VPN address', d: 'Install Tailscale, WireGuard or ZeroTier on this server and on each device, then paste the server\'s VPN address here.',
          illo: { nav: ['Machines', 'Addresses', 'Settings'], hi: 0, btn: 'Copy IP', field: '100.x.y.z' },
          input: { label: 'VPN address', ph: '100.64.0.7' },
          run: ['Connecting over the VPN', 'Checking the pinned certificate', 'Checking the server identity key'],
          ok: 'Reachable, with the certificate and identity key pinned.', fail: "The VPN address didn't answer. Check that the VPN is on, on this server." }
      ]
    },
    {
      id: 'home', name: 'Home only', sub: 'Nothing to set up', badge: '',
      effort: 'None', cost: 'Free', ports: 'None',
      sees: 'Nothing leaves your home network.',
      steps: []
    }
  ],
  snippets: {
    Caddy: '{host} {\n  tls {\n    protocols tls1.3\n  }\n  reverse_proxy fluidmusic:8921 {\n    flush_interval -1\n  }\n}',
    nginx: 'server {\n  listen 443 ssl;\n  server_name {host};\n  ssl_protocols TLSv1.3;\n  client_max_body_size 100m;\n  location / {\n    proxy_pass http://fluidmusic:8921;\n    proxy_set_header Forwarded "for=$remote_addr";\n    proxy_buffering off;\n  }\n}',
    Traefik: 'http:\n  routers:\n    fluidmusic:\n      rule: Host(`{host}`)\n      service: fluidmusic\n      tls:\n        certResolver: le\n        options: tls13\n  services:\n    fluidmusic:\n      loadBalancer:\n        servers:\n          - url: http://fluidmusic:8921\ntls:\n  options:\n    tls13:\n      minVersion: VersionTLS13'
  },
  trouble: [
    { q: 'Works at home but not away', a: 'Remote access isn\'t set up, or the method you set up is offline. Run Test connection away from Wi-Fi to see which step fails.', fix: 'Open Test connection', go: 'test' },
    { q: 'Keeps asking to log in', a: 'A gate in front of the server is asking for a login. The gate\'s rule for apps is missing or doesn\'t accept this device\'s credential.', fix: 'Open the gate step', go: 'gate' },
    { q: 'Uploads stop at 100 MB', a: 'Your provider limits the size of one request. FluidMusic uploads in resumable chunks under 100 MB; if it still stops, the proxy is limiting it lower.', fix: 'Check upload limit', go: 'check' },
    { q: 'Certificate changed', a: 'This device pinned the server\'s certificate when it was linked. If you didn\'t change it, don\'t continue.', fix: 'Link this device again', go: 'link' },
    { q: "This isn't your server", a: 'Something answered at your address without your server identity key. Don\'t sign in or continue. Link again at home.', fix: 'Link again at home', go: 'link' },
    { q: 'Access denied by the gate', a: 'The gate stopped this device. Its client certificate or token may have been revoked, the WAF rule may have changed, or the browser gate may be on the apps hostname.', fix: 'Open the gate step', go: 'gate' },
    { q: 'Streaming stutters away from home', a: 'Your upload speed at home is the limit. Lower Streaming quality for away from home, or use a separate media hostname.', fix: 'Check streaming', go: 'check' },
    { q: 'Lost a device', a: 'Use Lost device on any other linked device or the web UI. It cuts the device off and rotates the keys it could reach, in one step.', fix: 'Open Linked devices', go: 'devices' },
    { q: 'Lost recovery words', a: 'While any linked device still works, make new recovery words from Security and recovery. Lost recovery words and all devices means lost data. Nobody can reset this.', fix: 'Make new recovery words', go: 'security' },
    { q: 'Switching to a different provider', a: 'Set up the new method, then remove the old one. Linked devices keep working: they check the server identity key, not the address, so nothing needs re-linking.', fix: 'Add a method', go: 'methods' }
  ]
};
