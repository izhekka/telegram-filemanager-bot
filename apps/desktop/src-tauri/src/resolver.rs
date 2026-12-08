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
    Ambient(PeerRef),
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
        None => Resolution::Ambient(id.to_ambient_ref()),
    })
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
            Resolution::Ambient(_)
        ));
        assert!(resolve(&FakeView { hit: true }, 0).await.is_err());
    }
}
