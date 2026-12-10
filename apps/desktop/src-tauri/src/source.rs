use std::sync::Arc;

use async_trait::async_trait;
use grammers_client::Client;
use grammers_client::sender::InvocationError;

use crate::dl_utils::CHUNK_SIZE;
use crate::resolver;
use crate::session::SessionViewAdapter;

#[derive(Debug, Clone)]
pub struct SourceInfo {
    pub size: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum SourceError {
    #[error("flood wait {0}s")]
    FloodWait(i64),
    #[error("transport: {0}")]
    Transport(String),
}

#[async_trait]
pub trait DownloadSource: Send + Sync {
    /// Ok(None) => message gone/deleted (spec §4.6).
    async fn fetch_size(
        &self,
        chat_id: i64,
        message_id: i64,
    ) -> Result<Option<SourceInfo>, SourceError>;
    /// Stream the media's bytes starting AFTER `skip` chunks of CHUNK_SIZE.
    fn chunk_stream<'a>(
        &'a self,
        chat_id: i64,
        message_id: i64,
        skip: u32,
    ) -> std::pin::Pin<Box<dyn futures::Stream<Item = Result<Vec<u8>, SourceError>> + Send + 'a>>;
}

pub struct GrammersSource {
    pub client: Client,
    pub view: Arc<SessionViewAdapter>,
}

fn flood_seconds(text: &str) -> Option<i64> {
    // "FLOOD_WAIT_120" style messages: digits right after the marker.
    let after = text.split("FLOOD_WAIT").nth(1)?;
    let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

pub(crate) fn map_invoke_err(e: InvocationError) -> SourceError {
    // Prefer the native RpcError{code: 420, value: Some(secs)} — the string
    // fallback only fires on real FLOOD_WAIT errors that bypass the struct path.
    // (Spec §4: flood-waits surface as code 420 with a seconds value.)
    if let InvocationError::Rpc(rpc) = &e
        && rpc.code == 420
        && let Some(secs) = rpc.value
    {
        return SourceError::FloodWait(secs as i64);
    }
    let text = e.to_string();
    if let Some(secs) = flood_seconds(&text) {
        return SourceError::FloodWait(secs);
    }
    SourceError::Transport(text)
}

async fn resolve_peer(
    client: &Client,
    view: &SessionViewAdapter,
    chat_id: i64,
) -> Result<grammers_session::types::PeerRef, SourceError> {
    resolver::resolve_or_learn(view, chat_id, |ambient| {
        let client = client.clone();
        async move {
            client
                .resolve_peer(ambient)
                .await
                .map(|_| ())
                .map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(SourceError::Transport)
}

#[async_trait]
impl DownloadSource for GrammersSource {
    async fn fetch_size(
        &self,
        chat_id: i64,
        message_id: i64,
    ) -> Result<Option<SourceInfo>, SourceError> {
        let peer = resolve_peer(&self.client, &self.view, chat_id).await?;
        let messages = self
            .client
            .get_messages_by_id(peer, &[message_id as i32])
            .await
            .map_err(map_invoke_err)?;
        let Some(message) = messages.into_iter().next().flatten() else {
            return Ok(None); // deleted / not retrievable (spec §4.6)
        };
        let Some(media) = message.media() else {
            return Ok(None); // exists but has no media: treat as gone
        };
        // Media::size() -> Option<usize> (grammers 0.12).
        let size = media
            .size()
            .ok_or_else(|| SourceError::Transport("media has no known size".into()))?;
        Ok(Some(SourceInfo {
            size: size as u64,
        }))
    }

    fn chunk_stream<'a>(
        &'a self,
        chat_id: i64,
        message_id: i64,
        skip: u32,
    ) -> std::pin::Pin<Box<dyn futures::Stream<Item = Result<Vec<u8>, SourceError>> + Send + 'a>>
    {
        // mpsc forwarder: a spawned task fetches the message and forwards chunks.
        let (tx, rx) = tokio::sync::mpsc::channel::<Result<Vec<u8>, SourceError>>(4);
        let client = self.client.clone();
        let view = self.view.clone();
        tokio::spawn(async move {
            let peer = match resolve_peer(&client, &view, chat_id).await {
                Ok(p) => p,
                Err(e) => {
                    let _ = tx.send(Err(e)).await;
                    return;
                }
            };
            let messages = match client.get_messages_by_id(peer, &[message_id as i32]).await {
                Ok(m) => m,
                Err(e) => {
                    let _ = tx.send(Err(map_invoke_err(e))).await;
                    return;
                }
            };
            let Some(message) = messages.into_iter().next().flatten() else {
                let _ = tx
                    .send(Err(SourceError::Transport("message gone".into())))
                    .await;
                return;
            };
            let Some(media) = message.media() else {
                let _ = tx
                    .send(Err(SourceError::Transport("no media".into())))
                    .await;
                return;
            };
            let mut iter = client
                .iter_download(&media)
                .chunk_size(CHUNK_SIZE as i32)
                .skip_chunks(skip as i32);
            loop {
                match iter.next().await {
                    Ok(Some(chunk)) => {
                        if tx.send(Ok(chunk)).await.is_err() {
                            break; // receiver dropped (download cancelled/queue dropped)
                        }
                    }
                    Ok(None) => break,
                    Err(e) => {
                        let _ = tx.send(Err(map_invoke_err(e))).await;
                        break;
                    }
                }
            }
        });
        // Flatten the receiver into a Stream using only the `futures` crate.
        Box::pin(futures::stream::unfold(rx, |mut rx| async move {
            rx.recv().await.map(|item| (item, rx))
        }))
    }
}
