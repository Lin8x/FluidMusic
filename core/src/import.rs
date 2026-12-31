//! Importing playlists and likes from other services' exports, matched
//! against your own library. Nothing is fetched: people export their data
//! from the service (Spotify's account data, Exportify, Apple Music's
//! Library.xml, YouTube Music via Google Takeout, Tidal or Deezer through a
//! CSV tool such as TuneMyMusic, or any M3U/XSPF playlist) and the app reads
//! the file.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::db::TrackRow;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Item {
    pub title: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    /// The song's page online, when the export or link has it (YouTube).
    #[serde(default)]
    pub url: Option<String>,
    /// How long it is, in milliseconds, when known.
    #[serde(default)]
    pub ms: Option<u64>,
    /// The day it was added to the playlist (2024-05-31), when the export has it.
    #[serde(default)]
    pub added: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImportedPlaylist {
    pub name: String,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Imported {
    /// What the file looked like: "Spotify", "CSV", "Apple Music", "M3U", "XSPF".
    pub format: String,
    pub playlists: Vec<ImportedPlaylist>,
    /// Liked or saved songs.
    pub likes: Vec<Item>,
}

const MAX_ITEMS: usize = 50_000;

/// Puts together what was read from the files of one export (a zip from
/// Exportify, Google Takeout or Spotify). Files without songs are skipped.
pub fn parse_all(files: &[(String, String)]) -> Result<Imported, String> {
    let mut out = Imported::default();
    let mut last = None;
    for (name, text) in files {
        match parse(name, text) {
            Ok(i) => {
                if out.format.is_empty() {
                    out.format = i.format;
                }
                out.playlists.extend(i.playlists);
                out.likes.extend(i.likes);
            }
            Err(e) => last = Some(e),
        }
    }
    let count: usize = out.likes.len() + out.playlists.iter().map(|p| p.items.len()).sum::<usize>();
    if count == 0 {
        return Err(last.unwrap_or_else(|| "there are no playlists in this file".into()));
    }
    if count > MAX_ITEMS {
        return Err(format!("this file has more than {MAX_ITEMS} songs"));
    }
    Ok(out)
}

/// Reads an export file. `name` is the file name, used for a playlist's name
/// when the file has none.
pub fn parse(name: &str, text: &str) -> Result<Imported, String> {
    let t = text.trim_start_matches('\u{feff}').trim_start();
    let stem = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(name)
        .rsplit_once('.')
        .map_or(name, |(s, _)| s)
        .to_owned();
    let out = if t.starts_with('{') || t.starts_with('[') {
        spotify(t)?
    } else if t.starts_with("<?xml") || t.starts_with('<') {
        if t.contains("<plist") {
            apple(t)?
        } else if t.contains("<playlist") && t.contains("xspf") {
            xspf(t, &stem)?
        } else {
            return Err("this XML file isn't an Apple Music library or an XSPF playlist".into());
        }
    } else if t.starts_with("#EXTM3U")
        || name.to_lowercase().ends_with(".m3u")
        || name.to_lowercase().ends_with(".m3u8")
    {
        m3u(t, &stem)
    } else {
        csv(t, &stem)?
    };
    let count: usize = out.likes.len() + out.playlists.iter().map(|p| p.items.len()).sum::<usize>();
    if count == 0 {
        return Err("no songs found in this file".into());
    }
    if count > MAX_ITEMS {
        return Err(format!("this file has more than {MAX_ITEMS} songs"));
    }
    Ok(out)
}

fn item(title: Option<&str>, artist: Option<&str>, album: Option<&str>) -> Option<Item> {
    let title = title?.trim();
    if title.is_empty() {
        return None;
    }
    let s = |v: Option<&str>| v.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    Some(Item {
        title: title.to_owned(),
        artist: s(artist),
        album: s(album),
        ..Item::default()
    })
}

/// The day in a date like "2024-05-31T10:20:30Z" or "2024-05-31".
fn day(v: Option<&str>) -> Option<String> {
    let d = v?.trim().get(..10)?;
    let right = d.bytes().enumerate().all(|(i, b)| match i {
        4 | 7 => b == b'-',
        _ => b.is_ascii_digit(),
    });
    // Exports write 1970 when they don't know.
    (right && d > "1971").then(|| d.to_owned())
}

/// A YouTube video's page, when `id` is a video's id.
fn youtube_page(id: &str) -> Option<String> {
    let id = id.trim();
    (id.len() == 11
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
    .then(|| format!("https://www.youtube.com/watch?v={id}"))
}

// ---------- Spotify (account data download) ----------

fn spotify(t: &str) -> Result<Imported, String> {
    let v: serde_json::Value =
        serde_json::from_str(t).map_err(|e| format!("not valid JSON: {e}"))?;
    let mut out = Imported {
        format: "Spotify".into(),
        ..Default::default()
    };
    // Playlist1.json: {"playlists":[{"name", "items":[{"track":{"trackName","artistName","albumName"}}]}]}
    if let Some(pls) = v.get("playlists").and_then(|p| p.as_array()) {
        for p in pls {
            let items = p
                .get("items")
                .and_then(|i| i.as_array())
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|i| {
                            let tr = i.get("track")?;
                            let it = item(
                                tr.get("trackName")?.as_str(),
                                tr.get("artistName").and_then(|a| a.as_str()),
                                tr.get("albumName").and_then(|a| a.as_str()),
                            )?;
                            Some(Item {
                                added: day(i.get("addedDate").and_then(|d| d.as_str())),
                                ..it
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            out.playlists.push(ImportedPlaylist {
                name: p
                    .get("name")
                    .and_then(|n| n.as_str())
                    .unwrap_or("Imported playlist")
                    .trim()
                    .to_owned(),
                items,
            });
        }
    }
    // YourLibrary.json: {"tracks":[{"artist","album","track"}]}
    if let Some(tracks) = v.get("tracks").and_then(|t| t.as_array()) {
        out.likes = tracks
            .iter()
            .filter_map(|tr| {
                item(
                    tr.get("track")?.as_str(),
                    tr.get("artist").and_then(|a| a.as_str()),
                    tr.get("album").and_then(|a| a.as_str()),
                )
            })
            .collect();
    }
    if out.playlists.is_empty() && out.likes.is_empty() {
        return Err("this JSON isn't a Spotify playlist or library export".into());
    }
    Ok(out)
}

// ---------- CSV (Exportify, TuneMyMusic, YouTube Music takeout, ...) ----------

/// Splits CSV into rows (quotes, doubled quotes and newlines inside quotes).
pub fn csv_rows(t: &str) -> Vec<Vec<String>> {
    let sep = {
        let first = t.lines().next().unwrap_or("");
        if first.matches(';').count() > first.matches(',').count() {
            ';'
        } else if first.contains('\t') && !first.contains(',') {
            '\t'
        } else {
            ','
        }
    };
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = t.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            c if c == sep && !quoted => row.push(std::mem::take(&mut field)),
            '\r' if !quoted => {}
            '\n' if !quoted => {
                row.push(std::mem::take(&mut field));
                if row.iter().any(|f| !f.trim().is_empty()) {
                    rows.push(std::mem::take(&mut row));
                }
                row.clear();
            }
            c => field.push(c),
        }
    }
    row.push(field);
    if row.iter().any(|f| !f.trim().is_empty()) {
        rows.push(row);
    }
    rows
}

/// Exportify names its files "road_trip_songs": "Road trip songs".
fn file_title(stem: &str) -> String {
    if !stem.contains('_') || stem.contains(' ') {
        return stem.to_owned();
    }
    let s = stem.replace('_', " ");
    let mut c = s.trim().chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

fn csv(t: &str, stem: &str) -> Result<Imported, String> {
    let rows = csv_rows(t);
    let header: Vec<String> = rows
        .first()
        .ok_or("the file is empty")?
        .iter()
        .map(|h| h.trim().to_lowercase())
        .collect();
    // Names in order of preference: an exact header first, then one that starts with it.
    let find = |names: &[&str]| {
        names
            .iter()
            .find_map(|n| header.iter().position(|h| h == n))
            .or_else(|| {
                names.iter().find_map(|n| {
                    header
                        .iter()
                        .position(|h| h.starts_with(n) && !h.contains("uri") && !h.contains("id"))
                })
            })
    };
    // Google Takeout's YouTube playlists list only video ids, and its Music
    // library has each song's address.
    let video = header
        .iter()
        .position(|h| h == "video id" || h == "song url" || h == "song title url");
    let title = header
        .iter()
        .position(|h| h != "video id" && h != "song url" && h != "song title url")
        .and_then(|_| find(&["track name", "song title", "title", "song", "track", "name"]))
        .filter(|i| Some(*i) != video);
    if title.is_none() && video.is_none() {
        return Err("couldn't find a title column".into());
    }
    let length = find(&["track duration (ms)", "duration (ms)"]);
    let artist = find(&["artist name(s)", "artist name", "artist", "artists"]);
    let album = find(&["album name", "album title", "album"]);
    let playlist = find(&["playlist name", "playlist"]);
    // Google Takeout calls it "Playlist video creation timestamp".
    let added = header.iter().position(|h| {
        matches!(
            h.as_str(),
            "added at" | "date added" | "added date" | "playlist video creation timestamp"
        )
    });
    let mut by_playlist: Vec<ImportedPlaylist> = Vec::new();
    for r in rows.iter().skip(1) {
        let get = |i: Option<usize>| i.and_then(|i| r.get(i)).map(String::as_str);
        // Exportify lists several artists separated by commas; keep the first.
        let a = get(artist).map(|a| a.split([',', ';']).next().unwrap_or(a));
        let url = get(video).and_then(|v| youtube_page(v.rsplit("v=").next().unwrap_or(v)));
        let mut it = match item(get(title), a, get(album)) {
            Some(it) => it,
            // Its name is looked up later.
            None if url.is_some() => Item::default(),
            None => continue,
        };
        it.url = url;
        it.ms = get(length).and_then(|v| v.trim().parse().ok());
        it.added = day(get(added));
        let name = get(playlist)
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .map_or_else(|| file_title(stem), str::to_owned);
        match by_playlist.iter_mut().find(|p| p.name == name) {
            Some(p) => p.items.push(it),
            None => by_playlist.push(ImportedPlaylist {
                name,
                items: vec![it],
            }),
        }
    }
    Ok(Imported {
        format: "CSV".into(),
        playlists: by_playlist,
        likes: vec![],
    })
}

// ---------- M3U and XSPF ----------

fn m3u(t: &str, stem: &str) -> Imported {
    let mut items = Vec::new();
    let mut pending: Option<Item> = None;
    let mut name = stem.to_owned();
    for line in t.lines().map(str::trim) {
        if let Some(n) = line.strip_prefix("#PLAYLIST:") {
            name = n.trim().to_owned();
        } else if let Some(info) = line.strip_prefix("#EXTINF:") {
            let label = info.split_once(',').map_or("", |(_, l)| l).trim();
            pending = match label.split_once(" - ") {
                Some((a, t)) => item(Some(t), Some(a), None),
                None => item(Some(label), None, None),
            };
        } else if !line.is_empty() && !line.starts_with('#') {
            let it = pending.take().or_else(|| {
                // No #EXTINF: use the file name ("01 Artist - Title.flac").
                let file = line.rsplit(['/', '\\']).next().unwrap_or(line);
                let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
                let stem = stem.trim_start_matches(|c: char| {
                    c.is_ascii_digit() || c == ' ' || c == '.' || c == '-'
                });
                match stem.split_once(" - ") {
                    Some((a, t)) => item(Some(t), Some(a), None),
                    None => item(Some(stem), None, None),
                }
            });
            if let Some(it) = it {
                items.push(it);
            }
        }
    }
    Imported {
        format: "M3U".into(),
        playlists: vec![ImportedPlaylist { name, items }],
        likes: vec![],
    }
}

/// Text of each element named `tag` at any depth, grouped by parent element `group`.
fn xml_groups(t: &str, group: &str) -> Result<Vec<HashMap<String, String>>, String> {
    use quick_xml::Reader;
    use quick_xml::events::Event;
    let mut r = Reader::from_str(t);
    let mut out = Vec::new();
    let mut cur: Option<HashMap<String, String>> = None;
    let mut tag = String::new();
    let mut text = String::new();
    loop {
        match r.read_event() {
            Err(e) => return Err(format!("not valid XML: {e}")),
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                let n = e.name().as_ref().to_lowercase();
                if n == group {
                    cur = Some(HashMap::new());
                }
                tag = n;
                text.clear();
            }
            Ok(Event::Text(x)) => text.push_str(&x.xml10_content()),
            Ok(Event::GeneralRef(g)) => {
                let s: &str = g.as_ref();
                text.push_str(match s {
                    "amp" => "&",
                    "lt" => "<",
                    "gt" => ">",
                    "quot" => "\"",
                    "apos" => "'",
                    _ => "",
                });
            }
            Ok(Event::End(e)) => {
                let n = e.name().as_ref().to_lowercase();
                if n == group {
                    if let Some(c) = cur.take() {
                        out.push(c);
                    }
                } else if let Some(c) = cur.as_mut() {
                    c.entry(tag.clone())
                        .or_insert_with(|| text.trim().to_owned());
                }
                text.clear();
            }
            Ok(_) => {}
        }
    }
    Ok(out)
}

fn xspf(t: &str, stem: &str) -> Result<Imported, String> {
    let items = xml_groups(t, "track")?
        .into_iter()
        .filter_map(|m| {
            item(
                m.get("title").map(String::as_str),
                m.get("creator").map(String::as_str),
                m.get("album").map(String::as_str),
            )
        })
        .collect();
    Ok(Imported {
        format: "XSPF".into(),
        playlists: vec![ImportedPlaylist {
            name: stem.to_owned(),
            items,
        }],
        likes: vec![],
    })
}

// ---------- Apple Music / iTunes Library.xml ----------

fn apple(t: &str) -> Result<Imported, String> {
    use quick_xml::Reader;
    use quick_xml::events::Event;
    // A plist is nested <dict>s of <key>/value pairs. Collect each track dict
    // (Track ID, Name, Artist, Album, Loved) and each playlist (Name + Track IDs).
    let mut r = Reader::from_str(t);
    let mut stack: Vec<HashMap<String, String>> = Vec::new();
    let mut key = String::new();
    let mut text = String::new();
    let mut tracks: HashMap<String, Item> = HashMap::new();
    let mut loved: Vec<String> = Vec::new();
    let mut playlists: Vec<(String, Vec<String>)> = Vec::new();
    let mut in_playlists = false;
    let mut current_ids: Option<Vec<String>> = None;
    let mut depth_playlists = 0usize;
    loop {
        match r.read_event() {
            Err(e) => return Err(format!("not valid XML: {e}")),
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                text.clear();
                if e.name().as_ref() == "dict" {
                    stack.push(HashMap::new());
                    if in_playlists && stack.len() == depth_playlists + 1 {
                        current_ids = Some(Vec::new());
                    }
                }
                if e.name().as_ref() == "array" && key == "Playlists" {
                    in_playlists = true;
                    depth_playlists = stack.len();
                }
            }
            Ok(Event::Empty(e)) => {
                let n = e.name().as_ref().to_owned();
                if (n == "true" || n == "false")
                    && let Some(d) = stack.last_mut()
                {
                    d.insert(key.clone(), n);
                }
            }
            Ok(Event::Text(x)) => text.push_str(&x.xml10_content()),
            Ok(Event::GeneralRef(g)) => {
                let s: &str = g.as_ref();
                text.push_str(match s {
                    "amp" => "&",
                    "lt" => "<",
                    "gt" => ">",
                    "quot" => "\"",
                    "apos" => "'",
                    _ => "",
                });
            }
            Ok(Event::End(e)) => {
                let n = e.name().as_ref().to_owned();
                match n.as_str() {
                    "key" => key = text.trim().to_owned(),
                    "string" | "integer" | "date" => {
                        let v = text.trim().to_owned();
                        if key == "Track ID"
                            && let Some(ids) = current_ids.as_mut()
                            && stack.len() > depth_playlists + 1
                        {
                            ids.push(v.clone());
                        }
                        if let Some(d) = stack.last_mut() {
                            d.insert(key.clone(), v);
                        }
                    }
                    "dict" => {
                        let d = stack.pop().unwrap_or_default();
                        if in_playlists && stack.len() == depth_playlists {
                            let ids = current_ids.take().unwrap_or_default();
                            let skip = d.contains_key("Master")
                                || d.contains_key("Distinguished Kind")
                                || !d.contains_key("Name");
                            if !skip {
                                playlists.push((d.get("Name").cloned().unwrap_or_default(), ids));
                            }
                        } else if !in_playlists
                            && d.contains_key("Track ID")
                            && d.contains_key("Name")
                        {
                            let id = d["Track ID"].clone();
                            if d.get("Loved").map(String::as_str) == Some("true")
                                || d.get("Favorited").map(String::as_str) == Some("true")
                            {
                                loved.push(id.clone());
                            }
                            if let Some(it) = item(
                                d.get("Name").map(String::as_str),
                                d.get("Artist").map(String::as_str),
                                d.get("Album").map(String::as_str),
                            ) {
                                let added = day(d.get("Date Added").map(String::as_str));
                                tracks.insert(id, Item { added, ..it });
                            }
                        }
                    }
                    "array" if in_playlists && stack.len() == depth_playlists => {
                        in_playlists = false
                    }
                    _ => {}
                }
                text.clear();
            }
            Ok(_) => {}
        }
    }
    if tracks.is_empty() {
        return Err("this plist isn't an Apple Music or iTunes library".into());
    }
    let resolve = |ids: &[String]| {
        ids.iter()
            .filter_map(|i| tracks.get(i).cloned())
            .collect::<Vec<_>>()
    };
    Ok(Imported {
        format: "Apple Music".into(),
        playlists: playlists
            .into_iter()
            .map(|(name, ids)| ImportedPlaylist {
                name,
                items: resolve(&ids),
            })
            .filter(|p| !p.items.is_empty())
            .collect(),
        likes: resolve(&loved),
    })
}

// ---------- matching ----------

/// Lowercase letters and digits only, with "feat." parts, bracketed notes
/// ("(Remastered 2011)", "[Live]") and a leading "the" removed.
pub fn norm(s: &str) -> String {
    let mut s = s.to_lowercase();
    for cut in [" feat.", " feat ", " ft.", " featuring "] {
        if let Some(i) = s.find(cut) {
            s.truncate(i);
        }
    }
    let mut out = String::new();
    let mut depth = 0i32;
    for c in s.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            _ if depth > 0 => {}
            c if c.is_alphanumeric() => out.extend(fold(c)),
            _ => out.push(' '),
        }
    }
    // " - Remastered 2011", " - Live" suffixes.
    let mut words: Vec<&str> = out.split_whitespace().collect();
    if let Some(i) = s.find(" - ")
        && [
            "remaster",
            "live",
            "mono",
            "stereo",
            "radio edit",
            "single version",
            "edit",
            "version",
        ]
        .iter()
        .any(|w| s[i..].contains(w))
    {
        let keep = norm_words(&s[..i]);
        return keep;
    }
    if words.first() == Some(&"the") && words.len() > 1 {
        words.remove(0);
    }
    words.join(" ")
}

fn norm_words(s: &str) -> String {
    norm(s)
}

/// Folds common accented letters to ASCII.
fn fold(c: char) -> Vec<char> {
    let s = match c {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => "a",
        'ç' => "c",
        'è' | 'é' | 'ê' | 'ë' => "e",
        'ì' | 'í' | 'î' | 'ï' => "i",
        'ñ' => "n",
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' => "o",
        'ù' | 'ú' | 'û' | 'ü' => "u",
        'ý' | 'ÿ' => "y",
        'ß' => "ss",
        'æ' => "ae",
        'œ' => "oe",
        _ => return vec![c],
    };
    s.chars().collect()
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Match {
    /// The library track, or None when not found.
    pub track_id: Option<i64>,
    /// "exact" (title, artist and album), "good" (title and artist), "title" (title only, one candidate).
    pub how: Option<String>,
}

/// Matches imported songs to library tracks.
pub fn match_items(items: &[Item], library: &[TrackRow]) -> Vec<Match> {
    let mut by_title: HashMap<String, Vec<&TrackRow>> = HashMap::new();
    for t in library {
        let title = t.track.title.clone().unwrap_or_else(|| {
            t.track
                .path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default()
        });
        by_title.entry(norm(&title)).or_default().push(t);
    }
    items
        .iter()
        .map(|it| {
            let Some(cands) = by_title.get(&norm(&it.title)) else {
                return Match {
                    track_id: None,
                    how: None,
                };
            };
            let artist_ok = |t: &TrackRow| {
                let want = it.artist.as_deref().map(norm).unwrap_or_default();
                if want.is_empty() {
                    return false;
                }
                [t.track.artist.as_deref(), t.track.album_artist.as_deref()]
                    .iter()
                    .flatten()
                    .map(|a| norm(a))
                    .any(|have| {
                        !have.is_empty()
                            && (have == want || have.contains(&want) || want.contains(&have))
                    })
            };
            let album_ok = |t: &TrackRow| match (&it.album, &t.track.album) {
                (Some(a), Some(b)) => norm(a) == norm(b),
                _ => false,
            };
            if let Some(t) = cands.iter().find(|t| artist_ok(t) && album_ok(t)) {
                return Match {
                    track_id: Some(t.id),
                    how: Some("exact".into()),
                };
            }
            if let Some(t) = cands.iter().find(|t| artist_ok(t)) {
                return Match {
                    track_id: Some(t.id),
                    how: Some("good".into()),
                };
            }
            if cands.len() == 1 && it.artist.is_none() {
                return Match {
                    track_id: Some(cands[0].id),
                    how: Some("title".into()),
                };
            }
            Match {
                track_id: None,
                how: None,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tags::Track;

    fn row(id: i64, title: &str, artist: &str, album: &str) -> TrackRow {
        TrackRow {
            id,
            album_id: None,
            artist_id: None,
            artists: Vec::new(),
            track: Track {
                title: Some(title.into()),
                artist: Some(artist.into()),
                album: Some(album.into()),
                ..Default::default()
            },
        }
    }

    #[test]
    fn normalising() {
        assert_eq!(
            norm("Low Tide Letters (Remastered 2011)"),
            "low tide letters"
        );
        assert_eq!(
            norm("Low Tide Letters - Remastered 2011"),
            "low tide letters"
        );
        assert_eq!(norm("Static Bloom (feat. Mira Okafor)"), "static bloom");
        assert_eq!(norm("Café Señorita"), "cafe senorita");
        assert_eq!(norm("The Orchard Gate"), "orchard gate");
    }

    #[test]
    fn matches_by_title_artist_and_album() {
        let lib = vec![
            row(1, "Low Tide Letters", "Harbor Lights", "Salt & Static"),
            row(2, "Low Tide Letters", "Someone Else", "Covers"),
            row(3, "Woodsmoke", "Juniper Vale", "Juniper Hours"),
        ];
        let items = vec![
            Item {
                title: "Low Tide Letters - Remastered".into(),
                artist: Some("Harbor Lights".into()),
                album: Some("Salt & Static".into()),
                ..Default::default()
            },
            Item {
                title: "low tide letters".into(),
                artist: Some("someone else".into()),
                album: None,
                ..Default::default()
            },
            Item {
                title: "Woodsmoke".into(),
                artist: None,
                album: None,
                ..Default::default()
            },
            Item {
                title: "Not In The Library".into(),
                artist: Some("Nobody".into()),
                album: None,
                ..Default::default()
            },
        ];
        let m = match_items(&items, &lib);
        assert_eq!(m[0].track_id, Some(1));
        assert_eq!(m[0].how.as_deref(), Some("exact"));
        assert_eq!(m[1].track_id, Some(2));
        assert_eq!(m[2].track_id, Some(3));
        assert_eq!(m[3].track_id, None);
    }

    #[test]
    fn reads_spotify_exports() {
        let pl = r#"{"playlists":[{"name":"Road Trip","items":[{"track":{"trackName":"Static Bloom","artistName":"Harbor Lights","albumName":"Salt & Static"}},{"episode":{}}]}]}"#;
        let i = parse("Playlist1.json", pl).unwrap();
        assert_eq!(i.format, "Spotify");
        assert_eq!(i.playlists[0].name, "Road Trip");
        assert_eq!(i.playlists[0].items.len(), 1);
        let lib =
            r#"{"tracks":[{"artist":"Juniper Vale","album":"Juniper Hours","track":"Woodsmoke"}]}"#;
        assert_eq!(
            parse("YourLibrary.json", lib).unwrap().likes[0].title,
            "Woodsmoke"
        );
    }

    #[test]
    fn reads_when_songs_were_added() {
        let csv = "Track URI,Track Name,Artist Name(s),Release Date,Duration (ms),Added By,Added At\n\
                   a,Static Bloom,Harbor Lights,2019-01-01,1000,me,2024-05-31T10:20:30Z\n\
                   b,Woodsmoke,Juniper Vale,2020,1000,me,1970-01-01T00:00:00Z\n";
        let items = &parse("Road.csv", csv).unwrap().playlists[0].items;
        assert_eq!(items[0].added.as_deref(), Some("2024-05-31"));
        assert_eq!(items[1].added, None);
        let json = r#"{"playlists":[{"name":"Road","items":[{"track":{"trackName":"Static Bloom"},"addedDate":"2023-02-01"}]}]}"#;
        let items = &parse("Playlist1.json", json).unwrap().playlists[0].items;
        assert_eq!(items[0].added.as_deref(), Some("2023-02-01"));
        assert_eq!(day(Some("31/05/2024 10:00")), None);
        assert_eq!(file_title("liked_songs"), "Liked songs");
        assert_eq!(file_title("My mix_2"), "My mix_2");
    }

    #[test]
    fn reads_csv_exports() {
        let exportify = "\u{feff}\"Track URI\",\"Track Name\",\"Artist Name(s)\",\"Album Name\"\n\"x\",\"Static Bloom\",\"Harbor Lights, Mira Okafor\",\"Salt & Static\"\n\"y\",\"Say \"\"Hi\"\"\",\"Juniper Vale\",\"Juniper Hours\"\n";
        let i = parse("Road Trip.csv", exportify).unwrap();
        assert_eq!(i.playlists[0].name, "Road Trip");
        assert_eq!(
            i.playlists[0].items[0].artist.as_deref(),
            Some("Harbor Lights")
        );
        assert_eq!(i.playlists[0].items[1].title, "Say \"Hi\"");
        let tmm = "Playlist name;Track name;Artist name;Album\nChill;Woodsmoke;Juniper Vale;Juniper Hours\nFocus;Kitchen Light;Mira Okafor;Paper Satellites\n";
        let i = parse("export.csv", tmm).unwrap();
        assert_eq!(i.playlists.len(), 2);
        assert_eq!(i.playlists[1].name, "Focus");
    }

    #[test]
    fn reads_m3u_xspf_and_apple() {
        let m = "#EXTM3U\n#EXTINF:183,Harbor Lights - Static Bloom\nmusic/static.flac\n../Juniper Vale/02 Juniper Vale - Woodsmoke.mp3\n";
        let i = parse("mix.m3u8", m).unwrap();
        assert_eq!(i.playlists[0].items.len(), 2);
        assert_eq!(
            i.playlists[0].items[1].artist.as_deref(),
            Some("Juniper Vale")
        );
        let x = r#"<?xml version="1.0"?><playlist version="1" xmlns="http://xspf.org/ns/0/"><trackList><track><title>Woodsmoke</title><creator>Juniper Vale</creator></track></trackList></playlist>"#;
        assert_eq!(
            parse("p.xspf", x).unwrap().playlists[0].items[0].title,
            "Woodsmoke"
        );
        let plist = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Tracks</key><dict>
  <key>101</key><dict><key>Track ID</key><integer>101</integer><key>Name</key><string>Static Bloom</string><key>Artist</key><string>Harbor Lights</string><key>Album</key><string>Salt &amp; Static</string><key>Loved</key><true/></dict>
  <key>102</key><dict><key>Track ID</key><integer>102</integer><key>Name</key><string>Woodsmoke</string><key>Artist</key><string>Juniper Vale</string></dict>
</dict>
<key>Playlists</key><array>
  <dict><key>Name</key><string>Library</string><key>Master</key><true/><key>Playlist Items</key><array><dict><key>Track ID</key><integer>101</integer></dict></array></dict>
  <dict><key>Name</key><string>Evening</string><key>Playlist Items</key><array><dict><key>Track ID</key><integer>102</integer></dict><dict><key>Track ID</key><integer>101</integer></dict></array></dict>
</array></dict></plist>"#;
        let a = parse("Library.xml", plist).unwrap();
        assert_eq!(a.format, "Apple Music");
        assert_eq!(a.likes.len(), 1);
        assert_eq!(a.likes[0].album.as_deref(), Some("Salt & Static"));
        assert_eq!(a.playlists.len(), 1, "{:?}", a.playlists);
        assert_eq!(a.playlists[0].name, "Evening");
        assert_eq!(a.playlists[0].items[0].title, "Woodsmoke");
        // Google Takeout: a playlist is only video ids.
        let ids = "Video ID,Playlist Video Creation Timestamp\nabc_DEF-123,2026-01-01\n";
        let t = parse("Gym.csv", ids).unwrap();
        assert_eq!(
            t.playlists[0].items[0].url.as_deref(),
            Some("https://www.youtube.com/watch?v=abc_DEF-123")
        );
        // A whole export: its albums list has no songs, and is skipped.
        let all = parse_all(&[
            (
                "saved_albums.csv".into(),
                "Album URI,Album Name\nx,Tidal\n".into(),
            ),
            ("Gym.csv".into(), ids.into()),
            (
                "Road.csv".into(),
                "Track URI,Track Name,Artist Name(s),Track Duration (ms)\nx,Glass,Mira,61000\n"
                    .into(),
            ),
        ])
        .unwrap();
        assert_eq!(all.playlists.len(), 2);
        assert_eq!(all.playlists[1].items[0].ms, Some(61_000));
        assert!(parse_all(&[]).is_err());
        assert!(parse("x.txt", "").is_err());
    }
}
