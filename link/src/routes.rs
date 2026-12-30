//! Choosing how to reach a server. The person never picks.
//!
//! The home network goes first, then a VPN, then a public address. Each gets
//! a small head start over the next, and the first one that proves it's the
//! right server wins. An address that answers as something else is never
//! used.

use std::future::Future;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::task::JoinSet;

use crate::{Error, Result};

/// How long a better route gets before the next one starts.
pub const HEAD_START: Duration = Duration::from_millis(300);

/// Best first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Home,
    Vpn,
    Public,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Route {
    pub kind: Kind,
    /// Such as `http://192.168.1.20:8920` or `https://music-api.example.com`.
    pub url: String,
}

/// Tries `routes` best first, each [`HEAD_START`] after the last (sooner when
/// the one before fails), and returns the first that `dial` completes.
/// `never_public` leaves out public addresses.
pub async fn first<T, F, Fut>(routes: &[Route], never_public: bool, dial: F) -> Result<(Route, T)>
where
    T: Send + 'static,
    F: Fn(Route) -> Fut,
    Fut: Future<Output = Result<T>> + Send + 'static,
{
    let mut todo: Vec<Route> = routes
        .iter()
        .filter(|r| !(never_public && r.kind == Kind::Public))
        .cloned()
        .collect();
    todo.sort_by_key(|r| r.kind);
    let mut todo = todo.into_iter();
    // Dropping the set stops the attempts that lost.
    let mut running = JoinSet::new();
    let mut worst = Error::Unreachable;
    let mut left = true;
    loop {
        if left {
            match todo.next() {
                Some(r) => {
                    let f = dial(r.clone());
                    running.spawn(async move { (r, f.await) });
                }
                None => left = false,
            }
        }
        if running.is_empty() && !left {
            return Err(worst);
        }
        tokio::select! {
            Some(done) = running.join_next() => match done {
                Ok((r, Ok(v))) => return Ok((r, v)),
                // Being refused, or finding another server, says more than
                // an address that didn't answer.
                Ok((_, Err(e @ (Error::WrongServer | Error::Refused)))) => worst = e,
                Ok((_, Err(e @ Error::Gate))) if matches!(worst, Error::Unreachable) => worst = e,
                Ok((_, Err(_))) | Err(_) => {}
            },
            () = tokio::time::sleep(HEAD_START), if left => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    fn r(kind: Kind) -> Route {
        Route {
            kind,
            url: format!("{kind:?}").to_lowercase(),
        }
    }

    type Plan = &'static [(Kind, u64, fn() -> Result<()>)];

    async fn run(plan: Plan, never_public: bool) -> (Result<Kind>, Vec<Kind>) {
        let tried = Arc::new(Mutex::new(vec![]));
        // Given worst first, to show the order is ours.
        let routes: Vec<_> = plan.iter().rev().map(|p| r(p.0)).collect();
        let t = tried.clone();
        let out = first(&routes, never_public, move |route| {
            t.lock().unwrap().push(route.kind);
            let (_, ms, f) = *plan.iter().find(|p| p.0 == route.kind).unwrap();
            async move {
                tokio::time::sleep(Duration::from_millis(ms)).await;
                f()
            }
        })
        .await
        .map(|(r, ())| r.kind);
        let tried = tried.lock().unwrap().clone();
        (out, tried)
    }

    const DEAD: fn() -> Result<()> = || Err(Error::Unreachable);
    const FAKE: fn() -> Result<()> = || Err(Error::WrongServer);
    const GOOD: fn() -> Result<()> = || Ok(());

    #[tokio::test(start_paused = true)]
    async fn home_wins_when_it_works_even_if_slower() {
        let (k, tried) = run(
            &[
                (Kind::Home, 200, GOOD),
                (Kind::Vpn, 1, GOOD),
                (Kind::Public, 1, GOOD),
            ],
            false,
        )
        .await;
        assert_eq!(k.unwrap(), Kind::Home);
        assert_eq!(tried, [Kind::Home], "nothing else was needed");
    }

    #[tokio::test(start_paused = true)]
    async fn away_from_home_the_next_one_starts_without_waiting_for_a_timeout() {
        let start = tokio::time::Instant::now();
        let (k, _) = run(
            &[(Kind::Home, 30_000, DEAD), (Kind::Public, 80, GOOD)],
            false,
        )
        .await;
        assert_eq!(k.unwrap(), Kind::Public);
        assert!(start.elapsed() < Duration::from_millis(500));
    }

    #[tokio::test(start_paused = true)]
    async fn a_vpn_at_one_end_only_doesnt_get_in_the_way() {
        let (k, _) = run(
            &[
                (Kind::Home, 10, DEAD),
                (Kind::Vpn, 30_000, DEAD),
                (Kind::Public, 80, GOOD),
            ],
            false,
        )
        .await;
        assert_eq!(k.unwrap(), Kind::Public);
    }

    #[tokio::test(start_paused = true)]
    async fn a_wrong_server_is_never_used() {
        let (k, _) = run(&[(Kind::Home, 1, FAKE), (Kind::Public, 80, GOOD)], false).await;
        assert_eq!(k.unwrap(), Kind::Public);
        let (k, _) = run(&[(Kind::Home, 1, FAKE), (Kind::Public, 80, DEAD)], false).await;
        assert!(
            matches!(k, Err(Error::WrongServer)),
            "and the person is told"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn never_use_a_public_address_is_respected() {
        let (k, tried) = run(&[(Kind::Home, 1, DEAD), (Kind::Public, 1, GOOD)], true).await;
        assert!(matches!(k, Err(Error::Unreachable)));
        assert_eq!(tried, [Kind::Home]);
        assert!(run(&[], false).await.0.is_err());
    }
}
