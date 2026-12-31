# Changelog

Every notable change, by version. Written by git-cliff from the commit messages.
## [0.38.0] - 2026-12-31

### Added
- After choosing a file with your playlists, bring everything with one button, or choose what to bring: leave out playlists or songs, keep a time period, put the newest or oldest first, set a maximum for each playlist, or set a size limit for everything. On the desktop app, web, Android, iPhone and iPad. Update your server too (#134)
- A playlist you brought over lists every song that wasn't found under Not found, with a search and sorting, and you can find or remove each one, try all of them again, or remove them all. On the desktop app, web, Android, iPhone and iPad (#134)
- Stop bringing a playlist over or downloading songs, and continue later where it stopped, also after closing the app or restarting the server. Or cancel the rest and keep what you have. On the desktop app, web, Android, iPhone and iPad. Update your server too (#134)
- A Downloads page lists every song still to come and the ones that didn't download. Search it, take a song out, or try the failed ones again. On the desktop app, web, Android, iPhone and iPad. Update your server too (#134)
- Download all the songs of a playlist you brought over from another app with one button (#134)
- Search inside an album, a playlist and Liked songs. The search stays in view while you scroll. On the desktop app, web, Android, iPhone and iPad (#136)

### Fixed
- Open Exportify, and every other link to a website, opens your browser from the desktop app (#133)
- An album made from a playlist shows each song's own cover in its list. On the desktop app, web, Android, iPhone and iPad. Update your server too (#132)
## [0.37.0] - 2026-12-31

### Added
- Download everything by an artist with one button, in Search and on the artist's page. It says how many songs there are first, skips the ones you have, and can leave out remixes and live versions. On the desktop app, web, Android, iPhone and iPad. Update your server too (#129)
- Select several songs in Search or on an artist's page and download them together. Your Library can stop all downloads at once (#129)
- Bring your playlists over from Spotify, SoundCloud, YouTube and YouTube Music with a link or a file. On the desktop app, web, Android, iPhone and iPad. Update your server too (#130)

### Changed
- The first start is one screen with one button, Start listening, instead of a tour and setup. An empty Home has a big button that leads to music (#127)
- Syncing is explained in simpler words (#130)
## [0.36.0] - 2026-12-31

### Added
- Computers, phones and tablets on the same network find each other and sync, without a server or a token. Open Settings › Sync on both, pick the other one, and check that both show the same six digits. On the desktop app, Android, iPhone and iPad (#122)
- Settings › Server has a guide to use FluidMusic away from home: an easy Cloudflare setup, or a rented server, a VPN, another tunnel or your own domain. On the desktop app, web, Android, iPhone, iPad and the command line. Update your server too (#120)
- Link a phone or tablet by scanning a QR code (#123)
- 24 recovery words bring your likes, playlists, history and settings back from your server if you lose every device. Make them in Settings › Sync (#125)
- Sign in to the web page with a password and a code from an authenticator app. Away from home, it asks again before something risky. Tokens keep working (#126)
- Your devices tell you about risky things another one did away from home, like deleting songs (#124)
- A server can get a new key with `fluidmusic-server new-key`, and linked devices follow by themselves (#124)

### Changed
- A profile with a PIN or password asks for it again after 5 minutes away from the app. Change the time, or turn it off, in Settings (#124)
- The key of a newly linked phone or tablet is made in its secure hardware, where there is one, and can't be copied out (#123)
- Removing a device also changes the sync key it had (#123)

### Fixed
- On Android 17, the app asks for permission to use your home network, so it can find your server and other devices (#122)
- Servers in Docker, or behind a router that drops announcements, are found on your network too, and an address that only Docker uses is no longer picked (#122)
## [0.35.0] - 2026-12-30

### Added
- Link a computer, phone, tablet or TV to your server with an address and a code instead of a token. Each device gets its own key, and everything between it and your server is encrypted, so a tunnel or proxy can't read it. On the desktop app, Android, iPhone and iPad. Devices signed in with a token keep working, and can switch at home with Settings › Server › Upgrade security. Update your server too (#115)
- Settings › Server lists your linked devices. Rename one, or cut off a lost one, with 7 days to undo it. Linked apps also have Test connection and Never use a public address, and ask you to confirm it's you before something risky, like deleting songs (#115)
- A second server can be linked to your main one with a code, and keeps a copy of its backups and sync data over an encrypted connection (#106)
- Convert a playlist into an album, with undo. Songs you add later from the same YouTube or SoundCloud playlist join that album instead of making new ones. On the desktop app, web, Android, iPhone and iPad. Update your server too (#114)
- The server can open a second, separate address for a tunnel or proxy (`remote_bind`). Strangers there learn nothing about it: no name, no version and no web page unless you turn that on. Setups you have now keep working (#106)
## [0.34.0] - 2026-12-29

### Added
- Download a whole playlist from YouTube or SoundCloud with one button, in Search or on the playlist's page. The songs become a playlist in your library with the same name and order, filling in as they arrive, up to 500 songs. On the desktop app, web, Android, iPhone and iPad. Update your server too (#112)
- Instrumentals are labelled in song lists, and you can show only instrumentals or leave them out. On the desktop app, web, Android, iPhone and iPad (#111)
## [0.33.0] - 2026-12-29

### Added
- Open a playlist you found on YouTube, Spotify or SoundCloud to see its songs. YouTube's play from the one you press, on through the list, and you can save any of them or the whole playlist. On the desktop app, web, Android, iPhone and iPad. Update your server too (#108)

### Changed
- The app opens at once with your library as you last saw it, and refreshes it in the background, so your profile, settings and other pages work while it loads or when you're offline (#109)

### Fixed
- Going back to a search, or returning to Search from another page, shows it as you left it instead of starting over (#108)
## [0.32.0] - 2026-12-28

### Added
- Save a song you're playing or looking at when it isn't in your library: from the player, Now playing, Song info, song lists or the song's menu, with its progress on the button. On the desktop app, web, Android, iPhone and iPad (#104)
- Search playlists on YouTube, Spotify and SoundCloud on Android, iPhone and iPad too, and choose Playlists under "Search in" on every app to see only playlists. Update your server too (#105)
- With Crossfade on, pressing a song, Next or Back blends into the new song instead of cutting to it (#102)

### Fixed
- On Android, pressing a song's title no longer opens the artist (#103)
## [0.31.0] - 2026-12-26

### Added
- On Android, choose where music plays from Now playing: the phone's speaker, its earpiece, plugged-in headphones or a connected Bluetooth device. The button shows where it's playing now (#99)

### Fixed
- Rewind is easier to read and quicker. Words no longer sit on top of the moving picture, long names fit, the show takes about a minute and a half, and a button counts down to the next scene so you can see it's still going. To get it in the web app, update your server too (#98)
## [0.30.0] - 2026-12-26

### Added
- A new Rewind: a two minute animated show of your year. Every scene plays a clip of the song it's about and moves to the beat, you guess your most played song, and at the end you can save a picture or make a playlist of your top songs. On the desktop app, web, Android, iPhone and iPad. To get it in the web app, update your server too (#95, #96)
## [0.29.0] - 2026-12-26

### Added
- Every song by an artist on their page, newest first. Sort it, find words in it, show only songs you have or don't, hide remixes and live recordings, and play or save any song. On the desktop app, web, Android, iPhone and iPad. Update your server too (#91)
- Undo deleting and hiding songs. Hiding asks first, like deleting, and deleted songs stay in Your Library › Hidden for 30 days, where you can restore them with their likes and playlists. Deleting a playlist asks first on phones too, and can be undone. Update your server too (#92)
- Delete an artist and all their songs. Update your server too (#89)

### Fixed
- YouTube previews play with the library on your phone, and a song that can't play says why (#90)
## [0.28.0] - 2026-12-25

### Added
- Merge artists: a button on every artist page, also ones you have no songs by, to combine the same artist under another name or from another platform, whatever the names. On the desktop app, web, Android, iPhone and iPad. Update your server too (#85)
- Delete songs for good, so they don't come back on the next scan. Update your server too (#87)
- Song info for songs online, with the full name, before you play or save them. For YouTube and SoundCloud songs, update your server too (#86)

### Changed
- Back always goes to the previous song, and Next always plays one (#84)
## [0.27.0] - 2026-12-24

### Added
- Every artist has a page, also ones you have no songs by: their photo, songs to play or save, and their albums and singles. Pressing an artist's name on a song or album opens it instead of playing the song. Update your server too (#82)
## [0.26.0] - 2026-12-24

### Added
- A new 3D record icon, with five more to choose from in Settings › Appearance: dark, light, minimal, ocean and sunset (#77)
- YouTube songs and videos play in the normal player, with Download song and Download video beside them. Your server downloads the sound first, so the first play takes a few seconds (#79)
- Lyrics can be timed to the song automatically, and YouTube comments are checked for lyrics when the description has none (#81)

### Changed
- Settings icons, profile pictures without a photo and the empty library have the same 3D look, with one color for each settings section (#77)
- YouTube search is on by default (#79)

### Fixed
- Pictures show on new releases, artists, stations and podcasts. Update your server too (#78)
- Lyrics found online while a song plays are kept after a restart (#81)
## [0.25.0] - 2026-12-24

### Added
- New from artists you like: real new releases on Home, with your own list of artists (#70)
- More of an artist's songs on their page, in the same rows as yours (#71)
- Search finds songs and artists despite typos and half-typed names, and ranks popular songs and artists you like higher (#72)

### Fixed
- On phone-sized screens a song's menu opens as a sheet at the bottom (#69)
- **desktop:** Small windows: Add music's + is centered, song menus fit, and visuals stay off the words (#67)
## [0.24.1] - 2026-12-23

### Fixed
- **desktop:** The profile window and Play on close when you click anywhere else, and so do song menus, the sort menu and song info (#66)
## [0.24.0] - 2026-12-23

### Added
- Recent searches in the search box, and the full search history in Settings › Privacy, which you can clear (#62)

### Changed
- Search has no "Best match" card any more: the closest songs come first in each list, your own copy before online ones (#62)

### Fixed
- **desktop:** A song's three-dot menu opens beside its button and is never cut off (#63)
- YouTube previews play: they wait for the stream to open, and say why when one can't (#64)
## [0.23.0] - 2026-12-23

### Added
- Lyrics under the cover on Now playing: scroll down to follow them, or open them in full (#58)
- Visuals that draw the instruments heard in each song, and colors from its cover (#60)
- A song with several artists is listed under each of them; the first scan after updating reads every song again (#59)

### Fixed
- Now playing in narrow windows: the seek bar was missing and the lyrics button was cut off (#58)
## [0.22.0] - 2026-12-23

### Added
- Layouts adapt to the window's width and height: phone layout in narrow windows, a side rail on medium and short ones, readable width on very wide ones (#53)
- Every song in Your Library, with download progress and a menu on each (#54)
## [0.21.0] - 2026-12-18

### Added
- Recommend songs from YouTube on Home (#44)
- Merge artists that come in under two names, and edit an artist's details (#48)
- Search: find playlists, better YouTube artist results, smooth results (#46)
- **desktop:** Match Home shelves and rebuild Rewind with animations (#47)

### Fixed
- Stream YouTube videos to watch them, and keep podcasts playing (#45)
## [0.20.0] - 2026-12-18

### Added
- No duplicate downloads, artist search for new songs, follow artists, playlists, autoplay (#43)
## [0.19.0] - 2026-12-18

### Added
- Add songs from an artist's page, search in artists, more search filters (#40)
- Find, listen for and write lyrics (#41)
## [0.18.1] - 2026-12-18

### Fixed
- **android:** Metadata edits show everywhere, covers update, Next never sticks (#38)
## [0.18.0] - 2026-12-18

### Added
- Remember where songs came from, full YouTube/SoundCloud details, pick metadata field by field (#33)

### Fixed
- YouTube downloads on desktop (JS runtime for yt-dlp, AppImage env) (#34)

### Maintenance
- **scripts:** Trim local build output after checks and releases
## [0.17.0] - 2026-12-16

### Added
- Simpler song menu, Hidden and All songs in Library, podcast Browse, best-match search (#28)
- One Sources page instead of Services and Plugins (#29)
- Download songs and videos with yt-dlp (fetched on demand) (#30)
## [0.16.0] - 2026-12-14

### Added
- The rest of the mockup (Rewind, Apple parity, plugins) (#24)
- **apps:** Free Music Archive, SoundCloud free downloads and Nextcloud in Services

### Maintenance
- Keep cargo fmt from reading a rustfmt.toml above the repo (#25)
## [0.15.0] - 2026-12-14

### Added
- **android:** Services, Song info, and working radio on the phone's own library (#22)
## [0.14.3] - 2026-12-13

### Fixed
- **ci:** Install only GStreamer plugin packages for the Linux release build
## [0.14.2] - 2026-12-13

### Fixed
- **linux:** Bundle GStreamer plugins in the AppImage so playing music no longer closes the app
## [0.14.1] - 2026-12-13

### Added
- **icons:** New app icon, a vinyl record with a note, plus iOS dark and tinted icons
## [0.14.0] - 2026-12-13

### Added
- **home:** Shelves fill one row instead of scrolling sideways, one song of an album shows as a song, Your songs with hearts, Music from your top artists, New releases from an artist you play, weekday drops, and artist mixes from the first song
- **desktop:** Full-screen Add music with services and reasons, one search across library, radio and free music with kind chips and filters, and a banner that tells no internet apart from a server that's down
- **updates:** A dialog asks once per new version, Update downloads, checks and installs in one go, then Restart now; Settings keeps just Check automatically and Beta versions
- **library:** What is this? on every song's menu: mark a file as a podcast, audiobook, voice memo or sound and it stays out of your music, listed in Settings › Library to change back
- **android:** Updates ask once per new version in a dialog, Update downloads, checks and installs in one go; Settings keeps Check automatically and Beta versions
- **android:** Search covers library, radio and free music with kind chips and a Filters panel; radio genres wrap instead of scrolling sideways
- **android:** Full-screen Add music with services and reasons, + next to the greeting, a banner that tells no internet apart from a server that's down, and What is this? on every song's menu

### Fixed
- **home:** One song is one small tile like in a big library, and on phones the profile picture sits in the Home header only, scrolling with it
## [0.13.0] - 2026-12-12

### Added
- **icon:** A white eighth note on the gradient replaces the droplet, on web, desktop, iOS, Android and Android TV
## [0.12.1] - 2026-12-12

### Fixed
- **android:** The profile picture shows only on the main tabs, and Now playing fills the screen with its own close button

### Documentation
- **mockup:** No sideways scrolling anywhere: shelves are grids that fill one row (desktop) or two (phone), chips wrap
- **mockup:** Add music scales to 100 services: a sources summary with a searchable chooser, and services capped with find and show all
- **mockup:** Every list that can grow shows a few, with Find and Show all, and a Scale switch to try 100s of everything
- **mockup:** Search results say what they are (song and length, album or EP and its songs, video, episode), with Add album / Buy EP
- **mockup:** Updates work like FluidMessages: one Check automatically switch, a dialog that asks once per version, and Update downloads, checks and installs in one tap
- **mockup:** One search across library, radio, services and plugins, with filters for kind, source, keeping, quality, length, year, genre, license and leave-out; YouTube, Spotify and SoundCloud search plugins; a settings page for every service and plugin
- **mockup:** No internet is noticed on its own and kept apart from Offline mode: library still plays when the server is on the same Wi-Fi, online parts step aside and come back by themselves
- **mockup:** Drop the YouTube and Spotify search plugins
- **mockup:** YouTube, Spotify and SoundCloud search are back and work like Playlist links: public pages, no keys or accounts; Spotify results play your own or a free copy
## [0.12.0] - 2026-12-11

### Added
- **visuals:** Follow the music for real, with a Reacts to music setting (Steady, A little, A lot, Max)

### Documentation
- **mockup:** Round 6 draft; undo "every song is an album"
- **mockup:** Choose 0, 1, 5 songs or the full library to try Home with
- **mockup:** Library size switch in the prototype's top bar, not inside the app
- **mockup:** Switches for library, services and history; Home only shows what you really have
- **mockup:** Network and radio edge cases (offline, server down, radio down, radio off)
- **mockup:** Spotify-style placement, Your Library in the sidebar, chips and tiles on top
- **mockup:** Add music from everywhere, with choices greyed out when a service isn't available
- **mockup:** Add music opens a full-screen page with every option, greyed out with the reason when unavailable
- **mockup:** Tell a main server outage apart from all servers down, and show each server's status
- **mockup:** Phone Home header gets the greeting back, with Add music and the avatar on the right
- **mockup:** Songs on Home, new releases from your artists, music from your top artists, weekday drops, and hearts on phone song rows
- **mockup:** Server status that scales, Liked songs and mixes from 1 song, and a way to say what a file is
- **mockup:** Search every service and source plugin from Add music, with a Plugins switch to try examples and broken plugins
- **mockup:** Add music is built around services: one search bar, your device, and every service to use or connect
## [0.11.0] - 2026-12-11

### Added
- Every song shows up as an album, and stronger accent colours
## [0.10.0] - 2026-12-11

### Added
- Home and Your Library grow with your music (#13)
## [0.9.0] - 2026-12-11

### Added
- Find every song in your folders, edit song details with an online lookup, and hide files (#12)
## [0.8.0] - 2026-12-11

### Added
- Visuals move with each song's own sound and beat, and each song can keep its own visual (#11)

### Documentation
- Keep the older versions in the changelog
## [0.7.0] - 2026-12-11

### Added
- **android:** Search free music sites and download songs into your library (#10)
## [0.6.0] - 2026-12-11

### Added
- Keep what the library knows about each song in a library file, and add songs into your music folder (#9)
## [0.5.2] - 2026-12-11

### Added
- **profiles:** Crop and zoom a profile photo before using it (#8)
- Ask for music access during setup and always show where your music comes from (#7)
## [0.5.1] - 2026-12-10

### Added
- **android:** Open Settings from your profile picture on phones

### Fixed
- **release:** Publish without waiting for the container image
- **release:** Option to publish without macOS and iOS
- **release:** Re-running an older tag doesn't make it the latest release
## [0.5.0] - 2026-12-10

### Added
- Cleaner app icon; Android icon fills the launcher shape
## [0.4.0] - 2026-12-10

### Added
- **web:** Settings laid out like system settings, with grouped sections and search
- **ios:** Settings laid out like iOS Settings, with icons and groups
- **android:** Settings as a grouped list you open sections from

### Fixed
- **desktop:** Keep the desktop shell's Cargo.lock in step with the version
## [0.3.0] - 2026-12-08

### Added
- New app icon on every platform
- **web:** Cinematic first-run intro
- **android:** Cinematic first-run intro, on phones, tablets and TV
- **ios:** Cinematic first-run intro
- **web:** Twelve intro scenes, one for each big feature
- **android:** Twelve intro scenes, one for each big feature
- **ios:** Twelve intro scenes, one for each big feature
- Clear Back and Next buttons in the intro
- Intro buttons at the corners, "Take the tour" to start, TV focus ring

### Fixed
- **server:** Explain unreadable folders instead of "internal error"
- Intro scenes wait for you, and Next on the last one finishes
## [0.2.0] - 2026-12-07

### Added
- **server:** Lyrics, internet radio and podcasts through the server; ReplayGain
- **server:** Music folders from the apps, folder watching, tag editing, MusicBrainz, covers, LAN announce
- **server:** Backup destinations (folder/USB, S3, WebDAV, SFTP) with schedules and retention; restore command
- **server:** Instant Play on state (long-poll on rev); document the new API
- Import playlists and likes from other services' exports; ListenBrainz relay
- Music videos found next to your music, linked to their songs
- **desktop:** Find FluidMusic servers on the local network
- **server:** Internet Archive as a second discovery source
- **web:** Crossfade, gapless, ReplayGain, podcast speed, live visualisers, lyrics, Radio and Podcasts
- **ios:** Radio, Podcasts, lyrics, crossfade/gapless/ReplayGain, visualisers, admin screens, import, LAN servers, instant Play on, Face ID
- **desktop:** A library on this computer, no server needed
- Every app gets its own library; history, Rewind, privacy tools, admin screens, imports, videos
- **android:** Radio, Podcasts, lyrics, crossfade/gapless/ReplayGain, visualisers, admin screens, import, LAN servers, instant Play on, fingerprint unlock
- **android:** Use music on this device, no server needed
- **ios:** Use music on this device, no server needed
- **desktop:** Use music on this computer, no server needed
- **web:** Music on this device with no server, right in the browser
- **android:** Save backups to a file and restore from one, no server needed
- **ios:** Save backups to a file and restore from one, no server needed
- **web:** Pick a sync server when your music lives on this device
- **android:** Pick a sync server when your music lives on this device
- **ios:** Pick a sync server when your music lives on this device
- **web:** Download albums and playlists to listen offline
- **android:** Download albums and playlists to listen offline
- **ios:** Download albums and playlists to listen offline
- **android:** Pick a profile picture on TV from built-in pictures

### Fixed
- **ios:** Build the Rust library for iOS 17, the app's deployment target

### Documentation
- Self-hosting covers music folders, watching, discovery on the network, lookups and backup copies
## [0.1.0] - 2026-12-06

### Added
- **vault:** 256 MiB Argon2id keys, lighter on TV and low-memory devices; app IDs io.github.lin8x.fluidmusic
- **updates:** Verify release downloads in shared Rust code; one VERSION file
- **updates:** In-app updates on desktop and the web, offline PWA, i18n framework
- **updates:** Android and iOS updates, server health, metrics, rate limits and Docker self-update

### Fixed
- **docker:** Copy every workspace crate so the server image builds
- **ci:** The Docker build gets the updater key file; the iOS Rust build finds its library on macOS
- **ios:** Run the address test on the main actor; README roadmap reflects the release work
- **ci:** Pin cosign-installer to v4.1.4 (it has no v4 tag)

### Documentation
- Restructure the README to the project standard; add guides and repo files
- Install, update and verify every platform; Linux packages recommend GStreamer codecs

### Maintenance
- **scripts:** Add setup, doctor, dev, lint, format, test, build, clean, status and mockup-status
- Lint, test and build every app on every push, including iOS on macOS
- **release:** Packaging, installers, keys and release scripts
- **release:** Build, sign and publish every platform from a version tag; fix the first iOS compile error
- **release:** Add the Release workflow; fix the first iOS compile error
- **packaging:** Nix flake and an RPM spec for COPR and OBS
- **release:** A dry-run mode that builds every platform without keys and publishes nothing
