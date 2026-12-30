//! The parts of Cloudflare's API that "Connect away from home" uses.
//!
//! It only ever adds: a tunnel, one address, one rule and passes, and it takes
//! away only what it added. Lists that Cloudflare replaces as a whole are read
//! first and sent back with one entry more or less.

use std::time::Duration;

use fluidmusic_vault::lock::Secret;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const API: &str = "https://api.cloudflare.com/client/v4";
const MADE_BY: &str = "Made by FluidMusic";
const RULE: &str = "FluidMusic: only linked devices";
const RULES: &str = "rulesets/phases/http_request_firewall_custom/entrypoint";
/// How long a device's pass lasts. Devices renew it by themselves.
const PASS_DAYS: u32 = 365;

/// What went wrong, in words the person can act on.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CfError {
    #[error("Cloudflare doesn’t know this token. Copy it again, or make a new one.")]
    Token,
    #[error("This token can’t {0}. One box was unticked on the token page.")]
    Missing(&'static str),
    #[error("Can’t reach Cloudflare. Check this server’s internet connection.")]
    Net,
    #[error(
        "Your Cloudflare plan has no room for another rule. Delete one you don’t use, then try again."
    )]
    NoRoom,
    #[error("Cloudflare gave out all the passes your plan allows. Remove devices you don’t use.")]
    NoPasses,
    #[error("Cloudflare said no: {0}")]
    Said(String),
}

type Res<T> = Result<T, CfError>;

#[derive(Deserialize)]
struct Envelope {
    #[serde(default)]
    success: bool,
    #[serde(default)]
    errors: Vec<Problem>,
    #[serde(default)]
    result: Value,
}

#[derive(Deserialize)]
struct Problem {
    #[serde(default)]
    code: i64,
    #[serde(default)]
    message: String,
}

pub struct Cloudflare {
    http: reqwest::Client,
    base: String,
    token: Secret,
}

/// A domain in the account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Domain {
    pub id: String,
    pub name: String,
    pub account: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rule {
    pub ruleset: String,
    pub rule: String,
}

pub struct Issued {
    pub id: String,
    pub certificate: String,
}

/// Parts that go into an address must be plain ids.
fn plain(id: &str) -> Res<&str> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if ok {
        Ok(id)
    } else {
        Err(CfError::Said("an id it gave makes no sense".into()))
    }
}

fn text(v: &Value, key: &str) -> Res<String> {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| CfError::Said("its answer was incomplete".into()))
}

/// Blocks everyone without a good pass at `host`, and touches nothing else.
pub fn gate_expression(host: &str) -> String {
    format!(
        "(http.host eq \"{host}\" and (not cf.tls_client_auth.cert_verified or cf.tls_client_auth.cert_revoked))"
    )
}

impl Cloudflare {
    pub fn new(http: reqwest::Client, base: &str, token: Secret) -> Self {
        Self {
            http,
            base: base.trim_end_matches('/').to_owned(),
            token,
        }
    }

    /// One call. `to` says what it's for, for when the token isn't allowed.
    /// Nothing about the token ever ends up in an error.
    async fn call(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
        to: &'static str,
    ) -> Res<Value> {
        let mut r = self
            .http
            .request(method, format!("{}/{path}", self.base))
            .timeout(Duration::from_secs(30))
            .bearer_auth(self.token.expose());
        if let Some(b) = body {
            r = r.json(&b);
        }
        let r = r.send().await.map_err(|_| CfError::Net)?;
        let status = r.status().as_u16();
        let e: Envelope = match r.json().await {
            Ok(e) => e,
            Err(_) if status >= 500 => return Err(CfError::Net),
            Err(_) => return Err(CfError::Said(format!("it answered with {status}"))),
        };
        if e.success && status < 400 {
            return Ok(e.result);
        }
        let code = e.errors.first().map_or(0, |p| p.code);
        Err(match (status, code) {
            // 1000, 6003, 6111: not a token at all. 10000 with 403 is a good
            // token without the right box.
            (_, 1000 | 6003 | 6111 | 9106 | 9107) | (401, _) => CfError::Token,
            (403, _) => CfError::Missing(to),
            (_, 1445) => CfError::NoPasses,
            _ => CfError::Said(e.errors.first().map_or_else(
                || format!("error {status}"),
                |p| p.message.chars().take(200).collect(),
            )),
        })
    }

    async fn get(&self, path: &str, to: &'static str) -> Res<Value> {
        self.call(Method::GET, path, None, to).await
    }

    /// The domains this token can see.
    pub async fn domains(&self) -> Res<Vec<Domain>> {
        let mut out = Vec::new();
        for page in 1..=20 {
            let v = self
                .get(
                    &format!("zones?status=active&per_page=50&page={page}"),
                    "see your domains",
                )
                .await?;
            let list = v.as_array().cloned().unwrap_or_default();
            let n = list.len();
            for z in list {
                out.push(Domain {
                    id: plain(&text(&z, "id")?)?.to_owned(),
                    name: text(&z, "name")?,
                    account: plain(&text(&z["account"], "id")?)?.to_owned(),
                });
            }
            if n < 50 {
                break;
            }
        }
        Ok(out)
    }

    /// Looks at everything the setup needs, so a missing box is found before
    /// anything is made.
    pub async fn can_set_up(&self, d: &Domain) -> Res<()> {
        self.get(
            &format!("accounts/{}/cfd_tunnel?per_page=1", d.account),
            "create the tunnel",
        )
        .await?;
        self.get(
            &format!("zones/{}/dns_records?per_page=5", d.id),
            "add your address",
        )
        .await?;
        self.can_make_passes(&d.id).await?;
        self.rules(&d.id).await.map(|_| ())
    }

    pub async fn can_make_passes(&self, zone: &str) -> Res<()> {
        self.get(
            &format!("zones/{zone}/client_certificates?per_page=5"),
            "give devices their passes",
        )
        .await
        .map(|_| ())
    }

    /// Whether this token can do more than add and remove passes.
    pub async fn more_than_passes(&self, d: &Domain) -> bool {
        for path in [
            format!("accounts/{}/cfd_tunnel?per_page=1", d.account),
            format!("zones/{}/dns_records?per_page=5", d.id),
            format!("zones/{}/{RULES}", d.id),
            "user/tokens".to_owned(),
        ] {
            match self.get(&path, "").await {
                Ok(_) => return true,
                Err(CfError::Said(_)) if path.ends_with(RULES) => return true,
                Err(_) => {}
            }
        }
        false
    }

    /// Whether this token can do far more than the setup needs.
    pub async fn more_than_setup(&self, d: &Domain) -> bool {
        for path in [
            "user/tokens".to_owned(),
            format!("accounts/{}/members?per_page=5", d.account),
        ] {
            if self.get(&path, "").await.is_ok() {
                return true;
            }
        }
        false
    }

    // ---------- the tunnel ----------

    /// Creates a tunnel with a name that's still free. Returns its id and name.
    pub async fn make_tunnel(&self, account: &str) -> Res<(String, String)> {
        const TO: &str = "create the tunnel";
        let v = self
            .get(
                &format!("accounts/{account}/cfd_tunnel?is_deleted=false&per_page=100"),
                TO,
            )
            .await?;
        let taken: Vec<&str> = v
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t["name"].as_str())
            .collect();
        let name = (1..)
            .map(|n| match n {
                1 => "FluidMusic".to_owned(),
                n => format!("FluidMusic {n}"),
            })
            .find(|n| !taken.contains(&&**n))
            .expect("a free number");
        let t = self
            .call(
                Method::POST,
                &format!("accounts/{account}/cfd_tunnel"),
                Some(json!({ "name": name, "config_src": "cloudflare" })),
                TO,
            )
            .await?;
        Ok((plain(&text(&t, "id")?)?.to_owned(), name))
    }

    /// Sends `host` to `service`, and nothing else anywhere.
    pub async fn route_tunnel(
        &self,
        account: &str,
        tunnel: &str,
        host: &str,
        service: &str,
    ) -> Res<()> {
        self.call(
            Method::PUT,
            &format!("accounts/{account}/cfd_tunnel/{tunnel}/configurations"),
            Some(json!({ "config": { "ingress": [
                { "hostname": host, "service": service },
                { "service": "http_status:404" },
            ]}})),
            "create the tunnel",
        )
        .await
        .map(|_| ())
    }

    /// What cloudflared needs to run it.
    pub async fn tunnel_token(&self, account: &str, tunnel: &str) -> Res<Secret> {
        let v = self
            .get(
                &format!("accounts/{account}/cfd_tunnel/{tunnel}/token"),
                "create the tunnel",
            )
            .await?;
        v.as_str()
            .filter(|t| !t.is_empty())
            .map(Secret::new)
            .ok_or_else(|| CfError::Said("its answer was incomplete".into()))
    }

    pub async fn tunnel_up(&self, account: &str, tunnel: &str) -> Res<bool> {
        let v = self
            .get(
                &format!("accounts/{account}/cfd_tunnel/{tunnel}"),
                "create the tunnel",
            )
            .await?;
        Ok(matches!(v["status"].as_str(), Some("healthy" | "degraded")))
    }

    pub async fn delete_tunnel(&self, account: &str, tunnel: &str) -> Res<()> {
        self.call(
            Method::DELETE,
            &format!("accounts/{account}/cfd_tunnel/{tunnel}"),
            None,
            "remove the tunnel",
        )
        .await
        .map(|_| ())
    }

    // ---------- the address ----------

    /// Whether something already uses this name.
    pub async fn name_taken(&self, zone: &str, host: &str) -> Res<bool> {
        let v = self
            .get(
                &format!("zones/{zone}/dns_records?name={host}"),
                "add your address",
            )
            .await?;
        Ok(v.as_array().is_some_and(|a| !a.is_empty()))
    }

    /// Adds the address. Fails when the name is in use; it never changes a
    /// record that's there.
    pub async fn add_name(&self, zone: &str, host: &str, tunnel: &str) -> Res<String> {
        let v = self
            .call(
                Method::POST,
                &format!("zones/{zone}/dns_records"),
                Some(json!({
                    "type": "CNAME",
                    "name": host,
                    "content": format!("{tunnel}.cfargotunnel.com"),
                    "proxied": true,
                    "comment": MADE_BY,
                })),
                "add your address",
            )
            .await?;
        Ok(plain(&text(&v, "id")?)?.to_owned())
    }

    pub async fn remove_name(&self, zone: &str, record: &str) -> Res<()> {
        self.call(
            Method::DELETE,
            &format!("zones/{zone}/dns_records/{record}"),
            None,
            "remove your address",
        )
        .await
        .map(|_| ())
    }

    // ---------- the gate ----------

    /// Asks for a pass at `host` (`on`), or stops asking. The list is
    /// replaced as a whole, so the other addresses on it go along.
    pub async fn ask_for_passes(&self, zone: &str, host: &str, on: bool) -> Res<()> {
        const TO: &str = "give devices their passes";
        let path = format!("zones/{zone}/certificate_authorities/hostname_associations");
        let v = self.get(&path, TO).await?;
        let mut hosts: Vec<String> = v["hostnames"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|h| h.as_str().map(str::to_owned))
            .collect();
        if hosts.iter().any(|h| h == host) == on {
            return Ok(());
        }
        if on {
            hosts.push(host.to_owned());
        } else {
            hosts.retain(|h| h != host);
        }
        self.call(Method::PUT, &path, Some(json!({ "hostnames": hosts })), TO)
            .await
            .map(|_| ())
    }

    /// The domain's own rules: the ruleset's id, or `None` before the first.
    async fn rules(&self, zone: &str) -> Res<Option<Value>> {
        match self
            .get(&format!("zones/{zone}/{RULES}"), "block strangers")
            .await
        {
            Ok(v) => Ok(Some(v)),
            Err(e @ (CfError::Token | CfError::Missing(_) | CfError::Net)) => Err(e),
            // "could not find entrypoint ruleset"
            Err(_) => Ok(None),
        }
    }

    /// Adds the rule that blocks strangers, after the ones already there.
    pub async fn add_gate(&self, zone: &str, host: &str) -> Res<Rule> {
        const TO: &str = "block strangers";
        let rule = json!({
            "description": RULE,
            "expression": gate_expression(host),
            "action": "block",
            "enabled": true,
        });
        let sent = match self.rules(zone).await? {
            Some(set) => {
                let id = text(&set, "id")?;
                let path = format!("zones/{zone}/rulesets/{}/rules", plain(&id)?);
                self.call(Method::POST, &path, Some(rule), TO).await
            }
            None => {
                let set = json!({
                    "name": "default",
                    "kind": "zone",
                    "phase": "http_request_firewall_custom",
                    "rules": [rule],
                });
                let path = format!("zones/{zone}/rulesets");
                self.call(Method::POST, &path, Some(set), TO).await
            }
        };
        let set = sent.map_err(|e| match e {
            CfError::Said(m) if m.contains("maximum") || m.contains("exceed") => CfError::NoRoom,
            e => e,
        })?;
        let want = gate_expression(host);
        let rule = set["rules"]
            .as_array()
            .into_iter()
            .flatten()
            .rfind(|r| r["expression"] == want.as_str())
            .ok_or_else(|| CfError::Said("the rule wasn’t saved".into()))?;
        Ok(Rule {
            ruleset: plain(&text(&set, "id")?)?.to_owned(),
            rule: plain(&text(rule, "id")?)?.to_owned(),
        })
    }

    pub async fn remove_gate(&self, zone: &str, r: &Rule) -> Res<()> {
        self.call(
            Method::DELETE,
            &format!("zones/{zone}/rulesets/{}/rules/{}", r.ruleset, r.rule),
            None,
            "remove the rule",
        )
        .await
        .map(|_| ())
    }

    // ---------- passes ----------

    pub async fn issue(&self, zone: &str, csr: &str) -> Res<Issued> {
        let v = self
            .call(
                Method::POST,
                &format!("zones/{zone}/client_certificates"),
                Some(json!({ "csr": csr, "validity_days": PASS_DAYS })),
                "give devices their passes",
            )
            .await?;
        Ok(Issued {
            id: plain(&text(&v, "id")?)?.to_owned(),
            certificate: text(&v, "certificate")?,
        })
    }

    pub const fn pass_secs() -> i64 {
        PASS_DAYS as i64 * 24 * 60 * 60
    }

    pub async fn revoke(&self, zone: &str, id: &str) -> Res<()> {
        self.call(
            Method::DELETE,
            &format!("zones/{zone}/client_certificates/{}", plain(id)?),
            None,
            "remove a device’s pass",
        )
        .await
        .map(|_| ())
    }
}
