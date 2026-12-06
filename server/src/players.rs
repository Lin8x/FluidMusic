//! Remote playback ("Play on" other FluidMusic devices on the same server).
//!
//! Each open app registers as a player and reports what it's playing. Other
//! apps send it commands (play these songs, pause, next, seek, volume), which
//! it collects with a long poll. Everything is in memory: players vanish when
//! they stop reporting.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::sync::Notify;

/// A player that hasn't reported for this long is offline.
pub const ONLINE: Duration = Duration::from_secs(45);
/// Commands kept per player.
const KEEP_COMMANDS: usize = 50;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct PlayerState {
    pub track_id: Option<i64>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub playing: bool,
    pub volume: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Command {
    /// Play these songs (server track ids) from `index`, at `position_ms`.
    Load {
        track_ids: Vec<i64>,
        index: usize,
        #[serde(default)]
        position_ms: u64,
        #[serde(default = "yes")]
        play: bool,
    },
    Play,
    Pause,
    Next,
    Previous,
    Seek {
        position_ms: u64,
    },
    Volume {
        volume: f32,
    },
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
pub struct PlayerInfo {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub state: PlayerState,
    pub seen_secs_ago: u64,
    /// Goes up every time the player reports its state (for long polling).
    pub rev: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Queued {
    pub seq: u64,
    #[serde(flatten)]
    pub command: Command,
}

struct Player {
    name: String,
    kind: String,
    seen: Instant,
    state: PlayerState,
    commands: Vec<Queued>,
    next_seq: u64,
    notify: Arc<Notify>,
    rev: u64,
    state_notify: Arc<Notify>,
}

#[derive(Default)]
pub struct Registry {
    players: Mutex<HashMap<String, Player>>,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum PlayerError {
    #[error("no such player")]
    NotFound,
    #[error("invalid {0}")]
    Invalid(&'static str),
}

const KINDS: &[&str] = &["computer", "web", "phone", "tablet", "tv"];

impl Registry {
    /// Players seen recently.
    pub fn count(&self) -> usize {
        let m = self.players.lock().unwrap_or_else(|p| p.into_inner());
        m.values().filter(|p| p.seen.elapsed() < ONLINE).count()
    }

    fn sweep(m: &mut HashMap<String, Player>) {
        // Forget players gone for much longer than the online window.
        m.retain(|_, p| p.seen.elapsed() < ONLINE * 20);
    }

    /// Registers a player or refreshes it.
    pub fn register(&self, id: &str, name: &str, kind: &str) -> Result<(), PlayerError> {
        if !crate::sync::valid_id(id) {
            return Err(PlayerError::Invalid("player id"));
        }
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 64 {
            return Err(PlayerError::Invalid("name"));
        }
        if !KINDS.contains(&kind) {
            return Err(PlayerError::Invalid("kind"));
        }
        let mut m = self.players.lock().unwrap_or_else(|p| p.into_inner());
        Self::sweep(&mut m);
        let p = m.entry(id.to_owned()).or_insert_with(|| Player {
            name: name.to_owned(),
            kind: kind.to_owned(),
            seen: Instant::now(),
            state: PlayerState::default(),
            commands: Vec::new(),
            next_seq: 1,
            notify: Arc::new(Notify::new()),
            rev: 0,
            state_notify: Arc::new(Notify::new()),
        });
        p.name = name.to_owned();
        p.kind = kind.to_owned();
        p.seen = Instant::now();
        Ok(())
    }

    pub fn unregister(&self, id: &str) {
        self.players
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(id);
    }

    pub fn report(&self, id: &str, state: PlayerState) -> Result<(), PlayerError> {
        let mut m = self.players.lock().unwrap_or_else(|p| p.into_inner());
        let p = m.get_mut(id).ok_or(PlayerError::NotFound)?;
        p.state = state;
        p.seen = Instant::now();
        p.rev += 1;
        p.state_notify.notify_waiters();
        Ok(())
    }

    /// Online players.
    pub fn list(&self) -> Vec<PlayerInfo> {
        let m = self.players.lock().unwrap_or_else(|p| p.into_inner());
        let mut v: Vec<PlayerInfo> = m
            .iter()
            .filter(|(_, p)| p.seen.elapsed() < ONLINE)
            .map(|(id, p)| PlayerInfo {
                id: id.clone(),
                name: p.name.clone(),
                kind: p.kind.clone(),
                state: p.state.clone(),
                seen_secs_ago: p.seen.elapsed().as_secs(),
                rev: p.rev,
            })
            .collect();
        v.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
        v
    }

    pub fn get(&self, id: &str) -> Option<PlayerInfo> {
        self.list().into_iter().find(|p| p.id == id)
    }

    /// A player's state once it's newer than `after`, waiting up to `wait`
    /// (so a controller sees changes the moment they happen).
    pub async fn wait_state(&self, id: &str, after: u64, wait: Duration) -> Option<PlayerInfo> {
        let notify = {
            let m = self.players.lock().unwrap_or_else(|p| p.into_inner());
            let p = m.get(id)?;
            if p.rev > after {
                drop(m);
                return self.get(id);
            }
            p.state_notify.clone()
        };
        let _ = tokio::time::timeout(wait, notify.notified()).await;
        self.get(id)
    }

    /// Queues a command for a player and wakes its long poll.
    pub fn send(&self, id: &str, command: Command) -> Result<u64, PlayerError> {
        if let Command::Load {
            track_ids, index, ..
        } = &command
            && (track_ids.is_empty() || track_ids.len() > 5000 || *index >= track_ids.len())
        {
            return Err(PlayerError::Invalid("songs"));
        }
        let mut m = self.players.lock().unwrap_or_else(|p| p.into_inner());
        let p = m
            .get_mut(id)
            .filter(|p| p.seen.elapsed() < ONLINE)
            .ok_or(PlayerError::NotFound)?;
        let seq = p.next_seq;
        p.next_seq += 1;
        p.commands.push(Queued { seq, command });
        if p.commands.len() > KEEP_COMMANDS {
            let cut = p.commands.len() - KEEP_COMMANDS;
            p.commands.drain(..cut);
        }
        p.notify.notify_waiters();
        Ok(seq)
    }

    /// Commands after `after`, waiting up to `wait` for one to arrive.
    pub async fn take(
        &self,
        id: &str,
        after: u64,
        wait: Duration,
    ) -> Result<Vec<Queued>, PlayerError> {
        let notify = {
            let mut m = self.players.lock().unwrap_or_else(|p| p.into_inner());
            let p = m.get_mut(id).ok_or(PlayerError::NotFound)?;
            p.seen = Instant::now();
            let ready: Vec<Queued> = p
                .commands
                .iter()
                .filter(|c| c.seq > after)
                .cloned()
                .collect();
            if !ready.is_empty() {
                return Ok(ready);
            }
            p.notify.clone()
        };
        let _ = tokio::time::timeout(wait, notify.notified()).await;
        let m = self.players.lock().unwrap_or_else(|p| p.into_inner());
        let p = m.get(id).ok_or(PlayerError::NotFound)?;
        Ok(p.commands
            .iter()
            .filter(|c| c.seq > after)
            .cloned()
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    #[tokio::test]
    async fn register_send_and_take() {
        let r = Registry::default();
        assert_eq!(
            r.register("bad", "x", "tv"),
            Err(PlayerError::Invalid("player id"))
        );
        assert_eq!(
            r.register(A, "x", "toaster"),
            Err(PlayerError::Invalid("kind"))
        );
        r.register(A, "Living room TV", "tv").unwrap();
        assert_eq!(r.list().len(), 1);
        assert!(matches!(
            r.send(
                A,
                Command::Load {
                    track_ids: vec![],
                    index: 0,
                    position_ms: 0,
                    play: true
                }
            ),
            Err(PlayerError::Invalid(_))
        ));
        let s1 = r
            .send(
                A,
                Command::Load {
                    track_ids: vec![1, 2],
                    index: 1,
                    position_ms: 0,
                    play: true,
                },
            )
            .unwrap();
        let got = r.take(A, 0, Duration::from_millis(10)).await.unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].seq, s1);
        assert!(
            r.take(A, s1, Duration::from_millis(10))
                .await
                .unwrap()
                .is_empty()
        );
        r.report(
            A,
            PlayerState {
                playing: true,
                track_id: Some(2),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(r.get(A).unwrap().state.playing);
        assert_eq!(
            r.send("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", Command::Play),
            Err(PlayerError::NotFound)
        );
    }

    #[tokio::test]
    async fn long_poll_wakes_on_command() {
        let r = Arc::new(Registry::default());
        r.register(A, "Phone", "phone").unwrap();
        let r2 = r.clone();
        let waiter =
            tokio::spawn(async move { r2.take(A, 0, Duration::from_secs(5)).await.unwrap() });
        tokio::time::sleep(Duration::from_millis(50)).await;
        r.send(A, Command::Pause).unwrap();
        let got = tokio::time::timeout(Duration::from_secs(2), waiter)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(got[0].command, Command::Pause);
    }

    #[test]
    fn commands_serialize_with_an_action_tag() {
        let j = serde_json::to_value(Queued {
            seq: 3,
            command: Command::Seek { position_ms: 5000 },
        })
        .unwrap();
        assert_eq!(
            j,
            serde_json::json!({ "seq": 3, "action": "seek", "position_ms": 5000 })
        );
        let c: Command = serde_json::from_value(
            serde_json::json!({ "action": "load", "track_ids": [5], "index": 0 }),
        )
        .unwrap();
        assert_eq!(
            c,
            Command::Load {
                track_ids: vec![5],
                index: 0,
                position_ms: 0,
                play: true
            }
        );
    }

    #[tokio::test]
    async fn controllers_see_state_changes_at_once() {
        let r = std::sync::Arc::new(Registry::default());
        r.register(A, "Kitchen", "web").unwrap();
        let rev = r.get(A).unwrap().rev;
        // Nothing new: waits, then returns the same state.
        let same = r
            .wait_state(A, rev, Duration::from_millis(50))
            .await
            .unwrap();
        assert_eq!(same.rev, rev);
        // A report wakes a waiting controller right away.
        let r2 = r.clone();
        let waiter =
            tokio::spawn(async move { r2.wait_state(A, rev, Duration::from_secs(10)).await });
        tokio::time::sleep(Duration::from_millis(20)).await;
        let started = Instant::now();
        r.report(A, PlayerState::default()).unwrap();
        let got = waiter.await.unwrap().unwrap();
        assert!(got.rev > rev);
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
