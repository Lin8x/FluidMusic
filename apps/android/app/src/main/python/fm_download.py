"""Runs yt-dlp on the phone, for Add music › From a link (Downloader.kt).

yt-dlp isn't part of the app: Downloader.kt fetches its zipimport release
file, checks it against the release's SHA2-256SUMS, and passes its path here.
Nothing is converted (there's no ffmpeg on the phone): songs come as M4A,
and for videos the picture and the sound are fetched separately and joined
by Android's MediaMuxer.
"""

import json
import sys


def _load(tool):
    if tool not in sys.path:
        sys.path.insert(0, tool)
    import yt_dlp  # noqa: E402

    return yt_dlp


class _Quiet:
    def debug(self, msg):
        pass

    def info(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        pass


def _fetch(yt_dlp, url, fmt, out, cache, progress, base, share):
    """Downloads one format into `out`; returns yt-dlp's info for it."""

    def hook(d):
        if d.get("status") != "downloading":
            return
        total = d.get("total_bytes") or d.get("total_bytes_estimate")
        if total:
            progress.accept(base + share * 100.0 * d.get("downloaded_bytes", 0) / total)

    opts = {
        "format": fmt,
        "outtmpl": out,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "logger": _Quiet(),
        "cachedir": cache,
        "updatetime": False,
        "progress_hooks": [hook],
        "max_filesize": 4 * 1024 * 1024 * 1024,
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=True)
        if info.get("_type") == "playlist":
            entries = [e for e in info.get("entries") or [] if e]
            if not entries:
                raise ValueError("that link has nothing to download")
            info = entries[0]
        files = info.get("requested_downloads") or []
        path = files[0].get("filepath") if files else info.get("filepath")
        return info, path


def run(tool, url, out_dir, video, cache, progress):
    """Downloads `url` and returns JSON: the file(s) and the song's details.

    For a video, "audio" is set when the sound came separately and has to be
    joined to "file".
    """
    yt_dlp = _load(tool)
    audio = None
    if not video:
        info, path = _fetch(
            yt_dlp,
            url,
            "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio[ext=mp3]/best[ext=mp4]",
            out_dir + "/song.%(ext)s",
            cache,
            progress,
            0.0,
            1.0,
        )
    else:
        try:
            info, path = _fetch(
                yt_dlp,
                url,
                "bv*[ext=mp4][vcodec^=avc1][height<=1080]/bv*[ext=mp4][height<=1080]",
                out_dir + "/video.%(ext)s",
                cache,
                progress,
                0.0,
                0.8,
            )
            _, audio = _fetch(
                yt_dlp, url, "ba[ext=m4a]", out_dir + "/audio.%(ext)s", cache, progress, 80.0, 0.2
            )
        except Exception:
            # No separate picture and sound: a file that has both (360p).
            audio = None
            info, path = _fetch(
                yt_dlp, url, "b[ext=mp4]", out_dir + "/video.%(ext)s", cache, progress, 0.0, 1.0
            )
    keep = ("title", "track", "artist", "creator", "uploader", "album", "genre", "webpage_url", "extractor_key")
    out = {k: info.get(k) for k in keep}
    out["file"] = path
    out["audio"] = audio
    out["info"] = details(info)
    return json.dumps(out)


# What the library keeps about a song (server/src/source.rs, SourceInfo).
DETAILS = (
    "webpage_url", "extractor_key", "id", "title", "track", "artist", "artists", "creator", "creators",
    "album", "album_artist", "genre", "genres", "track_number", "disc_number", "channel", "uploader",
    "release_year", "release_date", "upload_date", "thumbnail",
)


def details(info):
    """The song's details from yt-dlp's info, for the library: who made it,
    when, and pictures that could be its cover (JPEG and PNG only, the
    biggest few, so it stays short)."""
    out = {k: info.get(k) for k in DETAILS if info.get(k) is not None}
    thumbs = []
    for t in info.get("thumbnails") or []:
        url = (t.get("url") or "").split("?")[0].lower()
        if url.startswith("https://") and url.endswith((".jpg", ".jpeg", ".png")):
            thumbs.append({k: t.get(k) for k in ("url", "width", "height", "preference")})
    thumbs.sort(key=lambda t: (t.get("preference") or 0, (t.get("width") or 0) * (t.get("height") or 0)), reverse=True)
    out["thumbnails"] = thumbs[:6]
    return out


def version(tool):
    """The version of the yt-dlp at `tool`."""
    yt_dlp = _load(tool)
    from yt_dlp.version import __version__

    return __version__
