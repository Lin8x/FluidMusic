//! Finds FluidMusic servers on the local network (they announce themselves
//! with mDNS as `_fluidmusic._tcp`), so people can pick one instead of typing
//! an address.

use serde::Serialize;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Found {
    pub id: String,
    pub name: String,
    pub url: String,
    pub version: String,
}

/// Browses for up to `ms` milliseconds (at most 5 s).
#[tauri::command]
pub async fn find_servers(ms: Option<u64>) -> Result<Vec<Found>, String> {
    let wait = Duration::from_millis(ms.unwrap_or(2500).min(5000));
    tauri::async_runtime::spawn_blocking(move || browse(wait))
        .await
        .map_err(|e| e.to_string())?
}

fn browse(wait: Duration) -> Result<Vec<Found>, String> {
    let daemon =
        mdns_sd::ServiceDaemon::new().map_err(|e| format!("Can't search the network: {e}"))?;
    let rx = daemon
        .browse("_fluidmusic._tcp.local.")
        .map_err(|e| format!("Can't search the network: {e}"))?;
    let start = Instant::now();
    let mut out: Vec<Found> = Vec::new();
    while let Some(left) = wait.checked_sub(start.elapsed()) {
        let Ok(ev) = rx.recv_timeout(left) else { break };
        if let mdns_sd::ServiceEvent::ServiceResolved(info) = ev {
            let prop = |k: &str| info.get_property_val_str(k).unwrap_or("").to_owned();
            let id = prop("id");
            // Prefer IPv4; skip IPv6 link-local addresses (a browser can't use them without a zone).
            let addrs: Vec<std::net::IpAddr> = info
                .get_addresses()
                .iter()
                .map(|a| a.to_ip_addr())
                .collect();
            let addr = addrs.iter().find(|a| a.is_ipv4()).or_else(|| {
                addrs.iter().find(|a| matches!(a, std::net::IpAddr::V6(v6) if (v6.segments()[0] & 0xffc0) != 0xfe80))
            });
            let Some(addr) = addr else { continue };
            let host = if addr.is_ipv6() {
                format!("[{addr}]")
            } else {
                addr.to_string()
            };
            let f = Found {
                name: Some(prop("name"))
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| "FluidMusic".into()),
                url: format!("http://{host}:{}", info.get_port()),
                version: prop("version"),
                id,
            };
            match out.iter_mut().find(|o| o.id == f.id) {
                // A later answer may add the IPv4 address.
                Some(o) if o.url.contains('[') && !f.url.contains('[') => *o = f,
                Some(_) => {}
                None => out.push(f),
            }
        }
    }
    let _ = daemon.shutdown();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

#[cfg(test)]
mod tests {
    /// Needs a FluidMusic server announcing on this network:
    /// cargo test -- --ignored finds_a_server
    #[test]
    #[ignore]
    fn finds_a_server() {
        let found = super::browse(std::time::Duration::from_secs(4)).unwrap();
        println!("{found:?}");
        assert!(!found.is_empty());
    }
}
