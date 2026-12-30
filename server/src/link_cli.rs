//! Linking from the command line: `link-code`, `link`, `status`, `test`,
//! `devices` and `revoke`. The words are the same as in the apps.
//!
//! These commands share `links.sqlite` with the running server, so they work
//! while it runs, and approving here is approving on the server's own screen.

use std::io::{BufRead, IsTerminal, Write};
use std::time::{Duration, Instant};

use fluidmusic_link::approve::{CODE_SECS, Invite, LinkCode, Permission};
use fluidmusic_link::channel::Expect;
use fluidmusic_link::client::{Asking, Client};
use fluidmusic_link::routes::{Kind, Route};
use fluidmusic_link::{Error, now};

use crate::config::Config;
use crate::links::{By, Links, Peer, Waiting, kind_of, routes};

type Res<T> = crate::anyhow_like::Result<T>;

#[derive(clap::Subcommand)]
pub enum Command {
    /// Show a code and QR code to link a device to this server, then ask to
    /// approve it here.
    LinkCode {
        /// Only print the code. Approve the device from a linked one.
        #[arg(long)]
        no_wait: bool,
    },
    /// Link this server to another one, to keep a copy of its backups and
    /// sync data. Asks for the code, or reads it from standard input.
    Link {
        /// The other server's address, for example 192.168.1.20.
        address: String,
    },
    /// Show this server's key, addresses and links.
    Status,
    /// Test the connection to every server this one is linked to.
    Test,
    /// List linked devices.
    Devices,
    /// Cut off a linked device, or unlink a server.
    Revoke {
        /// Its name, or the start of its id.
        name: String,
        /// Take back a removal from the last 7 days.
        #[arg(long)]
        undo: bool,
    },
}

pub async fn run(config: Config, c: Command) -> Res<()> {
    let links = Links::open(&config.data_dir)?;
    match c {
        Command::LinkCode { no_wait } => link_code(&config, &links, no_wait).await,
        Command::Link { address } => link(&config, &links, &address).await,
        Command::Status => status(&config, &links),
        Command::Test => test(&config, &links).await,
        Command::Devices => devices(&links),
        Command::Revoke { name, undo } => revoke(&links, &name, undo),
    }
}

/// Asks and reads one line. `None` when there's nobody to answer.
fn prompt(text: &str) -> Option<String> {
    print!("{text}");
    let _ = std::io::stdout().flush();
    let mut line = String::new();
    match std::io::stdin().lock().read_line(&mut line) {
        Ok(n) if n > 0 => Some(line.trim().to_owned()),
        _ => None,
    }
}

fn yes(text: &str) -> bool {
    prompt(text).is_some_and(|a| matches!(a.to_lowercase().as_str(), "y" | "yes"))
}

fn route_label(k: Kind) -> &'static str {
    match k {
        Kind::Home => "Home network",
        Kind::Vpn => "VPN",
        Kind::Public => "Away-from-home address",
    }
}

fn ago(at: Option<i64>) -> String {
    let Some(at) = at else {
        return "never".into();
    };
    match (now() - at).max(0) {
        s if s < 120 => "just now".into(),
        s if s < 7200 => format!("{} minutes ago", s / 60),
        s if s < 172_800 => format!("{} hours ago", s / 3600),
        s => format!("{} days ago", s / 86_400),
    }
}

/// A QR code out of half blocks, with the light border scanners need.
fn qr(text: &str) -> Option<String> {
    let code = qrcode::QrCode::with_error_correction_level(text, qrcode::EcLevel::L).ok()?;
    let w = code.width() as i32;
    let dark = code.to_colors();
    let at = |x: i32, y: i32| {
        (0..w).contains(&x)
            && (0..w).contains(&y)
            && dark[(y * w + x) as usize] == qrcode::Color::Dark
    };
    let mut out = String::new();
    // Drawn light on dark, which is what most terminals are.
    for y in (-2..w + 2).step_by(2) {
        out.push_str("    ");
        for x in -2..w + 2 {
            out.push(match (at(x, y), at(x, y + 1)) {
                (false, false) => '█',
                (false, true) => '▀',
                (true, false) => '▄',
                (true, true) => ' ',
            });
        }
        out.push('\n');
    }
    Some(out)
}

async fn link_code(config: &Config, links: &Links, no_wait: bool) -> Res<()> {
    let addresses: Vec<String> = routes(config).into_iter().map(|r| r.url).collect();
    let key = links.server();
    let code = links.new_code()?;
    let invite = Invite {
        addresses: addresses.clone(),
        server: key.fingerprint(),
        code: code.clone(),
    };
    println!("Scan this with the new device, or type the address and code.\n");
    if let Some(q) = qr(&invite.to_text()) {
        println!("{q}");
    }
    for (i, a) in addresses.iter().enumerate() {
        println!("{:<18}{a}", if i == 0 { "Address" } else { "" });
    }
    println!("{:<18}{}", "Code", code.display());
    println!("{:<18}{}", "Key fingerprint", key.short());
    println!("\nWorks once, for 10 minutes. You still approve the device after this.");
    if addresses.is_empty() {
        println!(
            "\nThis server doesn't know its own address. In Docker, set FLUIDMUSIC_ADDRESSES to it, for example http://192.168.1.20:{}.",
            config.bind.port()
        );
    } else if config.bind.ip().is_loopback() && config.addresses.is_empty() {
        println!(
            "\nOnly this computer can reach the server now. To link other devices, start it with --bind 0.0.0.0:{}.",
            config.bind.port()
        );
    }
    if no_wait {
        return Ok(());
    }
    println!("Waiting for the new device…");
    // Requests that were waiting before belong to another code.
    let before: Vec<String> = links.waiting()?.into_iter().map(|w| w.id).collect();
    let end = Instant::now() + Duration::from_secs(CODE_SECS as u64);
    while Instant::now() < end {
        let new = links
            .waiting()?
            .into_iter()
            .find(|w| !before.contains(&w.id));
        if let Some(w) = new {
            return decide(links, &w);
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    Err("The code ran out. Run link-code again for a new one.".into())
}

fn decide(links: &Links, w: &Waiting) -> Res<()> {
    println!("\n{} wants to link ({}).", w.name, w.kind);
    println!("{:<18}{}", "It may use", w.wants.label());
    println!("{:<18}{}", "Its key", w.key);
    println!("\n    {}\n", w.digits);
    if yes("Does the new device show the same number? (y/n) ") {
        links.approve(&w.id, w.wants, By::Server)?;
        println!("✓ {} is linked.", w.name);
        Ok(())
    } else {
        links.deny(&w.id)?;
        Err("Stopped, and nothing was linked. Run link-code for a new code.".into())
    }
}

/// Reads an address the way people type it: `192.168.1.20` or
/// `music.example.com`, with or without the rest.
pub fn typed_address(a: &str) -> Vec<Route> {
    let a = a.trim().trim_end_matches('/');
    let route = |url: String| Route {
        kind: kind_of(&url),
        url,
    };
    if a.contains("://") {
        return vec![route(a.to_owned())];
    }
    let port = crate::config::DEFAULT_PORT;
    let bare = !a.contains(':');
    let http = route(if bare {
        format!("http://{a}:{port}")
    } else {
        format!("http://{a}")
    });
    // A name on the internet is behind a tunnel or proxy, so HTTPS only.
    if http.kind == Kind::Public {
        vec![route(format!("https://{a}"))]
    } else {
        vec![http]
    }
}

async fn link(config: &Config, links: &Links, address: &str) -> Res<()> {
    let to = typed_address(address);
    let nobody = || {
        format!(
            "Nothing answers at {}. Check that the other server is on, and that this is the address link-code shows.",
            to[0].url
        )
    };
    let c = Client::open(&to, false, Expect::Unknown, None)
        .await
        .map_err(|e| match e {
            // The remote listener turns new devices away.
            Error::WrongServer | Error::Refused => {
                "The server only links new devices at home. Use its home address, or link over your VPN."
                    .to_owned()
            }
            _ => nobody(),
        })?;
    println!("Found a server at {}.", c.route.url);
    println!("{:<18}{}", "Key fingerprint", c.server.short());
    let typed = prompt("Code: ").ok_or("No code given. Run link-code on the other server.")?;
    if !std::io::stdin().is_terminal() {
        println!();
    }
    let code =
        LinkCode::parse(&typed).map_err(|_| "That isn't a code. It looks like K7MQ-4XRD.")?;
    if c.server == links.server() {
        return Err("This is the same server. Give another server's address.".into());
    }
    let (keys, secret) = Links::new_peer_keys()?;
    let a = Asking::start(c, keys, &code, &config.name, "server", Permission::Backups)
        .await
        .map_err(|e| match e {
            Error::BadCode => "The code is wrong, used or more than 10 minutes old. Run link-code on the other server for a new one.".to_owned(),
            e => e.to_string(),
        })?;
    println!("\n    {}\n", a.digits);
    println!("Check that the other server shows the same number, and approve there.");
    let l = a.wait().await.map_err(|e| match e {
        Error::Denied => "It was turned down there, so nothing was linked.".to_owned(),
        Error::Timeout => "Nobody approved it in time. Start again with a new code.".to_owned(),
        e => e.to_string(),
    })?;
    links.add_peer(&l, secret)?;
    println!("✓ Linked to {} ({}).", l.name, l.permission.label());
    println!("This server now keeps a copy of its backups and sync data.");
    Ok(())
}

fn status(config: &Config, links: &Links) -> Res<()> {
    let row = |k: &str, v: &str| println!("{k:<18}{v}");
    row("Your server", &config.name);
    row("Key fingerprint", &links.server().short());
    let r = routes(config);
    for k in [Kind::Home, Kind::Vpn, Kind::Public] {
        let of: Vec<_> = r.iter().filter(|r| r.kind == k).map(|r| &*r.url).collect();
        let none = if of.is_empty() { "not set up" } else { "" };
        row(
            match k {
                Kind::Home => "Home network",
                Kind::Vpn => "VPN",
                Kind::Public => "Away from home",
            },
            &format!("{}{none}", of.join(", ")),
        );
    }
    row("Linked devices", &links.devices()?.len().to_string());
    for p in links.peers()? {
        row(
            "Linked server",
            &match &p.problem {
                None => format!("{}, last copied {}", p.name, ago(p.last_ok)),
                Some(e) => format!("{}, not copying: {e}", p.name),
            },
        );
    }
    Ok(())
}

/// One row of the connection test.
fn check(ok: Option<bool>, what: &str, note: &str) {
    let mark = match ok {
        Some(true) => '✓',
        Some(false) => '✗',
        None => '–',
    };
    println!("{}", format!("{mark} {what:<27}{note}").trim_end());
}

async fn test(config: &Config, links: &Links) -> Res<()> {
    let peers = links.peers()?;
    if peers.is_empty() {
        let any = |k| routes(config).iter().any(|r| r.kind == k);
        for k in [Kind::Home, Kind::Vpn, Kind::Public] {
            let set = any(k).then_some(true);
            let note = if set.is_some() {
                "set up"
            } else {
                "not set up. That's fine."
            };
            check(set, route_label(k), note);
        }
        println!(
            "\nThis server isn't linked to another one, so there's nothing to connect to.\nRun the test on a linked device to check this server from there."
        );
        return Ok(());
    }
    let mut good = true;
    for p in &peers {
        println!("{}", p.name);
        good &= test_peer(links, p).await?;
        println!();
    }
    if good {
        Ok(())
    } else {
        Err("Something above needs fixing.".into())
    }
}

async fn test_peer(links: &Links, p: &Peer) -> Res<bool> {
    let keys = links.peer_keys(&p.server)?;
    let mut reached = false;
    let (mut wrong, mut refused) = (false, false);
    for k in [Kind::Home, Kind::Vpn, Kind::Public] {
        let of: Vec<Route> = p.routes.iter().filter(|r| r.kind == k).cloned().collect();
        if of.is_empty() {
            check(None, route_label(k), "not set up. That's fine.");
            continue;
        }
        let expect = Expect::Pinned(p.server.clone());
        match Client::open(&of, false, expect, Some(keys.clone())).await {
            Ok(_) => {
                reached = true;
                check(Some(true), route_label(k), "answers");
            }
            Err(Error::WrongServer) => {
                wrong = true;
                check(Some(false), route_label(k), "another server answers there");
            }
            Err(Error::Refused) => {
                refused = true;
                check(Some(true), route_label(k), "answers");
            }
            // One route is enough; the others may only work elsewhere.
            Err(_) => check(None, route_label(k), "doesn't answer from here"),
        }
    }
    let known = reached || refused;
    if known {
        check(Some(true), "This is your server", "its key matches");
    } else if wrong {
        check(
            Some(false),
            "This is your server",
            "no: its key is different. Don't use this address.",
        );
    } else {
        check(
            Some(false),
            "This is your server",
            "can't tell: nothing answers. Check that it's on.",
        );
    }
    if refused {
        check(
            Some(false),
            "This device is approved",
            "no: it was removed there. Link again.",
        );
    }
    if !reached {
        return Ok(false);
    }
    check(Some(true), "This device is approved", "");
    check(Some(true), "Encryption", "");
    match &p.problem {
        None if p.last_ok.is_some() => {
            check(
                Some(true),
                "Sync",
                &format!("last copied {}", ago(p.last_ok)),
            );
        }
        None => check(None, "Sync", "hasn't copied yet. Is this server running?"),
        Some(e) => check(Some(false), "Sync", e),
    }
    if let Ok(c) = crate::mirror::reach(links, p).await {
        check(
            Some(true),
            &format!("Connected through: {}", route_label(c.route.kind)),
            "",
        );
    }
    Ok(p.problem.is_none())
}

fn devices(links: &Links) -> Res<()> {
    let list = links.devices()?;
    if list.is_empty() {
        println!("No linked devices yet. Run link-code to link one.");
        return Ok(());
    }
    println!(
        "{:<22}{:<16}{:<16}{:<18}{:<14}ID",
        "Name", "Permission", "Key", "Last seen", "Approved by"
    );
    for d in list {
        println!(
            "{:<22}{:<16}{:<16}{:<18}{:<14}{}",
            d.name,
            d.permission.label(),
            d.key,
            ago(d.last_seen),
            d.approved_by,
            &d.id[..8]
        );
    }
    Ok(())
}

fn revoke(links: &Links, name: &str, undo: bool) -> Res<()> {
    let is = |id: &str, n: &str| {
        n.eq_ignore_ascii_case(name) || (name.len() >= 4 && id.starts_with(name))
    };
    if undo {
        let hits: Vec<_> = links
            .removed()?
            .into_iter()
            .filter(|r| is(&r.id, &r.name))
            .collect();
        let [r] = &hits[..] else {
            return Err(format!(
                "No single device called \"{name}\" was removed in the last 7 days."
            )
            .into());
        };
        links.undo_remove(&r.id, "this server")?;
        println!("✓ {} is linked again.", r.name);
        return Ok(());
    }
    if let Ok(d) = links.find(name) {
        links.remove(&d.id, "this server")?;
        println!("✓ {} is cut off.", d.name);
        println!(
            "  Undo within 7 days: fluidmusic-server revoke --undo {}",
            &d.id[..8]
        );
        return Ok(());
    }
    let peers: Vec<_> = links
        .peers()?
        .into_iter()
        .filter(|p| is(&p.server, &p.name))
        .collect();
    if let [p] = &peers[..] {
        links.remove_peer(&p.server)?;
        println!(
            "✓ This server is no longer linked to {}. Copies made so far stay here.",
            p.name
        );
        println!(
            "  Also remove this server on {}: fluidmusic-server revoke",
            p.name
        );
        return Ok(());
    }
    Err(format!("There's no single linked device called \"{name}\". To see them all, run: fluidmusic-server devices").into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_addresses() {
        for (a, url) in [
            ("192.168.1.20", "http://192.168.1.20:8920"),
            ("192.168.1.20:9000/", "http://192.168.1.20:9000"),
            ("nas.local", "http://nas.local:8920"),
            ("music-api.example.com", "https://music-api.example.com"),
            ("http://10.0.0.2:8920", "http://10.0.0.2:8920"),
        ] {
            assert_eq!(typed_address(a)[0].url, url);
        }
    }

    #[test]
    fn the_terminal_qr_code_has_its_border() {
        let q = qr("fluidmusic://link?v=1").unwrap();
        let first = q.lines().next().unwrap().trim();
        assert!(first.chars().all(|c| c == '█'));
    }
}
