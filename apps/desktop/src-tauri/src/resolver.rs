use async_trait::async_trait;
use grammers_session::types::{PeerId, PeerRef};

/// Bot API chat_id -> MTProto PeerId (spec §4.2 / Global Constraints).
///
/// grammers-session 0.12 bit-packs `PeerId` in the Bot API dialog id format,
/// so the library performs the mapping itself (supergroup/channel ids carry the
/// `-100…` prefix, basic groups are plain negatives, users are positive).
/// Fallible: a malformed catalog row must fail its item, never panic (which
/// would abort the whole queue task with no feedback).
pub fn peer_from_chat_id(chat_id: i64) -> Result<PeerId, String> {
    PeerId::from_bot_api_dialog_id(chat_id).ok_or_else(|| format!("invalid chat_id: {chat_id}"))
}

pub enum Resolution {
    Cached(PeerRef),
    /// The session has no hash for the chat (ambient lookups carry hash 0 —
    /// callers that need a usable ref go through `resolve_or_learn`).
    Ambient,
}

/// Mirror of grammers' session lookup so tests can mock it.
#[async_trait]
pub trait SessionView: Send + Sync {
    async fn peer_ref(&self, id: PeerId) -> Option<PeerRef>;
}

pub async fn resolve(view: &dyn SessionView, chat_id: i64) -> Result<Resolution, String> {
    let id = peer_from_chat_id(chat_id)?;
    Ok(match view.peer_ref(id).await {
        Some(r) => Resolution::Cached(r),
        None => Resolution::Ambient,
    })
}

/// Resolve to a usable `PeerRef`, learning the access hash on a cache miss.
///
/// A session that has never seen an update from a chat has no hash for it;
/// an ambient ref carries hash 0 and Telegram rejects it with
/// CHANNEL_INVALID for bots (this broke thumb fetches AND downloads on
/// fresh per-server sessions). `learn` bridges that gap:
/// `client.resolve_peer(ambient_ref)` — `channels.getChannels` accepts
/// hash 0 for chats the account is a member of, and its response is
/// auto-cached into the session (grammers `auto_cache_peers`), so the
/// re-lookup returns a usable ref.
pub async fn resolve_or_learn<F, Fut>(
    view: &dyn SessionView,
    chat_id: i64,
    learn: F,
) -> Result<PeerRef, String>
where
    F: FnOnce(PeerRef) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let id = peer_from_chat_id(chat_id)?;
    if let Some(r) = view.peer_ref(id).await {
        return Ok(r);
    }
    learn(id.to_ambient_ref()).await?;
    view.peer_ref(id)
        .await
        .ok_or_else(|| format!("peer unresolvable even after learning: {chat_id}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use grammers_session::types::PeerKind;

    struct FakeView {
        hit: bool,
    }

    #[async_trait]
    impl SessionView for FakeView {
        async fn peer_ref(&self, id: PeerId) -> Option<PeerRef> {
            if self.hit {
                // Any PeerRef is fine for asserting the variant.
                Some(id.to_ambient_ref())
            } else {
                None
            }
        }
    }

    #[test]
    fn supergroup_mapping_strips_100_prefix() {
        let id = peer_from_chat_id(-1001234567890).unwrap();
        assert!(matches!(id.kind(), PeerKind::Channel));
        assert_eq!(id.bare_id_unchecked(), 1234567890);
    }

    #[test]
    fn basic_group_and_user_mapping() {
        let chat = peer_from_chat_id(-42).unwrap();
        assert!(matches!(chat.kind(), PeerKind::Chat));
        assert_eq!(chat.bare_id_unchecked(), 42);

        let user = peer_from_chat_id(42).unwrap();
        assert!(matches!(user.kind(), PeerKind::User));
        assert_eq!(user.bare_id_unchecked(), 42);
    }

    #[test]
    fn invalid_chat_id_is_an_error_not_a_panic() {
        // 0 and the -1000000000000 range hole are not valid Bot API dialog ids;
        // a malformed row must fail its item, never kill the queue task.
        assert!(peer_from_chat_id(0).is_err());
        assert!(peer_from_chat_id(-1_000_000_000_000).is_err());
    }

    #[tokio::test]
    async fn resolve_prefers_cache_and_falls_back_to_ambient() {
        assert!(matches!(
            resolve(&FakeView { hit: true }, -1001234567890)
                .await
                .unwrap(),
            Resolution::Cached(_)
        ));
        assert!(matches!(
            resolve(&FakeView { hit: false }, -1001234567890)
                .await
                .unwrap(),
            Resolution::Ambient
        ));
        assert!(resolve(&FakeView { hit: true }, 0).await.is_err());
    }

    // --- resolve_or_learn (hash learning on cache miss) ---

    /// Misses the first lookup, hits afterwards — models "learn populated
    /// the session".
    struct LearnOnceView(std::sync::atomic::AtomicUsize);

    #[async_trait]
    impl SessionView for LearnOnceView {
        async fn peer_ref(&self, id: PeerId) -> Option<PeerRef> {
            use std::sync::atomic::Ordering;
            let n = self.0.fetch_add(1, Ordering::SeqCst);
            if n == 0 {
                None
            } else {
                Some(id.to_ambient_ref())
            }
        }
    }

    #[tokio::test]
    async fn resolve_or_learn_uses_cache_without_learning() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let learns = AtomicUsize::new(0);
        let r = resolve_or_learn(&FakeView { hit: true }, -1001234567890, |_| {
            learns.fetch_add(1, Ordering::SeqCst);
            async { Ok(()) }
        })
        .await;
        assert!(r.is_ok());
        assert_eq!(learns.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn resolve_or_learn_learns_once_on_miss() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let learns = AtomicUsize::new(0);
        let r = resolve_or_learn(&LearnOnceView(std::sync::atomic::AtomicUsize::new(0)), -1001234567890, |_| {
            learns.fetch_add(1, Ordering::SeqCst);
            async { Ok(()) }
        })
        .await;
        assert!(r.is_ok(), "learn populated the session: {r:?}");
        assert_eq!(learns.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn resolve_or_learn_fails_when_learning_fails() {
        let r = resolve_or_learn(&FakeView { hit: false }, -1001234567890, |_| async {
            Err("CHANNEL_INVALID".to_string())
        })
        .await;
        assert!(r.is_err());
    }

    #[tokio::test]
    async fn resolve_or_learn_fails_when_peer_still_missing_after_learn() {
        // `learn` "succeeds" but the session still has no peer: unusable.
        let r = resolve_or_learn(&FakeView { hit: false }, -1001234567890, |_| async {
            Ok(())
        })
        .await;
        assert!(r.is_err());
    }
}
