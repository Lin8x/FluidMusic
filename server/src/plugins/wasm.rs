//! The sandbox for plugins installed from a file: a WebAssembly module run by
//! wasmi (an interpreter, so it works the same on servers, phones and the
//! desktop app). A plugin gets no files, no clock and no network of its own.
//! It can only ask the host to fetch a page with `fm.http_get`, and the host
//! fetches it only from the sites the plugin listed and you allowed, over
//! HTTPS, at most a few times per call. Each call has a fuel (instruction)
//! budget, a memory cap and a time limit, so a plugin that hangs or crashes is
//! stopped and your music keeps playing.
//!
//! ABI (all strings are UTF-8, passed as pointer and length in the plugin's
//! own memory; results are packed as `(ptr << 32) | len` in an i64):
//! - the plugin exports `memory`, `fm_alloc(len: i32) -> i32` and one or more
//!   of `fm_search(ptr, len) -> i64`, `fm_import(ptr, len) -> i64`,
//!   `fm_lyrics(ptr, len) -> i64`. Each takes JSON and returns JSON.
//! - the host provides `fm.http_get(url_ptr, url_len) -> i64` (the response
//!   as JSON `{"status": 200, "body": "..."}`, or -1 when refused) and
//!   `fm.log(ptr, len)`.
//! - the manifest is a custom section named `fluidmusic` holding JSON.

use std::time::{Duration, Instant};

use wasmi::{
    Caller, Config, Engine, Extern, Linker, Module, Store, StoreLimits, StoreLimitsBuilder,
};

use super::Manifest;

/// Instructions one call may run (a few seconds of work).
pub const FUEL: u64 = 3_000_000_000;
/// Memory one plugin may use.
pub const MEMORY: usize = 64 * 1024 * 1024;
/// Pages a call may fetch, and how big each may be.
pub const MAX_FETCHES: usize = 8;
pub const MAX_BODY: usize = 4 * 1024 * 1024;
/// Wall-clock limit for one call, fetches included.
pub const TIME: Duration = Duration::from_secs(20);

/// Fetches a page for the plugin. Returns (status, body) or an error to show.
pub type Fetch = Box<dyn FnMut(&str) -> Result<(u16, String), String> + Send>;

struct Host {
    limits: StoreLimits,
    hosts: Vec<String>,
    fetch: Fetch,
    fetches: usize,
    started: Instant,
    log: Vec<String>,
    /// Pages fetched, for the Privacy log.
    pub fetched: Vec<String>,
}

/// The manifest inside a plugin file (custom section `fluidmusic`).
pub fn manifest_of(wasm: &[u8]) -> Result<Manifest, String> {
    let json =
        custom_section(wasm, "fluidmusic").ok_or("this file has no FluidMusic plugin manifest")?;
    let m: Manifest = serde_json::from_slice(json)
        .map_err(|e| format!("the plugin's manifest is damaged: {e}"))?;
    m.check()?;
    // Make sure it loads before anyone is asked to allow it.
    let engine = Engine::default();
    Module::new(&engine, wasm)
        .map_err(|e| format!("this isn't a plugin FluidMusic can run: {e}"))?;
    Ok(m)
}

/// Reads a custom section by name, without running anything.
fn custom_section<'a>(wasm: &'a [u8], name: &str) -> Option<&'a [u8]> {
    if wasm.len() < 8 || &wasm[0..4] != b"\0asm" {
        return None;
    }
    let mut i = 8;
    while i < wasm.len() {
        let id = wasm[i];
        i += 1;
        let (size, n) = leb(&wasm[i..])?;
        i += n;
        let end = i.checked_add(size)?;
        if end > wasm.len() {
            return None;
        }
        if id == 0 {
            let (nlen, n2) = leb(&wasm[i..end])?;
            let ns = i + n2;
            if ns + nlen <= end && &wasm[ns..ns + nlen] == name.as_bytes() {
                return Some(&wasm[ns + nlen..end]);
            }
        }
        i = end;
    }
    None
}

fn leb(b: &[u8]) -> Option<(usize, usize)> {
    let mut out = 0usize;
    for (i, byte) in b.iter().enumerate().take(5) {
        out |= ((byte & 0x7f) as usize) << (7 * i);
        if byte & 0x80 == 0 {
            return Some((out, i + 1));
        }
    }
    None
}

/// Whether `url` may be fetched for a plugin that listed `hosts`.
pub fn url_allowed(url: &str, hosts: &[String]) -> bool {
    let Ok(u) = url::Url::parse(url) else {
        return false;
    };
    if u.scheme() != "https" || u.port().is_some_and(|p| p != 443) || !u.username().is_empty() {
        return false;
    }
    let Some(url::Host::Domain(h)) = u.host() else {
        return false;
    };
    let h = h.trim_end_matches('.').to_ascii_lowercase();
    hosts.iter().any(|a| {
        let a = a.trim().trim_end_matches('.').to_ascii_lowercase();
        !a.is_empty() && (h == a || h.ends_with(&format!(".{a}")))
    })
}

fn read(caller: &Caller<'_, Host>, ptr: i32, len: i32) -> Result<String, wasmi::Error> {
    let mem = caller
        .get_export("memory")
        .and_then(Extern::into_memory)
        .ok_or_else(|| wasmi::Error::new("the plugin has no memory"))?;
    let (p, l) = (ptr as u32 as usize, len as u32 as usize);
    if l > MAX_BODY {
        return Err(wasmi::Error::new("too much data"));
    }
    let mut buf = vec![0u8; l];
    mem.read(caller, p, &mut buf)
        .map_err(|_| wasmi::Error::new("bad pointer"))?;
    String::from_utf8(buf).map_err(|_| wasmi::Error::new("not text"))
}

/// Copies `data` into the plugin through its `fm_alloc`; returns the packed pointer and length.
fn give(caller: &mut Caller<'_, Host>, data: &[u8]) -> Result<i64, wasmi::Error> {
    let alloc = caller
        .get_export("fm_alloc")
        .and_then(Extern::into_func)
        .ok_or_else(|| wasmi::Error::new("the plugin has no fm_alloc"))?
        .typed::<i32, i32>(&*caller)?;
    let ptr = alloc.call(&mut *caller, data.len() as i32)?;
    let mem = caller
        .get_export("memory")
        .and_then(Extern::into_memory)
        .ok_or_else(|| wasmi::Error::new("the plugin has no memory"))?;
    mem.write(&mut *caller, ptr as u32 as usize, data)
        .map_err(|_| wasmi::Error::new("bad pointer"))?;
    Ok(((ptr as u32 as i64) << 32) | data.len() as i64)
}

/// What a call gave back.
#[derive(Debug)]
pub struct Outcome {
    pub json: String,
    pub fetched: Vec<String>,
    pub log: Vec<String>,
}

/// Runs `func` (e.g. `fm_search`) in a fresh sandbox with `input` JSON.
/// Blocking: call it from `spawn_blocking`.
pub fn call(
    wasm: &[u8],
    hosts: &[String],
    func: &str,
    input: &str,
    fetch: Fetch,
) -> Result<Outcome, String> {
    call_with(wasm, hosts, func, input, fetch, FUEL)
}

fn call_with(
    wasm: &[u8],
    hosts: &[String],
    func: &str,
    input: &str,
    fetch: Fetch,
    fuel: u64,
) -> Result<Outcome, String> {
    let mut config = Config::default();
    config.consume_fuel(true);
    let engine = Engine::new(&config);
    let module = Module::new(&engine, wasm).map_err(|e| format!("couldn't load: {e}"))?;
    let host = Host {
        limits: StoreLimitsBuilder::new()
            .memory_size(MEMORY)
            .instances(1)
            .build(),
        hosts: hosts.to_vec(),
        fetch,
        fetches: 0,
        started: Instant::now(),
        log: Vec::new(),
        fetched: Vec::new(),
    };
    let mut store = Store::new(&engine, host);
    store.limiter(|h| &mut h.limits);
    store.set_fuel(fuel).map_err(|e| e.to_string())?;
    let mut linker = <Linker<Host>>::new(&engine);
    linker
        .func_wrap(
            "fm",
            "http_get",
            |mut caller: Caller<'_, Host>, ptr: i32, len: i32| -> Result<i64, wasmi::Error> {
                let url = read(&caller, ptr, len)?;
                let h = caller.data_mut();
                if h.started.elapsed() > TIME {
                    return Err(wasmi::Error::new("Timed out"));
                }
                if h.fetches >= MAX_FETCHES || !url_allowed(&url, &h.hosts) {
                    return Ok(-1);
                }
                h.fetches += 1;
                h.fetched.push(url.clone());
                let reply = match (h.fetch)(&url) {
                    Ok((status, mut body)) => {
                        if body.len() > MAX_BODY {
                            let mut cut = MAX_BODY;
                            while !body.is_char_boundary(cut) {
                                cut -= 1;
                            }
                            body.truncate(cut);
                        }
                        serde_json::json!({ "status": status, "body": body })
                    }
                    Err(e) => serde_json::json!({ "status": 0, "error": e }),
                };
                give(&mut caller, reply.to_string().as_bytes())
            },
        )
        .map_err(|e| e.to_string())?;
    linker
        .func_wrap(
            "fm",
            "log",
            |mut caller: Caller<'_, Host>, ptr: i32, len: i32| -> Result<(), wasmi::Error> {
                let s = read(&caller, ptr, len)?;
                let h = caller.data_mut();
                if h.log.len() < 50 {
                    h.log.push(s.chars().take(500).collect());
                }
                Ok(())
            },
        )
        .map_err(|e| e.to_string())?;
    let instance = linker
        .instantiate_and_start(&mut store, &module)
        .map_err(|e| format!("couldn't start: {e}"))?;
    let f = instance
        .get_typed_func::<(i32, i32), i64>(&store, func)
        .map_err(|_| format!("the plugin can't do {func}"))?;
    let alloc = instance
        .get_typed_func::<i32, i32>(&store, "fm_alloc")
        .map_err(|_| "the plugin has no fm_alloc".to_string())?;
    let memory = instance
        .get_memory(&store, "memory")
        .ok_or("the plugin has no memory")?;
    let ptr = alloc
        .call(&mut store, input.len() as i32)
        .map_err(|e| crash(&e))?;
    memory
        .write(&mut store, ptr as u32 as usize, input.as_bytes())
        .map_err(|_| "the plugin gave a bad pointer".to_string())?;
    let packed = f
        .call(&mut store, (ptr, input.len() as i32))
        .map_err(|e| crash(&e))?;
    if store.data().started.elapsed() > TIME {
        return Err("Timed out".into());
    }
    let (p, l) = (
        (packed as u64 >> 32) as usize,
        (packed as u64 & 0xffff_ffff) as usize,
    );
    if l > MAX_BODY {
        return Err("the plugin answered with too much data".into());
    }
    let mut out = vec![0u8; l];
    memory
        .read(&store, p, &mut out)
        .map_err(|_| "the plugin gave a bad pointer".to_string())?;
    let json = String::from_utf8(out).map_err(|_| "the plugin's answer isn't text".to_string())?;
    let h = store.into_data();
    Ok(Outcome {
        json,
        fetched: h.fetched,
        log: h.log,
    })
}

fn crash(e: &wasmi::Error) -> String {
    let s = e.to_string();
    if s.contains("fuel") {
        "It used too much processing time".into()
    } else if s.contains("Timed out") {
        "Timed out".into()
    } else {
        format!("It crashed ({})", s.chars().take(120).collect::<String>())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tiny plugin written in WebAssembly text: its search fetches a page
    /// from the one site it may use and returns what it got.
    const ECHO: &str = r#"
      (module
        (import "fm" "http_get" (func $get (param i32 i32) (result i64)))
        (memory (export "memory") 2)
        (global $top (mut i32) (i32.const 1024))
        (data (i32.const 0) "https://music.example.org/q")
        (data (i32.const 64) "https://evil.example.net/x")
        (func (export "fm_alloc") (param $n i32) (result i32)
          (local $p i32)
          (local.set $p (global.get $top))
          (global.set $top (i32.add (global.get $top) (local.get $n)))
          (local.get $p))
        ;; Returns the page from the allowed site, after trying one it may not use.
        (func (export "fm_search") (param i32 i32) (result i64)
          (drop (call $get (i32.const 64) (i32.const 26)))
          (call $get (i32.const 0) (i32.const 27)))
        (func (export "fm_spin") (param i32 i32) (result i64)
          (loop $l (br $l))
          (i64.const 0)))
    "#;

    fn wasm() -> Vec<u8> {
        wat::parse_str(ECHO).unwrap()
    }

    #[test]
    fn only_listed_sites_over_https() {
        let hosts = vec!["example.org".to_string()];
        assert!(url_allowed("https://example.org/a", &hosts));
        assert!(url_allowed("https://music.example.org/a", &hosts));
        assert!(!url_allowed("http://example.org/a", &hosts));
        assert!(!url_allowed("https://example.org.evil.net/a", &hosts));
        assert!(!url_allowed("https://notexample.org/a", &hosts));
        assert!(!url_allowed("https://127.0.0.1/a", &hosts));
        assert!(!url_allowed("https://example.org:8443/a", &hosts));
        assert!(!url_allowed("https://user@example.org/a", &hosts));
    }

    #[test]
    fn fetches_only_what_it_may() {
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let s2 = seen.clone();
        let fetch: Fetch = Box::new(move |u| {
            s2.lock().unwrap().push(u.to_string());
            Ok((200, "hello".into()))
        });
        let out = call(&wasm(), &["example.org".into()], "fm_search", "{}", fetch).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out.json).unwrap();
        assert_eq!(v["status"], 200);
        assert_eq!(v["body"], "hello");
        assert_eq!(
            *seen.lock().unwrap(),
            vec!["https://music.example.org/q".to_string()]
        );
        assert_eq!(out.fetched, vec!["https://music.example.org/q".to_string()]);
    }

    #[test]
    fn a_plugin_that_hangs_is_stopped() {
        let fetch: Fetch = Box::new(|_| Ok((200, String::new())));
        let t = Instant::now();
        let err = call_with(&wasm(), &[], "fm_spin", "{}", fetch, 50_000_000).unwrap_err();
        assert!(err.contains("processing time"), "{err}");
        assert!(t.elapsed() < Duration::from_secs(120));
    }

    #[test]
    fn missing_functions_and_manifests() {
        let fetch: Fetch = Box::new(|_| Ok((200, String::new())));
        assert!(
            call(&wasm(), &[], "fm_import", "{}", fetch)
                .unwrap_err()
                .contains("can't do")
        );
        assert!(
            manifest_of(&wasm())
                .unwrap_err()
                .contains("no FluidMusic plugin manifest")
        );
    }
}
