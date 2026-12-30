/* The words of the "Connect away from home" guide, in one place. In the real
   app this is one source file that produces the in-app guide, the command
   line's text version and docs/remote-access.md. Every value is made up:
   example.com names, documentation addresses, no real tokens. */
const GUIDE = {
  app: 'FluidMusic',
  home: '192.168.1.20',
  apps: 'music-api.example.com',
  web: 'music.example.com',
  port: 'http://fluidmusic:8921',
  // What the setup token may do. Plain words first, Cloudflare's names under Technical details.
  token: [
    ['Create the tunnel', 'Account: Cloudflare Tunnel, Edit'],
    ['Add your address', 'Zone: DNS, Edit'],
    ['Give each device its own pass', 'Zone: SSL and Certificates, Edit'],
    ['Block strangers and limit sign-in tries', 'Zone: Zone WAF, Edit'],
    ['Turn on the safety settings', 'Zone: Zone Settings, Edit; Cache Rules, Edit']
  ],
  creates: [
    ['A tunnel called FluidMusic', 'No open doors on your router'],
    ['music-api.example.com', 'The address your apps use'],
    ['A gate on that address', 'Only devices you linked get through'],
    ['Safety settings', 'Modern encryption only, nothing stored on the way, a limit on sign-in tries']
  ],
  // Every other way to connect: one setting per screen, each with a check.
  methods: [
    { id: 'cloudflare', name: 'Cloudflare', tag: 'Recommended', line: 'Free. Nothing to open on your router, and your home address stays hidden. Meant for normal use: it may slow down very heavy streaming.', need: 'A Cloudflare account and a domain name', time: 'About 5 minutes' },
    { id: 'cfmanual', name: 'Cloudflare, by hand', line: 'The same result, one setting at a time. No setup token.', need: 'A Cloudflare account and a domain name', time: 'About 20 minutes', steps: [
      { t: 'Protect your Cloudflare account', d: 'Turn on a passkey or security key for your sign-in.', why: 'Whoever controls this account controls your connection.', open: 'Open sign-in settings', nav: ['Profile', 'Sign-in', 'API tokens'], hi: 1, press: 'Add a passkey', self: 'It’s on', ok: 'Great.' },
      { t: 'Create a tunnel', d: 'Create a tunnel, then paste the key it shows you.', open: 'Open tunnels', nav: ['Networks', 'Tunnels', 'Routes'], hi: 1, press: 'Create a tunnel', input: 'Tunnel key', secret: true, ok: 'Your server is connected to the tunnel.', bad: 'The tunnel didn’t connect. Part of the key is missing.', fix: 'Paste the key again' },
      { t: 'Add the address for your apps', d: 'In the tunnel, add this address and send it to your server.', open: 'Open this tunnel', nav: ['Tunnels', 'Public addresses', 'Settings'], hi: 1, press: 'Add an address', copy: [['Address', 'music-api.example.com'], ['Send it to', 'http://fluidmusic:8921']], ok: 'The address reaches this server.', bad: 'The address answers, but it isn’t this server. “Send it to” has a different value.', fix: 'Show the right value' },
      { t: 'Turn on device passes', d: 'Turn on client certificates for this address.', why: 'Each device you link gets its own pass, made on that device.', open: 'Open client certificates', nav: ['SSL/TLS', 'Client certificates', 'Edge'], hi: 1, press: 'Edit hosts', copy: [['Address', 'music-api.example.com']], ok: 'Device passes are on.', bad: 'Device passes are off for this address.', fix: 'Open client certificates' },
      { t: 'Block everyone else', d: 'Add this rule and set it to Block.', open: 'Open security rules', nav: ['Security', 'Security rules', 'Events'], hi: 1, press: 'Create rule', copy: [['Rule', 'http.host eq "music-api.example.com" and (not cf.tls_client_auth.cert_verified or cf.tls_client_auth.cert_revoked)']], ok: 'A stranger is blocked, and a test device gets through.', bad: 'A stranger got through. The rule is saved but not turned on.', fix: 'Open security rules' },
      { t: 'Turn on the safety settings', d: 'Set these four for your address.', open: 'Open settings', nav: ['SSL/TLS', 'Edge', 'Caching'], hi: 1, press: 'Save', copy: [['Oldest encryption allowed', 'TLS 1.3'], ['Always use HTTPS (HSTS)', 'On'], ['Caching', 'Bypass'], ['Sign-in limit', '20 tries in 10 seconds']], ok: 'All four are set.', bad: 'Older encryption is still allowed.', fix: 'Show the right value' },
      { t: 'Let your server manage device passes', d: 'Create a small key that can only add and remove device passes, and paste it here.', why: 'Your server needs it to cut off a lost device.', open: 'Open API tokens', nav: ['Profile', 'Sign-in', 'API tokens'], hi: 2, press: 'Create token', copy: [['Permission', 'Zone: SSL and Certificates, Edit']], input: 'Device pass key', secret: true, ok: 'It works, and it can’t do anything else.', bad: 'This key can do more than it needs to.', fix: 'Make a smaller key' }
    ] },
    { id: 'self', name: 'Your own rented server', line: 'Pangolin, frp or rathole. No outside company carries your traffic.', need: 'A small rented server and a domain name', time: 'About 30 minutes', steps: [
      { t: 'Install Pangolin on your rented server', d: 'Run this on the rented server and follow its questions.', open: 'Open the Pangolin guide', nav: ['Start', 'Install', 'Domain'], hi: 1, press: 'Copy command', copy: [['Your address there', 'pangolin.example.com']], ok: 'Pangolin answers.', bad: 'pangolin.example.com doesn’t answer yet. A new name can take a few minutes.', fix: 'Check again' },
      { t: 'Connect this server to it', d: 'Add a site in Pangolin, then paste its ID and key.', open: 'Open Pangolin', nav: ['Sites', 'Resources', 'Users'], hi: 0, press: 'Add site', input: 'Site ID and key', secret: true, ok: 'Your server is connected.', bad: 'The key doesn’t match that site.', fix: 'Paste the key again' },
      { t: 'Add your address', d: 'Add a resource with these two values.', open: 'Open resources', nav: ['Sites', 'Resources', 'Users'], hi: 1, press: 'Add resource', copy: [['Address', 'music-api.example.com'], ['Send it to', 'http://fluidmusic:8921']], ok: 'The address reaches this server.', bad: 'The address answers, but it isn’t this server.', fix: 'Show the right value' },
      { t: 'Turn on the gate', d: 'Add this rule so only your linked devices get through.', open: 'Open rules', nav: ['Resources', 'Rules', 'Login'], hi: 1, press: 'Add rule', copy: [['Header name', 'X-Fluid-Gate'], ['Action', 'Allow when it matches']], ok: 'A stranger is blocked, and a test device gets through.', bad: 'The test device was blocked too. The rule sits below the login rule.', fix: 'Show where it goes' }
    ] },
    { id: 'vpn', name: 'VPN', line: 'Tailscale, WireGuard or ZeroTier. No public address at all.', need: 'The VPN app on this server and on every device', time: 'About 10 minutes, then each device', steps: [
      { t: 'Turn on the VPN on this server', d: 'Install your VPN app here and sign in.', open: 'Open Tailscale', nav: ['Machines', 'Users', 'Settings'], hi: 0, press: 'Add device', ok: 'Found Tailscale on this server: 100.64.0.7', bad: 'No VPN found on this server.', fix: 'Type its address instead' },
      { t: 'Let the VPN reach FluidMusic', d: 'You run FluidMusic in Docker. Add this line under “ports”, then restart it.', why: 'It opens FluidMusic to your VPN only, not to the whole network.', copy: [['Line to add', '- "100.64.0.7:8920:8920"']], ok: 'FluidMusic answers on your VPN.', bad: 'Nothing answers on the VPN address. FluidMusic needs a restart.', fix: 'Show how to restart' }
    ] },
    { id: 'other', name: 'Another tunnel', line: 'Tailscale Funnel, ngrok or similar. Paste its address.', need: 'A tunnel that’s already running', time: 'About 2 minutes', steps: [
      { t: 'Paste your tunnel’s address', d: 'Point the tunnel at your server, then paste the https address it gives you.', copy: [['Point it at', 'http://fluidmusic:8921']], input: 'Tunnel address', ph: 'https://…', ok: 'The address reaches this server.', bad: 'The address answers, but it isn’t this server.', fix: 'Show the right value' }
    ] },
    { id: 'domain', name: 'Your own domain and proxy', tag: 'Advanced', line: 'Caddy, nginx or Traefik at home.', warn: 'This opens a door on your router and shows your home address to everyone.', need: 'A domain name and access to your router', time: 'About 30 minutes', steps: [
      { t: 'Point your domain at home', d: 'Add this record where you bought your domain.', nav: ['Domains', 'Records', 'Billing'], hi: 1, press: 'Add record', copy: [['Name', 'music-api.example.com'], ['Your home address', '203.0.113.24']], ok: 'The name points at your home.', bad: 'The name points somewhere else.', fix: 'Show the right value' },
      { t: 'Open port 443 on your router', d: 'Send it to the computer that runs FluidMusic.', why: 'This is the door your devices come in through. Anyone can knock on it.', nav: ['Status', 'Port forwarding', 'Wi-Fi'], hi: 1, press: 'Add', copy: [['Port', '443'], ['Send it to', '192.168.1.20']], ok: 'Your devices can get in from outside.', bad: 'Nothing answers from outside. Your internet company may block port 443.', fix: 'Use Cloudflare instead' },
      { t: 'Add this to Caddy', d: 'Paste it into your Caddyfile and reload.', copy: [['Caddyfile', 'music-api.example.com {\n  reverse_proxy fluidmusic:8921 {\n    flush_interval -1\n  }\n}']], ok: 'The address is secure and reaches this server.', bad: 'The security certificate isn’t ready yet. It can take a minute.', fix: 'Check again' }
    ] },
    { id: 'home', name: 'Home only', line: 'Nothing to set up. Away from home you can play what you downloaded.', need: 'Nothing', time: 'Done already' }
  ],
  trouble: [
    { q: 'It works at home but not away', a: 'The way in from outside is off or was never set up.', b: 'Test connection', go: 'test' },
    { q: 'It keeps asking me to sign in', a: 'Your session couldn’t renew. This device’s clock may be wrong, or it was removed.', b: 'Check this device', go: 'test' },
    { q: 'It says “This isn’t your server”', a: 'Something else answered at your address. FluidMusic stopped before sending anything.', b: 'See what answered', go: 'wrong' },
    { q: 'It says the gate blocked this device', a: 'This device’s pass ran out or was removed.', b: 'Get a new pass', go: 'gatefix' },
    { q: 'Uploads stop partway', a: 'The connection dropped. Uploads go in small pieces and carry on where they stopped.', b: 'Continue uploads', go: 'resume' },
    { q: 'Music stutters', a: 'Your home internet can’t send that much at once. Lower the quality when you’re away.', b: 'Use “Good” quality away from home', go: 'quality' },
    { q: 'I lost a device', a: 'Cut it off from any device you still have.', b: 'Choose the lost device', go: 'devices' },
    { q: 'I lost my recovery words', a: 'If you still have a linked device, make new ones now. The old ones stop working.', b: 'Make new words', go: 'words' },
    { q: 'I want to use a different provider', a: 'Set up the new one, then turn the old one off. You never need to link devices again.', b: 'Choose another way', go: 'methods' }
  ],
  words: ['amber', 'harbor', 'violin', 'tunnel', 'meadow', 'copper', 'lantern', 'orbit', 'pepper', 'glacier', 'saddle', 'velvet', 'thistle', 'marble', 'echo', 'cobalt', 'raven', 'juniper', 'sparrow', 'canvas', 'ripple', 'fable', 'quarry', 'willow']
};
