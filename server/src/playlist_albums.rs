//! Playlists turned into albums.
//!
//! An album is what its songs' tags say, so turning a playlist into one
//! writes the album's name, its artist and a number to every song. The
//! library also remembers which online playlist the album was made from: a
//! song saved from that playlist later joins the album, instead of starting
//! an album of its own.

use std::collections::{HashMap, HashSet};

use axum::Json;
use axum::Router;
use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use fluidmusic_core::db::{AlbumSummary, Library, TrackRow};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::api::Admin;
use crate::error::{ApiError, ApiResult};
use crate::owned::{song_key, source_key};
use crate::state::AppState;

/// Where the library keeps them (its `meta` table).
const META: &str = "playlist_albums";
/// The most songs one album is made of.
const MAX_SONGS: usize = 5000;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/playlist-albums", get(find).post(convert))
        .route("/playlist-albums/add", post(add))
        .route("/playlist-albums/{id}/undo", post(undo))
}

/// An album made from a playlist.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Link {
    id: String,
    /// The online playlist it came from (see [`list_key`]).
    key: Option<String>,
    title: String,
    artist: String,
    /// The online playlist's songs seen so far.
    pages: Vec<Page>,
    /// The number the next new song gets.
    next: u32,
    /// What the songs' tags said before, for undo.
    before: Vec<Before>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Page {
    /// See [`source_key`].
    key: String,
    /// Its number on the album.
    no: u32,
    /// The song that stands for it, when that came from another page.
    track: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Before {
    id: i64,
    album: Option<String>,
    album_artist: Option<String>,
    track_no: Option<u32>,
    disc_no: Option<u32>,
}

/// Where a song of an online playlist goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Place {
    pub title: String,
    pub artist: String,
    pub no: u32,
}

/// The same playlist however its address is written: a YouTube playlist's id,
/// or the page. The same rule as the apps' `listKey`.
pub(crate) fn list_key(url: &str) -> Option<String> {
    let u = reqwest::Url::parse(url.trim()).ok()?;
    let host = u.host_str()?.to_ascii_lowercase();
    let youtube = ["youtube.com", "youtu.be"]
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")));
    if youtube && let Some((_, id)) = u.query_pairs().find(|(k, v)| k == "list" && !v.is_empty()) {
        return Some(format!("youtube:list:{id}"));
    }
    source_key(url)
}

fn load(l: &Library) -> fluidmusic_core::Result<Vec<Link>> {
    Ok(l.meta(META)?
        .and_then(|v| serde_json::from_str(&v).ok())
        .unwrap_or_default())
}

fn store(l: &mut Library, links: &[Link]) -> fluidmusic_core::Result<()> {
    l.set_meta(META, &serde_json::to_string(links).unwrap_or_default())
}

fn on_album(t: &TrackRow, title: &str, artist: &str) -> bool {
    t.track.album.as_deref() == Some(title) && t.track.album_artist.as_deref() == Some(artist)
}

impl Link {
    /// The album's name and artist now. When its songs were all renamed since,
    /// that's the name most of them share.
    fn album(&self, library: &[TrackRow]) -> (String, String) {
        let mine = (self.title.clone(), self.artist.clone());
        if library
            .iter()
            .any(|t| on_album(t, &self.title, &self.artist))
        {
            return mine;
        }
        let ids: HashSet<i64> = self
            .before
            .iter()
            .map(|b| b.id)
            .chain(self.pages.iter().filter_map(|p| p.track))
            .collect();
        let mut names: HashMap<(&str, &str), usize> = HashMap::new();
        let mut songs = 0;
        for t in library.iter().filter(|t| ids.contains(&t.id)) {
            songs += 1;
            if let (Some(a), Some(by)) = (&t.track.album, &t.track.album_artist) {
                *names.entry((a, by)).or_default() += 1;
            }
        }
        names
            .into_iter()
            .find(|(_, n)| *n > 1 && n * 2 > songs)
            .map_or(mine, |((a, by), _)| (a.to_owned(), by.to_owned()))
    }

    /// Notes songs the online playlist has. True when some are new.
    fn learn(&mut self, pages: &[String]) -> bool {
        let mut have: HashSet<String> = self.pages.iter().map(|p| p.key.clone()).collect();
        let before = self.pages.len();
        for key in pages {
            if have.insert(key.clone()) {
                self.pages.push(Page {
                    key: key.clone(),
                    no: self.next,
                    track: None,
                });
                self.next += 1;
            }
        }
        self.pages.len() > before
    }

    fn json(&self, library: &[TrackRow]) -> Value {
        let (title, artist) = self.album(library);
        let id = library
            .iter()
            .find(|t| on_album(t, &title, &artist))
            .and_then(|t| t.album_id);
        json!({ "id": self.id, "album_id": id, "title": title, "artist": artist })
    }
}

/// A song that isn't on a real album: it has none, or is a single named after
/// itself, as songs saved from the internet are.
fn loose(t: &TrackRow) -> bool {
    match (&t.track.album, &t.track.title) {
        (None, _) => true,
        (Some(a), Some(title)) => song_key(a) == song_key(title),
        _ => false,
    }
}

/// Where the song from `page` goes, when it's from a playlist that's an album.
pub(crate) fn place(links: &Links, library: &[TrackRow], page: &str) -> Option<Place> {
    let key = source_key(page)?;
    links.0.iter().rev().find_map(|l| {
        let p = l.pages.iter().find(|p| p.key == key)?;
        let (title, artist) = l.album(library);
        Some(Place {
            title,
            artist,
            no: p.no,
        })
    })
}

/// Notes which of `albums` were made from a playlist, so the apps show each
/// song's own cover there.
pub(crate) fn mark(l: &Library, albums: &mut [AlbumSummary]) -> fluidmusic_core::Result<()> {
    let mut left = Vec::new();
    for link in load(l)? {
        let mut found = false;
        for a in albums.iter_mut().filter(|a| {
            a.title == link.title && a.album_artist.as_deref() == Some(link.artist.as_str())
        }) {
            a.song_covers = true;
            found = true;
        }
        if !found {
            left.push(link);
        }
    }
    if left.is_empty() || albums.iter().all(|a| a.song_covers) {
        return Ok(());
    }
    // The rest were renamed since (or aren't among these): their songs tell.
    let library = l.tracks(u32::MAX, 0)?;
    for link in left {
        let (title, artist) = link.album(&library);
        let id = library
            .iter()
            .find(|t| on_album(t, &title, &artist))
            .and_then(|t| t.album_id);
        for a in albums.iter_mut().filter(|a| Some(a.id) == id) {
            a.song_covers = true;
        }
    }
    Ok(())
}

/// The albums made from playlists, read once.
#[derive(Default)]
pub(crate) struct Links(Vec<Link>);

impl Links {
    pub async fn read(s: &AppState) -> ApiResult<Self> {
        s.with_library(|l| load(l)).await.map(Self)
    }

    /// The songs that stand for a page they didn't come from: (page, song).
    pub fn stand_ins(&self) -> impl Iterator<Item = (&str, i64)> {
        self.0
            .iter()
            .flat_map(|l| &l.pages)
            .filter_map(|p| Some((p.key.as_str(), p.track?)))
    }
}

/// Notes that these songs are in the online playlist, when it's an album
/// here. Returns the album's id.
pub(crate) async fn learn(s: &AppState, key: String, urls: &[&str]) -> ApiResult<Option<String>> {
    let pages: Vec<String> = urls.iter().filter_map(|u| source_key(u)).collect();
    s.with_library(move |l| {
        let mut links = load(l)?;
        let Some(link) = links
            .iter_mut()
            .find(|x| x.key.as_deref() == Some(key.as_str()))
        else {
            return Ok(None);
        };
        let id = link.id.clone();
        if link.learn(&pages) {
            store(l, &links)?;
        }
        Ok(Some(id))
    })
    .await
}

/// The song for `page` was already in the library, as `track`: it counts as
/// the playlist's song from now on, and joins the album if it's on no other.
pub(crate) async fn stand_in(s: &AppState, page: &str, track: &TrackRow) -> ApiResult<()> {
    let Some(key) = source_key(page) else {
        return Ok(());
    };
    let id = track.id;
    let known = s
        .with_library(move |l| {
            let mut links = load(l)?;
            let mut found = false;
            for p in links.iter_mut().flat_map(|x| &mut x.pages) {
                if p.key == key {
                    p.track = Some(id);
                    found = true;
                }
            }
            if found {
                store(l, &links)?;
            }
            Ok(found)
        })
        .await?;
    if !known || !loose(track) {
        return Ok(());
    }
    let links = Links::read(s).await?;
    let library = s.with_library(|l| l.tracks(u32::MAX, 0)).await?;
    if let Some(p) = place(&links, &library, page) {
        crate::api_library::save_edits(s, vec![(id, p.edit())]).await?;
    }
    Ok(())
}

impl Place {
    fn edit(&self) -> Value {
        json!({ "album": self.title, "album_artist": self.artist, "track_no": self.no, "disc_no": null })
    }
}

/// Adds songs of an online playlist to the album made from it: the ones here
/// already join now, unless they're on another album, and the rest as they
/// arrive. `None` when the playlist isn't an album.
pub(crate) async fn add_songs(s: &AppState, url: &str, urls: &[&str]) -> ApiResult<Option<Value>> {
    let Some(key) = list_key(url) else {
        return Ok(None);
    };
    let Some(id) = learn(s, key, urls).await? else {
        return Ok(None);
    };
    let (links, library) = s
        .with_library(|l| Ok((load(l)?, l.tracks(u32::MAX, 0)?)))
        .await?;
    let Some(link) = links.iter().find(|l| l.id == id) else {
        return Ok(None);
    };
    let (title, artist) = link.album(&library);
    let wanted: HashSet<String> = urls.iter().filter_map(|u| source_key(u)).collect();
    let numbers: HashMap<&str, u32> = link
        .pages
        .iter()
        .filter(|p| wanted.contains(&p.key))
        .map(|p| (p.key.as_str(), p.no))
        .collect();
    let edits: Vec<(i64, Value)> = library
        .iter()
        .filter(|t| loose(t) && !on_album(t, &title, &artist))
        .filter_map(|t| {
            let no = *numbers.get(source_key(t.track.source.as_deref()?)?.as_str())?;
            let place = Place {
                title: title.clone(),
                artist: artist.clone(),
                no,
            };
            Some((t.id, place.edit()))
        })
        .collect();
    if edits.is_empty() {
        return Ok(Some(link.json(&library)));
    }
    crate::api_library::save_edits(s, edits).await?;
    let library = s.with_library(|l| l.tracks(u32::MAX, 0)).await?;
    Ok(Some(link.json(&library)))
}

#[derive(Deserialize)]
struct Find {
    url: String,
}

/// The album made from an online playlist, or null.
async fn find(
    _: Admin,
    State(s): State<AppState>,
    Query(q): Query<Find>,
) -> ApiResult<Json<Value>> {
    let key = list_key(&q.url);
    let album = s
        .with_library(move |l| {
            let links = load(l)?;
            Ok(match links.iter().find(|x| key.is_some() && x.key == key) {
                Some(link) => Some(link.json(&l.tracks(u32::MAX, 0)?)),
                None => None,
            })
        })
        .await?;
    Ok(Json(json!({ "album": album })))
}

#[derive(Deserialize)]
struct AddReq {
    /// The online playlist.
    url: String,
    /// The songs in it.
    pages: Vec<String>,
}

async fn add(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<AddReq>,
) -> ApiResult<Json<Value>> {
    if req.pages.len() > MAX_SONGS {
        return Err(ApiError::bad_request("that's too many songs"));
    }
    let pages: Vec<&str> = req.pages.iter().map(String::as_str).collect();
    let album = add_songs(&s, &req.url, &pages).await?;
    Ok(Json(json!({ "album": album })))
}

#[derive(Deserialize)]
struct ConvertReq {
    title: String,
    /// The album's artist.
    artist: String,
    /// The playlist's songs, in order.
    tracks: Vec<i64>,
    /// The online playlist it was downloaded from.
    url: Option<String>,
    /// That playlist's songs, with the song here that is it, if there is one.
    #[serde(default)]
    pages: Vec<PageReq>,
}

#[derive(Deserialize)]
struct PageReq {
    url: String,
    track: Option<i64>,
}

async fn convert(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<ConvertReq>,
) -> ApiResult<Json<Value>> {
    // On its own, so an app that stops waiting doesn't leave half an album.
    tokio::spawn(async move { make_album(&s, req).await })
        .await
        .map_err(|_| ApiError::bad_request("couldn't make the album"))?
        .map(Json)
}

async fn make_album(s: &AppState, req: ConvertReq) -> ApiResult<Value> {
    let title = req.title.trim().to_owned();
    let artist = req.artist.trim().to_owned();
    if title.is_empty() || artist.is_empty() {
        return Err(ApiError::bad_request(
            "the album needs a name and an artist",
        ));
    }
    if title.chars().count() > 300 || artist.chars().count() > 300 {
        return Err(ApiError::bad_request("that name is too long"));
    }
    if req.tracks.len() > MAX_SONGS || req.pages.len() > MAX_SONGS {
        return Err(ApiError::bad_request("that's too many songs for an album"));
    }
    let library = s.with_library(|l| l.tracks(u32::MAX, 0)).await?;
    let by_id: HashMap<i64, &TrackRow> = library.iter().map(|t| (t.id, t)).collect();
    let mut seen = HashSet::new();
    let songs: Vec<&TrackRow> = req
        .tracks
        .iter()
        .filter(|id| seen.insert(**id))
        .filter_map(|id| by_id.get(id).copied())
        .collect();
    if songs.is_empty() {
        return Err(ApiError::bad_request("that playlist has no songs here yet"));
    }
    // An album with this name may be there already: its songs keep their numbers.
    let first = library
        .iter()
        .filter(|t| on_album(t, &title, &artist) && !seen.contains(&t.id))
        .filter_map(|t| t.track.track_no)
        .max()
        .map_or(1, |n| n.saturating_add(1));
    let mut link = Link {
        id: crate::sync::random_hex()[..12].to_owned(),
        key: req.url.as_deref().and_then(list_key),
        title: title.clone(),
        artist: artist.clone(),
        next: first,
        ..Link::default()
    };
    let mut number = HashMap::new();
    let mut edits = Vec::with_capacity(songs.len());
    for t in &songs {
        let place = Place {
            title: title.clone(),
            artist: artist.clone(),
            no: link.next,
        };
        edits.push((t.id, place.edit()));
        number.insert(t.id, link.next);
        link.next += 1;
        link.before.push(Before {
            id: t.id,
            album: t.track.album.clone(),
            album_artist: t.track.album_artist.clone(),
            track_no: t.track.track_no,
            disc_no: t.track.disc_no,
        });
    }
    if link.key.is_some() {
        let mut known = HashSet::new();
        for p in &req.pages {
            let Some(key) = source_key(&p.url).filter(|k| known.insert(k.clone())) else {
                continue;
            };
            let track = p.track.filter(|id| by_id.contains_key(id));
            let no = track.and_then(|id| number.get(&id).copied());
            match no {
                Some(no) => link.pages.push(Page { key, no, track }),
                None => {
                    link.pages.push(Page {
                        key,
                        no: link.next,
                        track,
                    });
                    link.next += 1;
                }
            }
        }
    }
    // Kept first, so what the songs said before is never lost.
    let kept = link.clone();
    s.with_library(move |l| {
        let mut links = load(l)?;
        links.retain(|x| kept.key.is_none() || x.key != kept.key);
        links.push(kept);
        store(l, &links)
    })
    .await?;
    crate::api_library::save_edits(s, edits).await?;
    let library = s.with_library(|l| l.tracks(u32::MAX, 0)).await?;
    Ok(json!({ "album": link.json(&library), "count": songs.len() }))
}

/// Puts the songs back on the albums they were on.
async fn undo(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    tokio::spawn(async move { put_back(&s, &id).await })
        .await
        .map_err(|_| ApiError::bad_request("couldn't undo it"))?
        .map(Json)
}

async fn put_back(s: &AppState, id: &str) -> ApiResult<Value> {
    let (links, library) = s
        .with_library(|l| Ok((load(l)?, l.tracks(u32::MAX, 0)?)))
        .await?;
    let link = links
        .into_iter()
        .find(|l| l.id == id)
        .ok_or_else(|| ApiError::not_found("album"))?;
    let (title, artist) = link.album(&library);
    // Songs moved to another album since stay there.
    let there: HashSet<i64> = library
        .iter()
        .filter(|t| on_album(t, &title, &artist))
        .map(|t| t.id)
        .collect();
    let edits: Vec<(i64, Value)> = link
        .before
        .iter()
        .filter(|b| there.contains(&b.id))
        .map(|b| {
            let edit = json!({
                "album": b.album.as_deref().unwrap_or(""),
                "album_artist": b.album_artist.as_deref().unwrap_or(""),
                "track_no": b.track_no,
                "disc_no": b.disc_no,
            });
            (b.id, edit)
        })
        .collect();
    let count = edits.len();
    crate::api_library::save_edits(s, edits).await?;
    let id = id.to_owned();
    s.with_library(move |l| {
        let mut links = load(l)?;
        links.retain(|x| x.id != id);
        store(l, &links)
    })
    .await?;
    Ok(json!({ "count": count }))
}
