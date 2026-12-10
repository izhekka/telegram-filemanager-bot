use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use grammers_client::sender::UpdatesConfiguration;
use grammers_client::session::storages::SqliteSession;
use grammers_client::{Client, SenderPool};
use grammers_session::Session as _;
use grammers_session::types::{PeerId, PeerRef};
use grammers_session::updates::UpdatesLike;
use tokio::sync::mpsc;

use crate::resolver::{self, Resolution, SessionView};
use crate::types::TgConfig;

#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    #[error("session auth failed: {0}")]
    Auth(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("rpc: {0}")]
    Rpc(String),
    #[error("session: {0}")]
    Session(String),
}

pub fn session_path(app_data: &Path) -> PathBuf {
    app_data.join("session.sqlite")
}

/// Per-server MTProto session file. Each server deployment has its own bot
/// credentials, so sessions must never be shared across servers. The legacy
/// unnamed `session.sqlite` (single-server era) is NOT adopted: bot sign-in is
/// silent and automatic, so a fresh session costs nothing user-visible — the
/// legacy file remains the libsql warmup db opened at app setup.
pub fn session_path_for(app_data: &Path, server_id: &str) -> PathBuf {
    app_data.join(format!("session-{server_id}.sqlite"))
}

/// Open the persisted session; a corrupt/unreadable file is deleted and reopened
/// fresh (silent re-auth on next launch — spec §4.3).
pub async fn open_or_create(path: &Path) -> Result<Arc<SqliteSession>, SessionError> {
    if path.exists() {
        match SqliteSession::open(path).await {
            Ok(session) => return Ok(Arc::new(session)),
            Err(_) => std::fs::remove_file(path)?, // corrupt: silent re-auth (spec §4.3)
        }
    }
    SqliteSession::open(path)
        .await
        .map(Arc::new)
        .map_err(|e| SessionError::Auth(format!("open session: {e}")))
}

/// The connected engine: the client plus the updates channel from the runner.
pub struct Engine {
    pub client: Client,
    /// grammers hands the pool's raw-updates receiver out of `connect`;
    /// nothing consumes it today (peer learning flows through the handle).
    #[allow(dead_code)]
    pub updates: mpsc::Receiver<UpdatesLike>,
}

/// Boot the sender pool, spawn its runner, sign in as the bot.
pub async fn connect(
    api_id: i64,
    api_hash: &str,
    bot_token: &str,
    session: Arc<SqliteSession>,
) -> Result<Engine, SessionError> {
    let pool = SenderPool::new(session, api_id as i32);
    let SenderPool {
        runner,
        updates,
        handle,
    } = pool;
    tokio::spawn(runner.run());
    let client = Client::new(handle);

    if !client
        .is_authorized()
        .await
        .map_err(|e| SessionError::Rpc(e.to_string()))?
    {
        client
            .bot_sign_in(bot_token, api_hash)
            .await
            .map_err(|e| SessionError::Auth(e.to_string()))?;
    }

    Ok(Engine { client, updates })
}

pub struct SessionViewAdapter(pub Arc<SqliteSession>);

#[async_trait]
impl SessionView for SessionViewAdapter {
    async fn peer_ref(&self, id: PeerId) -> Option<PeerRef> {
        // The session's lookup: a Result<Option<PeerRef>> flattened to Option.
        self.0.peer_ref(id).await.ok().flatten()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_path_for_names_per_server_file() {
        let dir = Path::new("/tmp/appdata");
        assert_eq!(
            session_path_for(dir, "srv-1"),
            dir.join("session-srv-1.sqlite")
        );
    }
}

/// Spec §4.2 scripted seeding fallback: with the webhook deleted, the MTProto
/// session is the only update consumer; wait for one message from the target
/// chat, then re-register the webhook (never leave it deleted). The session
/// should learn the peer from the received updates so steady-state resolution
/// takes the cached path. Live-verified in Task 15.
/// Wired only if the ambient cached peer resolution ever fails in the field
/// (spec §4.2); see apps/desktop/docs/architecture.md.
#[allow(dead_code)]
pub async fn seed_peer_via_webhook_toggle(
    cfg: &TgConfig,
    base_url: &str,
    session: Arc<SqliteSession>,
    chat_id: i64,
    client: Client,
    updates: mpsc::Receiver<UpdatesLike>,
) -> Result<PeerRef, SessionError> {
    let http = reqwest::Client::new();
    let api = format!("https://api.telegram.org/bot{}", cfg.bot_token);

    // Webhook down: the MTProto session becomes the only update consumer.
    let res = http
        .post(format!("{api}/deleteWebhook"))
        .json(&serde_json::json!({ "drop_pending_updates": false }))
        .send()
        .await
        .map_err(|e| SessionError::Rpc(format!("deleteWebhook: {e}")))?;
    if !res.status().is_success() {
        return Err(SessionError::Rpc(format!(
            "deleteWebhook: {}",
            res.status()
        )));
    }

    let mut stream = client
        .stream_updates(updates, UpdatesConfiguration::default())
        .await
        .map_err(|e| SessionError::Rpc(e.to_string()))?;
    let view = SessionViewAdapter(Arc::clone(&session));
    let deadline = Instant::now() + Duration::from_secs(60);

    loop {
        match tokio::time::timeout_at(tokio::time::Instant::from_std(deadline), stream.next()).await
        {
            Err(_) => {
                // Re-register the webhook even on failure — never leave it deleted.
                let _ = re_register_webhook(&http, &api, base_url, cfg).await;
                return Err(SessionError::Auth(
                    "seeding timed out waiting for a message".into(),
                ));
            }
            Ok(Err(e)) => {
                let _ = re_register_webhook(&http, &api, base_url, cfg).await;
                return Err(SessionError::Rpc(format!("updates stream: {e}")));
            }
            Ok(Ok(_update)) => {
                // A message arrived; the session may now know the chat's peer.
                match resolver::resolve(&view, chat_id).await {
                    Ok(Resolution::Cached(r)) => {
                        let _ = re_register_webhook(&http, &api, base_url, cfg).await;
                        return Ok(r);
                    }
                    // Still ambient, or the chat_id itself is invalid: keep
                    // waiting until the deadline; the webhook is restored there.
                    Ok(Resolution::Ambient(_)) => {}
                    Err(e) => {
                        let _ = re_register_webhook(&http, &api, base_url, cfg).await;
                        return Err(SessionError::Session(format!("seeding: {e}")));
                    }
                }
            }
        }
    }
}

/// Restore the production webhook exactly as the server plan's
/// `buildSetWebhookPayload` pins it (spec §5.2).
#[allow(dead_code)] // helper of seed_peer_via_webhook_toggle
async fn re_register_webhook(
    http: &reqwest::Client,
    api: &str,
    base_url: &str,
    cfg: &TgConfig,
) -> Result<(), SessionError> {
    let payload = serde_json::json!({
        "url": format!("{}/api/webhook", base_url.trim_end_matches('/')),
        "secret_token": cfg.webhook_secret,
        "allowed_updates": ["message", "edited_message", "channel_post", "edited_channel_post"],
        "drop_pending_updates": false,
        "max_connections": 40,
    });
    let res = http
        .post(format!("{api}/setWebhook"))
        .json(&payload)
        .send()
        .await
        .map_err(|e| SessionError::Rpc(format!("setWebhook: {e}")))?;
    if !res.status().is_success() {
        return Err(SessionError::Rpc(format!("setWebhook: {}", res.status())));
    }
    Ok(())
}
