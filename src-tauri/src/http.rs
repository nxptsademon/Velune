//! One shared, lazily-created HTTP agent (lyrics + remote album art).
//!
//! Created on first use only, so users who never fetch anything online never
//! pay for TLS setup. Uses the OS certificate store and honours proxy env vars.

use std::sync::OnceLock;
use std::time::Duration;

use ureq::tls::{RootCerts, TlsConfig};
use ureq::Agent;

pub fn agent() -> &'static Agent {
    static AGENT: OnceLock<Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        let config = Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(8)))
            .user_agent(concat!(
                "Velune/",
                env!("CARGO_PKG_VERSION"),
                " (desktop lyrics widget; https://github.com/nxptsademon/velune)"
            ))
            .tls_config(
                TlsConfig::builder()
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .build();
        Agent::new_with_config(config)
    })
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
/// GET a URL and return the body bytes, refusing bodies above `limit`.
pub fn get_bytes(url: &str, limit: u64) -> Option<Vec<u8>> {
    let mut resp = agent().get(url).call().ok()?;
    resp.body_mut().with_config().limit(limit).read_to_vec().ok()
}
