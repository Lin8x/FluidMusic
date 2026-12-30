//! Where a request came from.
//!
//! The server can listen twice: a LAN listener (`bind`) and a remote listener
//! (`remote_bind`) that only the tunnel or reverse proxy can reach. Trust is
//! decided by which listener a request arrived on, never by its headers.
//!
//! Forwarding headers (`Forwarded`, `X-Forwarded-For`, `CF-Connecting-IP`,
//! `X-Real-IP`) are read only when the connection comes from an address in
//! `trusted_proxies`, and only to find the client's address for rate
//! limiting. A request through a tunnel or proxy, or from another container on
//! a shared Docker network, never counts as "this computer".

use std::net::IpAddr;

use axum::http::HeaderMap;

/// Which listener a request arrived on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Listener {
    /// The home network listener (`bind`).
    Lan,
    /// The listener for the tunnel or reverse proxy (`remote_bind`).
    Remote,
}

impl Listener {
    pub fn is_remote(self) -> bool {
        self == Listener::Remote
    }
}

/// A list of proxy addresses and networks, like `172.20.0.2` or `10.0.0.0/8`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProxyList(Vec<(IpAddr, u8)>);

#[derive(Debug, thiserror::Error)]
#[error("invalid trusted proxy {0:?}: expected an IP address or a network like 10.0.0.0/8")]
pub struct ProxyListError(pub String);

impl ProxyList {
    /// Parses entries separated by commas or whitespace.
    pub fn parse(text: &str) -> Result<Self, ProxyListError> {
        Self::from_entries(text.split([',', ' ', '\n', '\t']).filter(|s| !s.is_empty()))
    }

    pub fn from_entries<'a>(
        entries: impl IntoIterator<Item = &'a str>,
    ) -> Result<Self, ProxyListError> {
        let mut out = Vec::new();
        for e in entries {
            let e = e.trim();
            let bad = || ProxyListError(e.to_owned());
            let (ip, bits) = match e.split_once('/') {
                Some((ip, bits)) => (
                    ip.parse::<IpAddr>().map_err(|_| bad())?,
                    bits.parse::<u8>().map_err(|_| bad())?,
                ),
                None => {
                    let ip = e.parse::<IpAddr>().map_err(|_| bad())?;
                    (ip, if ip.is_ipv4() { 32 } else { 128 })
                }
            };
            let max = if ip.is_ipv4() { 32 } else { 128 };
            if bits > max {
                return Err(bad());
            }
            out.push((ip, bits));
        }
        Ok(ProxyList(out))
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn contains(&self, ip: IpAddr) -> bool {
        let ip = canonical(ip);
        self.0
            .iter()
            .any(|&(net, bits)| in_net(ip, canonical(net), bits))
    }
}

/// IPv4-mapped IPv6 addresses (`::ffff:10.0.0.1`) compare as IPv4.
fn canonical(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(ip),
        v4 => v4,
    }
}

fn in_net(ip: IpAddr, net: IpAddr, bits: u8) -> bool {
    match (ip, net) {
        (IpAddr::V4(a), IpAddr::V4(n)) => {
            let mask = if bits == 0 {
                0
            } else {
                u32::MAX << (32 - bits as u32)
            };
            u32::from(a) & mask == u32::from(n) & mask
        }
        (IpAddr::V6(a), IpAddr::V6(n)) => {
            let mask = if bits == 0 {
                0
            } else {
                u128::MAX << (128 - bits as u32)
            };
            u128::from(a) & mask == u128::from(n) & mask
        }
        _ => false,
    }
}

/// The client's address, for rate limiting only.
///
/// When `peer` (the TCP connection's address) isn't a trusted proxy, it's the
/// answer and every forwarding header is ignored. When it is, the forwarding
/// chain is read from the right, skipping trusted proxies, and the first
/// address that isn't one is the client. Unparseable values fall back to
/// `peer`.
pub fn client_ip(peer: IpAddr, headers: &HeaderMap, trusted: &ProxyList) -> IpAddr {
    if !trusted.contains(peer) {
        return peer;
    }
    let chain = forwarded_chain(headers);
    if !chain.is_empty() {
        // Rightmost first: the hop our trusted proxy saw.
        for ip in chain.iter().rev() {
            if !trusted.contains(*ip) {
                return *ip;
            }
        }
        // Every hop is a trusted proxy: the leftmost is the furthest one.
        return chain[0];
    }
    for name in ["cf-connecting-ip", "x-real-ip"] {
        if let Some(ip) = headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| parse_ip(v.trim()))
        {
            return ip;
        }
    }
    peer
}

/// The `for=` addresses from `Forwarded`, or else `X-Forwarded-For`, in order.
/// An unparseable entry ends the chain there (nothing to its left is used).
fn forwarded_chain(headers: &HeaderMap) -> Vec<IpAddr> {
    let mut out = Vec::new();
    let fwd: Vec<&str> = headers
        .get_all("forwarded")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .collect();
    if !fwd.is_empty() {
        for elem in fwd.iter().flat_map(|v| v.split(',')) {
            let ip = elem.split(';').find_map(|pair| {
                let (k, v) = pair.trim().split_once('=')?;
                k.trim().eq_ignore_ascii_case("for").then(|| v.trim())
            });
            match ip.and_then(parse_ip) {
                Some(ip) => out.push(ip),
                None => out.clear(),
            }
        }
        return out;
    }
    for v in headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|v| v.to_str().ok())
    {
        for part in v.split(',') {
            match parse_ip(part.trim()) {
                Some(ip) => out.push(ip),
                None => out.clear(),
            }
        }
    }
    out
}

/// Parses `1.2.3.4`, `"[2001:db8::1]:443"`, `1.2.3.4:80` and `2001:db8::1`.
fn parse_ip(v: &str) -> Option<IpAddr> {
    let v = v.trim_matches('"');
    if let Ok(ip) = v.parse() {
        return Some(ip);
    }
    if let Some(rest) = v.strip_prefix('[') {
        return rest.split(']').next()?.parse().ok();
    }
    if let Ok(sa) = v.parse::<std::net::SocketAddr>() {
        return Some(sa.ip());
    }
    None
}

/// True only for a request on the LAN listener from a loopback address that
/// isn't a trusted proxy and carries no forwarding headers: someone on this
/// computer itself. Tunnels, proxies and neighbouring containers never are.
pub fn is_this_computer(
    listener: Listener,
    peer: IpAddr,
    headers: &HeaderMap,
    trusted: &ProxyList,
) -> bool {
    listener == Listener::Lan
        && canonical(peer).is_loopback()
        && !trusted.contains(peer)
        && ![
            "forwarded",
            "x-forwarded-for",
            "cf-connecting-ip",
            "x-real-ip",
        ]
        .iter()
        .any(|h| headers.contains_key(*h))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }
    fn h(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut m = HeaderMap::new();
        for (k, v) in pairs {
            m.append(*k, HeaderValue::from_str(v).unwrap());
        }
        m
    }

    #[test]
    fn parses_lists_and_networks() {
        let l = ProxyList::parse("172.20.0.2, 10.0.0.0/8 fd00::/8").unwrap();
        assert!(l.contains(ip("172.20.0.2")));
        assert!(!l.contains(ip("172.20.0.3")));
        assert!(l.contains(ip("10.9.8.7")));
        assert!(l.contains(ip("::ffff:10.1.1.1")));
        assert!(l.contains(ip("fd12::1")));
        assert!(!l.contains(ip("2001:db8::1")));
        assert!(ProxyList::parse("10.0.0.0/33").is_err());
        assert!(ProxyList::parse("proxy.lan").is_err());
        assert!(ProxyList::parse("").unwrap().is_empty());
    }

    #[test]
    fn spoofed_headers_from_untrusted_addresses_are_ignored() {
        let trusted = ProxyList::parse("172.20.0.2").unwrap();
        let spoof = h(&[
            ("x-forwarded-for", "127.0.0.1"),
            ("cf-connecting-ip", "127.0.0.1"),
            ("x-real-ip", "127.0.0.1"),
            ("forwarded", "for=127.0.0.1"),
        ]);
        assert_eq!(
            client_ip(ip("198.51.100.7"), &spoof, &trusted),
            ip("198.51.100.7")
        );
        // With no trusted proxies at all, nothing is ever read.
        assert_eq!(
            client_ip(ip("172.20.0.2"), &spoof, &ProxyList::default()),
            ip("172.20.0.2")
        );
    }

    #[test]
    fn trusted_proxies_give_the_client_address() {
        let trusted = ProxyList::parse("172.20.0.0/16").unwrap();
        let p = ip("172.20.0.2");
        // A client can prepend lies; only the hop our proxy saw counts.
        let xff = h(&[("x-forwarded-for", "127.0.0.1, 203.0.113.9")]);
        assert_eq!(client_ip(p, &xff, &trusted), ip("203.0.113.9"));
        let chain = h(&[("x-forwarded-for", "203.0.113.9, 172.20.0.5")]);
        assert_eq!(client_ip(p, &chain, &trusted), ip("203.0.113.9"));
        let fwd = h(&[("forwarded", "for=\"[2001:db8::7]:4711\";proto=https")]);
        assert_eq!(client_ip(p, &fwd, &trusted), ip("2001:db8::7"));
        let cf = h(&[("cf-connecting-ip", "198.51.100.20")]);
        assert_eq!(client_ip(p, &cf, &trusted), ip("198.51.100.20"));
        let real = h(&[("x-real-ip", "198.51.100.21")]);
        assert_eq!(client_ip(p, &real, &trusted), ip("198.51.100.21"));
        let junk = h(&[("x-forwarded-for", "nonsense")]);
        assert_eq!(client_ip(p, &junk, &trusted), p);
    }

    #[test]
    fn tunnels_proxies_and_neighbours_are_never_this_computer() {
        let trusted = ProxyList::parse("127.0.0.1, 172.20.0.2").unwrap();
        let none = HeaderMap::new();
        let empty = ProxyList::default();
        assert!(is_this_computer(
            Listener::Lan,
            ip("127.0.0.1"),
            &none,
            &empty
        ));
        assert!(is_this_computer(Listener::Lan, ip("::1"), &none, &empty));
        // Remote listener: never, whatever the address.
        assert!(!is_this_computer(
            Listener::Remote,
            ip("127.0.0.1"),
            &none,
            &empty
        ));
        // A proxy or tunnel on this computer (cloudflared on the host).
        assert!(!is_this_computer(
            Listener::Lan,
            ip("127.0.0.1"),
            &none,
            &trusted
        ));
        // Forwarding headers mean someone else is behind it.
        let fwd = h(&[("x-forwarded-for", "127.0.0.1")]);
        assert!(!is_this_computer(
            Listener::Lan,
            ip("127.0.0.1"),
            &fwd,
            &empty
        ));
        // Another container on a shared Docker network.
        assert!(!is_this_computer(
            Listener::Lan,
            ip("172.20.0.3"),
            &none,
            &empty
        ));
    }
}
