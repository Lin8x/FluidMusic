//! `fluidmusic-server away`: "Connect away from home" on the command line.
//! The steps are the ones in the apps, from guide/away.json.

use std::io::IsTerminal;
use std::time::{Duration, Instant};

use fluidmusic_vault::lock::Secret;

use crate::away::{self, GUIDE, Plan, REMOTE_PORT, Step, Way, WayKind};
use crate::cloudflare::CfError;
use crate::config::Config;
use crate::link_cli::{check, prompt, yes};
use crate::links::Links;

type Res<T> = crate::anyhow_like::Result<T>;

#[derive(clap::Subcommand)]
pub enum Command {
    /// Set up Cloudflare: a tunnel, one address, and a gate that only linked
    /// devices get through. Asks for a setup token, or reads it from standard
    /// input.
    Cloudflare,
    /// Show the steps for one way to connect.
    Guide {
        /// cloudflare, cfmanual, own, vpn, other or domain.
        way: String,
    },
    /// Add an address you set up yourself. It's kept once this server answers
    /// there.
    Add {
        /// cloudflare, own, vpn, other or domain.
        way: String,
        address: String,
    },
    /// Test every way in from outside.
    Test,
    /// Turn a way to connect off.
    Off {
        /// cloudflare, own, vpn, other or domain.
        way: String,
    },
}

fn guide() -> serde_json::Value {
    serde_json::from_str(GUIDE).expect("the guide is part of the program")
}

fn kind(s: &str) -> Res<WayKind> {
    WayKind::parse(&s.to_lowercase())
        .ok_or_else(|| "Pick one of cloudflare, own, vpn, other or domain.".into())
}

pub async fn run(c: &Config, links: &Links, cmd: Option<Command>) -> Res<()> {
    match cmd {
        None => {
            overview(c);
            Ok(())
        }
        Some(Command::Cloudflare) => cloudflare(c, links).await,
        Some(Command::Guide { way }) => steps(c, &way),
        Some(Command::Add { way, address }) => add(c, links, kind(&way)?, &address).await,
        Some(Command::Test) => test(c, links).await,
        Some(Command::Off { way }) => off(c, links, kind(&way)?).await,
    }
}

fn s(v: &serde_json::Value) -> &str {
    v.as_str().unwrap_or_default()
}

fn overview(c: &Config) {
    let ways = away::ways(&c.data_dir);
    for w in &ways {
        println!("{:<26}{}", w.kind.name(), w.url);
    }
    if ways.is_empty() {
        println!("FluidMusic only works at home now. Ways to connect away from home:\n");
    } else {
        println!("\nOther ways to connect:\n");
    }
    for m in guide()["methods"].as_array().into_iter().flatten() {
        let tag = m["tag"].as_str().map(|t| format!(" ({t})"));
        println!(
            "{:<13}{}{}",
            s(&m["id"]),
            s(&m["name"]),
            tag.unwrap_or_default()
        );
        println!("{:<13}{}", "", s(&m["line"]));
        if let Some(w) = m["warn"].as_str() {
            println!("{:<13}{w}", "");
        }
    }
    println!("\nRun away cloudflare to set it up, or away guide and a name for the others.");
}

fn steps(c: &Config, id: &str) -> Res<()> {
    let g = guide();
    let m = g["methods"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|m| m["id"] == id)
        .ok_or("There’s no guide with that name. Run away to see them.")?;
    println!("{}\n{}", s(&m["name"]), s(&m["line"]));
    if let Some(w) = m["warn"].as_str() {
        println!("{w}");
    }
    println!(
        "\nYou need   {}\nTakes      {}\n",
        s(&m["need"]),
        s(&m["time"])
    );
    let list = if id == "cloudflare" {
        &g["easy"]
    } else {
        &m["steps"]
    };
    let port = c.remote_bind.map_or(REMOTE_PORT, |r| r.port());
    let mut n = 0;
    for x in list.as_array().into_iter().flatten() {
        n += 1;
        println!("{n}. {}\n   {}", s(&x["title"]), s(&x["text"]));
        if let Some(w) = x["why"].as_str() {
            println!("   {w}");
        }
        if let Some(u) = x["open"][1].as_str() {
            println!("   {u}");
        }
        for p in x["copy"].as_array().into_iter().flatten() {
            let v = s(&p[1]).replace("{target}", &away::target(port));
            println!("   {}: {}", s(&p[0]), v.replace('\n', "\n   "));
        }
    }
    match (id, m["address"].as_str()) {
        ("cloudflare", _) => println!("\nStart with: fluidmusic-server away cloudflare"),
        (_, Some(a)) => println!(
            "{}. Give FluidMusic the address\n   fluidmusic-server away add {} {a}",
            n + 1,
            s(&m["kind"])
        ),
        _ => {}
    }
    Ok(())
}

/// Asks for a secret without showing it. From standard input when there's no
/// terminal, one on each line.
fn secret(text: &str) -> Option<Secret> {
    let tty = std::io::stdin().is_terminal();
    let echo = |on: &str| {
        if tty {
            let _ = std::process::Command::new("stty").arg(on).status();
        }
    };
    echo("-echo");
    let v = prompt(text);
    echo("echo");
    println!();
    v.filter(|t| !t.is_empty()).map(Secret::from)
}

/// The link that opens Cloudflare's token page with the boxes ticked.
pub fn token_link(boxes: &serde_json::Value, name: &str) -> String {
    let keys: Vec<_> = boxes
        .as_array()
        .into_iter()
        .flatten()
        .map(|b| serde_json::json!({ "key": b["key"], "type": b["type"] }))
        .collect();
    url::Url::parse_with_params(
        "https://dash.cloudflare.com/profile/api-tokens",
        [
            ("permissionGroupKeys", &*serde_json::json!(keys).to_string()),
            ("accountId", "*"),
            ("zoneId", "all"),
            ("name", name),
        ],
    )
    .expect("a fixed address")
    .into()
}

/// In words: an error that reaches `main` is printed for programmers.
fn words(e: CfError) -> String {
    e.to_string()
}

async fn cloudflare(c: &Config, links: &Links) -> Res<()> {
    if let Some(e) = away::no_easy(c) {
        return Err(e.into());
    }
    if away::ways(&c.data_dir)
        .iter()
        .any(|w| w.cloudflare.is_some())
    {
        return Err("Cloudflare is already set up here. Run away off cloudflare first.".into());
    }
    let g = guide();
    let links_of = &g["links"];
    println!("1. {}", s(&g["easy"][0]["title"]));
    println!(
        "   {}\n   {}\n",
        s(&g["easy"][0]["text"]),
        s(&links_of["account"])
    );
    println!("2. {}", s(&g["easy"][1]["title"]));
    println!("   {}", s(&g["easy"][1]["text"]));
    println!("   {}\n", token_link(&g["token"], "FluidMusic setup"));
    let token = secret("Setup token (hidden): ").ok_or("No token given.")?;
    let cf = away::client(c, token);
    let domains = cf.domains().await.map_err(words)?;
    let d = match &domains[..] {
        [] => return Err("This token sees no domain. Add one to your Cloudflare account first, or make a new token.".into()),
        [d] => d.clone(),
        all => {
            for (i, d) in all.iter().enumerate() {
                println!("{:>3}  {}", i + 1, d.name);
            }
            prompt("Which domain? Type its number: ")
                .and_then(|n| n.parse::<usize>().ok())
                .and_then(|n| all.get(n.checked_sub(1)?))
                .cloned()
                .ok_or("That number isn’t in the list.")?
        }
    };
    if cf.more_than_setup(&d).await {
        println!("This token can do more than it needs to. It works, but delete it afterwards.");
    }
    cf.can_set_up(&d).await.map_err(words)?;
    let host = away::free_host(&cf, &d).await.map_err(words)?;

    println!("\nA small key for the gate");
    println!("Your server keeps it to give each device its own pass, and to cut off a lost one.");
    println!("Pick only {} on that page.", d.name);
    println!("{}\n", token_link(&g["small"], "FluidMusic device passes"));
    let pass_key = secret("Small key (hidden, empty for no gate): ");
    if let Some(k) = &pass_key {
        let cf = away::client(c, k.clone());
        cf.can_make_passes(&d.id).await.map_err(words)?;
        if cf.more_than_passes(&d).await
            && !yes("This key can do more than it needs to. Keep it anyway? (y/n) ")
        {
            return Err(
                "Stopped, and nothing was changed. Make a smaller key, then start again.".into(),
            );
        }
    }

    println!(
        "\nThis will be created for {}. Nothing else changes.",
        d.name
    );
    println!("  A tunnel called FluidMusic");
    println!("  {host}, the address your apps use");
    println!(
        "  {}",
        if pass_key.is_some() {
            "A gate on that address: only devices you linked get through"
        } else {
            "No gate. Your server turns strangers away itself"
        }
    );
    if !yes("Create it? (y/n) ") {
        return Err("Stopped, and nothing was changed.".into());
    }
    let port = c.remote_bind.map_or(REMOTE_PORT, |r| r.port());
    let w = away::set_up(
        Plan {
            cf: &cf,
            links,
            dir: &c.data_dir,
            domain: d,
            host,
            port,
            service: away::service(c, port),
            pass_key,
        },
        &|step| {
            println!(
                "{}",
                match step {
                    Step::Tunnel => "Creating the tunnel…",
                    Step::Gate => "Putting up the gate…",
                    Step::Address => "Adding your address…",
                    Step::Connect => "Connecting…",
                }
            );
        },
    )
    .await?;
    println!("Connecting…");
    let up = away::wait_up(&cf, &w, Duration::from_secs(90)).await;
    println!("\nNow delete the setup token in Cloudflare. FluidMusic doesn’t keep it.");
    println!("{}\n", s(&links_of["tokens"]));
    if !up {
        return Err("The tunnel isn’t connected yet. The server starts it: check that it’s running, then run away test.".into());
    }
    if show(c, links, &w, true).await? {
        println!("\nYou can now use FluidMusic anywhere. Your linked devices know already.");
        Ok(())
    } else {
        Err(
            "It’s set up, but something above needs fixing. Run away test again in a minute."
                .into(),
        )
    }
}

async fn add(c: &Config, links: &Links, kind: WayKind, address: &str) -> Res<()> {
    let ways = away::ways(&c.data_dir);
    let old = ways.into_iter().find(|w| w.kind == kind);
    if old.as_ref().is_some_and(|w| w.cloudflare.is_some()) {
        return Err("Run away off cloudflare first.".into());
    }
    let url = away::read_address(kind, address)?;
    let w = Way {
        kind,
        url: url.clone(),
        cloudflare: None,
    };
    // The running server opens the way in when it sees the address, so it's
    // written down first, and taken back if it leads nowhere.
    away::put(&c.data_dir, w)?;
    println!("Checking {url}…");
    let until = Instant::now() + Duration::from_secs(15);
    let end = loop {
        match away::prove(c, links, &url).await {
            Ok(()) => break Ok(()),
            Err(e) if Instant::now() > until => break Err(e),
            Err(_) => tokio::time::sleep(Duration::from_secs(2)).await,
        }
    };
    if let Err(e) = end {
        match old {
            Some(o) => away::put(&c.data_dir, o)?,
            None => {
                away::turn_off(c, links, kind).await?;
            }
        }
        return Err(format!("{e} It wasn’t added.").into());
    }
    println!("✓ This server answers there. Your linked devices know already.");
    Ok(())
}

async fn show(c: &Config, links: &Links, w: &Way, patient: bool) -> Res<bool> {
    let rows = away::test_way(c, links, w, patient, None).await?;
    for r in &rows {
        check(r.ok, &r.what, &r.note);
    }
    Ok(rows.iter().all(|r| r.ok == Some(true)))
}

async fn test(c: &Config, links: &Links) -> Res<()> {
    let ways = away::ways(&c.data_dir);
    if ways.is_empty() {
        println!("Nothing is set up. Run away to see the ways to connect.");
        return Ok(());
    }
    let mut good = true;
    for w in &ways {
        println!("{} ({})", w.kind.name(), w.url);
        good &= show(c, links, w, false).await?;
        println!();
    }
    if good {
        Ok(())
    } else {
        Err("Something above needs fixing.".into())
    }
}

async fn off(c: &Config, links: &Links, kind: WayKind) -> Res<()> {
    let left = away::turn_off(c, links, kind).await?;
    println!("✓ {} is off.", kind.name());
    if let Some(t) = left {
        println!("In Cloudflare these do nothing now. You can delete them:");
        println!("  the tunnel “{}”, and the address {}", t.name, t.host);
        if t.has_gate() {
            println!("  the security rule “FluidMusic: only linked devices”");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_guide_leads_somewhere() {
        let g = guide();
        for m in g["methods"].as_array().unwrap() {
            for k in ["name", "line", "need", "time", "cost", "ports", "sees"] {
                assert!(m[k].is_string(), "{k}");
            }
            if let Some(a) = m["address"].as_str().filter(|a| !a.contains('…')) {
                let k = WayKind::parse(s(&m["kind"])).unwrap();
                away::read_address(k, a).unwrap();
            }
            steps(&Config::default(), s(&m["id"])).unwrap();
        }
        let l = token_link(&g["small"], "x y");
        assert!(
            l.contains("ssl_and_certificates") && !l.contains(' '),
            "{l}"
        );
    }
}
