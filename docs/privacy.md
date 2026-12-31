# Privacy

FluidMusic has no accounts with us, no analytics, no ads, no telemetry and
no crash reporting. The apps talk to the servers you add, and nothing else
unless you turn it on.

## What leaves your devices

| What | Where to | When |
|---|---|---|
| Requests for your music, likes, playlists | Your FluidMusic server | Always |
| Sync data without a server | The first of your devices to say yes to another, in its own library | End-to-end encrypted; your devices reach each other directly, on your network only |
| Sync data and backups | Your server (and its mirrors) | End-to-end encrypted; the server can't read them |
| Genre and artist names (at most 5 of each) | Openverse, through your server | Only for "New to you" and discovery shuffle; never in decoy mode |
| What you type in Search | YouTube, Spotify and SoundCloud, through your server | Only for the ones you turn on in Settings › Sources; never in decoy mode |
| The names of the artists you play most (at most 5) | Deezer, through your server, to find artists that sound like them | With YouTube on, at most daily, for recommendations and to rank searches. The ranking itself happens on your server |
| Suggested songs and covers | Openverse's hosts, through your server | When you play a suggestion |
| A song's title and artist, or what you type | MusicBrainz, iTunes, Deezer, TheAudioDB and LRCLIB (and Last.fm, Discogs or AcoustID when the server has their keys), through your server | Only when you tap Search in a song's Edit details; turn it off with `[lookups] metadata = false` |
| An artist's name, or what you type | MusicBrainz, Deezer, TheAudioDB, iTunes (and YouTube, when Services are on), through your server | Only when you tap Search in an artist's Edit artist; turn it off with `[lookups] metadata = false` |
| A song's title and artist, or what you type, and the address of the page it was downloaded from | LRCLIB, your lyrics plugins, and that page (YouTube or another site, for its description, captions and, on YouTube, the top comments), through your server | Only when you open Find lyrics; never in decoy mode; turn it off with `[lookups] lyrics = false` or Find lyrics online in Settings › Privacy |
| The names of the artists on your "New from artists you like" list | Deezer, through your server | Daily, or as often as you pick in Settings › Following, while YouTube, SoundCloud or Spotify is on; never in decoy mode; turn it off with `[lookups] external = false` |
| The artist and title of each new song found that way, or an artist's name when Deezer doesn't know them | YouTube, SoundCloud, Spotify and free music sites, the ones you turned on, through your server | The same |
| Which playlist you opened (its id) | YouTube Music, Spotify or SoundCloud, through your server | When you open a playlist that a search found, to list its songs; nothing is downloaded; never in decoy mode; turn it off with `[lookups] external = false` |
| A song's address on YouTube or SoundCloud | YouTube or SoundCloud, through your server | When you open Song info on a song from there, for its details; nothing is downloaded; never in decoy mode; turn it off with `[lookups] external = false` |
| An artist's name | Deezer, YouTube, SoundCloud, Spotify and free music sites, the ones you turned on, through your server | When you open an artist's page, for all their songs and, when none are in your library, their photo and releases; never in decoy mode; turn it off with `[lookups] external = false` |
| The artist and title of a song on that page | YouTube, SoundCloud and Spotify, the ones you turned on, through your server | When you play, save or open the info of a song there that you don't have; never in decoy mode; turn it off with `[lookups] external = false` |
| The artist and title of each song you download together that has no YouTube or SoundCloud page yet | YouTube, through your server (from the phone when the library is on it) | When you press Download all songs, or download songs you selected; one at a time as their turn comes; never in decoy mode |
| The name of the last song's artist, and of artists that sound like them | YouTube and Deezer, through your server | When the songs run out, to download a new one to play next, only with YouTube search and the YouTube downloader on; never in decoy mode; turn it off with Download a new song in Settings › Playback |
| A request for the speech model | huggingface.co, from your server | Once, the first time you use Listen to the song with whisper.cpp; the song itself never leaves your server |
| The tunnel, address and passes it makes for you | Cloudflare, from your server | Only if you set up Cloudflare under "Connect away from home". Everything linked devices send through it is encrypted for your server. If the server has no `cloudflared`, it downloads it from GitHub and checks daily for a newer one |

Every discovery lookup is listed in Settings › Privacy. Turn discovery off
there, or on the server with `[discovery] enabled = false`. With
`tor.socks_proxy` set, the server makes these lookups over Tor.

## What the server keeps

Your library database, tokens (hashed), the list of linked devices, encrypted
sync data, encrypted backups, and the "Play on" players list (which devices
are open and what they're playing). File paths on the server are never sent
to the apps.

## Profiles on a device

Profile data is encrypted on the device, and tied to it where it has secure
storage. See [encryption.md](encryption.md).
