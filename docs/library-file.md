# The library file

FluidMusic keeps what it knows about each song in a file of its own, outside
the app's data, so it isn't lost when:

- the app is reinstalled, or its data is wiped,
- a song file is lost and later put back (copied from a backup or downloaded
  again, even under another name),
- the library database is rebuilt.

## What's in it

One JSON file, `fluidmusic-library.json`. For every song:

| Field | What it is |
| --- | --- |
| `id` | The song's id. Likes, playlists and listening history in the profiles refer to songs by it. |
| `fingerprint` | `sha256:` of the file's size, its first 64 KiB and its last 64 KiB. The same file has the same fingerprint wherever it is. |
| `folder`, `path` | The music folder the file was in, and its path inside it (with `/`). |
| `size`, `mtime_ns` | The file's size and modification time when the fingerprint was taken. |
| `title`, `artist`, `album`, `album_artist`, `track_no`, `disc_no`, `year`, `genre`, `duration_ms`, `codec` | The song's tags and length. |
| `artwork` | Where the cover comes from: `embedded`, or a picture's path inside the music folder, like `Artist/Album/cover.jpg`. |
| `cover_release` | The MusicBrainz release a cover was saved from, when it was. |
| `edits` | Tag edits made in FluidMusic, by field (`null` removes a field). |
| `added_at`, `seen_at` | When the song was first and last seen (Unix seconds). |
| `missing_since` | Set while the file can't be found. The song stays in the file. |
| `visual` | The background visual chosen for the song in Now playing (`Auto`, `Off`, `Waves`, `Bars`, `Pulse` or `Orbit`). Left out when the song follows the app's setting. |

The file also holds `hidden`, the files you hid from the library (each with
its `folder`, `path`, `title`, `artist` and `hidden_at`), so they stay hidden
after a reinstall, `library_id`, the id of the library that wrote it (the
apps key likes and playlists by it), and `saved_at`. It starts with
`"format": "fluidmusic-library"` and `"version": 1`; FluidMusic refuses a
file from a newer version rather than overwrite it.

`blocked` lists deleted songs you chose to keep from coming back, by title,
artist, length, source and fingerprint. Scans, downloads and added files leave
them out until you allow them again in Your Library › Hidden. A song you
deleted keeps only its `id` and `deleted_at` in `songs`, so a new
song never takes over its likes and playlists.

## Recently deleted

A deleted song can be put back for 30 days, in Your Library › Hidden. Its file
is moved to `.fluidmusic/deleted/` in the same music folder, next to an
`info.json` that says where it was and what was known about it (its `id` and
edits, as in `songs`). Putting it back gives it that `id` again, so it's back
in your likes and playlists. After 30 days, or when you delete it for good,
both are removed. Until then the file still takes up space.

On Android, songs that another app put on the phone go to Android's own bin
instead, which also keeps them for 30 days. Only that phone can put them back.

Likes, playlists and listening history are **not** in it: they stay
encrypted in the profiles (see [encryption.md](encryption.md)), and come back
with a profile backup or sync. The library file is what lets them find their
songs again.

A song's visual is chosen in Now playing (**Change visual**). On a server:
`GET /api/visuals` lists every song's choice by id, and
`PUT /api/tracks/{id}/visual` with `{"visual": "Pulse"}` (or `null`) sets
one (admins only).

## Where it is

By default it's in a hidden `.fluidmusic` folder inside your first music
folder that FluidMusic can write to:

```
Music/
  .fluidmusic/
    fluidmusic-library.json
  Harbor Lights/
    Salt/
      01 Low Tide.flac
```

Choose another folder, such as a synced folder, in **Settings › Library and
import › Library file**. FluidMusic then leaves a small
`.fluidmusic/library-location.json` in each music folder pointing at it, so a
reinstalled app finds it again. If none of your music folders can be written
to, the file is kept in the app's data until you choose a folder.

On a server, the same setting is in the API: `GET /api/library-file` and
`PUT /api/library-file` with `{"location": "/path"}` (or `null` for the
default place) and `{"add_to": "/music/folder"}`.

## How songs are found again

After every scan, FluidMusic compares the library with the library file:

1. A song whose file is where the library file says keeps its entry, which is
   updated.
2. A file the library file doesn't know at that place is matched to a song it
   does know (that isn't found elsewhere): first by fingerprint, then by the
   same path inside a music folder, then by its tags (title, artist, album,
   track and disc numbers, ignoring the ones you edited) and a length within
   two seconds.
3. A matched file gets the song's old id back, so likes and playlists work
   again, and any tag edits it's missing are written to it again. When the
   file can't be written (Android doesn't let apps change songs in shared
   folders like Music and Download), FluidMusic keeps the edits itself and
   shows the song with them.
4. A new song never takes the id of a song that's only missing.
5. A fresh install takes back the library id from the library file when it
   first finds music, so profiles from before still match.

## Adding songs

**Add songs** (in Settings › Library and import, and on an empty library)
copies song files into a music folder, filed by their tags:

```
Album artist/Album/01 Title.flac
Album artist/Album/2-01 Title.flac     (disc 2 of a multi-disc album)
Unknown artist/Unknown album/Title.mp3 (no tags)
```

Names are made safe for every system. A file that's already there is
recognised and not copied twice; another song with the same name gets
` (2)`. Songs go to the first music folder FluidMusic can write to, or the
one chosen under **Add songs to**. On a server: `POST /api/songs?name=File.flac`
with the file as the request body (admins only).
