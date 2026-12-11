use std::fmt;

use serde::{Deserialize, Serialize};

use crate::types::{ApiError, FilesResponse, TgConfig};

// Deserialize (missing Option fields => None) because Task 12 passes this struct
// straight through as a tauri command argument (pre-flight ruling).
#[derive(Debug, Clone, Deserialize)]
pub struct ListParams {
    pub q: Option<String>,
    pub media_type: Option<String>,
    /// Comma-separated visibility filter (settings); server maps to `.in`.
    pub types: Option<String>,
    pub chat_id: Option<i64>,
    pub limit: i32,
    pub offset: i32,
}

impl Default for ListParams {
    fn default() -> Self {
        ListParams {
            q: None,
            media_type: None,
            types: None,
            chat_id: None,
            limit: 50,
            offset: 0,
        }
    }
}

impl fmt::Display for ListParams {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut parts: Vec<String> = Vec::new();
        if let Some(q) = &self.q {
            parts.push(format!("q={}", urlencode(q)));
        }
        if let Some(m) = &self.media_type {
            parts.push(format!("media_type={}", urlencode(m)));
        }
        if let Some(t) = &self.types {
            parts.push(format!("types={}", urlencode(t)));
        }
        if let Some(c) = self.chat_id {
            parts.push(format!("chat_id={c}"));
        }
        parts.push(format!("limit={}", self.limit));
        parts.push(format!("offset={}", self.offset));
        write!(f, "{}", parts.join("&"))
    }
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(*b as char),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// One row of `GET /api/chats` (group rows parent_id = 0, topic rows parent_id
/// = the group's chat id). Timestamps arrive but are unused — serde ignores
/// them on read; Serialize passes the row through to the webview.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ApiChatRow {
    pub id: i64,
    pub parent_id: i64,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LoginChat {
    pub id: i64,
    pub title: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LoginResponse {
    pub token: String,
    pub chat: LoginChat,
}

pub struct ArchiveClient {
    base: String,
    bearer: String,
    http: reqwest::Client,
}

impl ArchiveClient {
    pub fn new(base_url: &str, bearer: &str) -> Result<Self, ApiError> {
        let trimmed = base_url.trim().trim_end_matches('/');
        if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
            return Err(ApiError::Network(format!("invalid base URL: {base_url}")));
        }
        // 10s cap: a dead server must fail (status dot red) instead of hanging.
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .map_err(|e| ApiError::Network(e.to_string()))?;
        Ok(ArchiveClient {
            base: trimmed.to_string(),
            bearer: bearer.to_string(),
            http,
        })
    }

    async fn get_json<T: serde::de::DeserializeOwned>(
        &self,
        path_and_query: &str,
    ) -> Result<T, ApiError> {
        let url = format!("{}{}", self.base, path_and_query);
        let res = self
            .http
            .get(&url)
            .header("authorization", format!("Bearer {}", self.bearer))
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        let status = res.status().as_u16();
        let body = res
            .text()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        if !(200..300).contains(&status) {
            return Err(ApiError::from_status(status, &body));
        }
        serde_json::from_str(&body)
            .map_err(|e| ApiError::Server(format!("bad JSON from server: {e}")))
    }

    /// Swap a login code for an access token (`POST /api/login`, no auth).
    pub async fn login(&self, code: &str) -> Result<LoginResponse, ApiError> {
        let res = self
            .http
            .post(format!("{}/api/login", self.base))
            .json(&serde_json::json!({ "code": code }))
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        let status = res.status().as_u16();
        let body = res
            .text()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        if !(200..300).contains(&status) {
            return Err(ApiError::from_status(status, &body));
        }
        serde_json::from_str(&body)
            .map_err(|e| ApiError::Server(format!("bad JSON from server: {e}")))
    }

    pub async fn list_files(&self, p: &ListParams) -> Result<FilesResponse, ApiError> {
        self.get_json(&format!("/api/files?{p}")).await
    }

    pub async fn list_chats(&self) -> Result<Vec<ApiChatRow>, ApiError> {
        #[derive(serde::Deserialize)]
        struct ChatsResponse {
            data: Vec<ApiChatRow>,
        }
        let res: ChatsResponse = self.get_json("/api/chats").await?;
        Ok(res.data)
    }

    pub async fn get_config(&self) -> Result<TgConfig, ApiError> {
        self.get_json("/api/config").await
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn list_params_display_includes_types_param() {
        let p = ListParams {
            types: Some("video,link".into()),
            ..Default::default()
        };
        let q = format!("{p}");
        // Comma is escaped by urlencode; the server's searchParams decodes it.
        assert!(q.contains("types=video%2Clink"), "{q}");
        let d = ListParams::default();
        assert!(!format!("{d}").contains("types="));
    }

    use super::*;
    use axum::Router;
    use axum::routing::get as route_get;
    use axum::routing::post as route_post;

    async fn spawn_server(routes: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, routes).await.unwrap();
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn parses_a_files_response() {
        let row = serde_json::json!({
            "id": "0a1b2c3d-0000-4000-8000-000000000000",
            "chat_id": -1001234567890_i64,
            "message_id": 4821,
            "media_type": "video",
            "file_unique_id": "AQADUp8AAavI0Us",
            "file_name": "design-review-12.mp4",
            "mime_type": "video/mp4",
            "file_size": 486400000_i64,
            "media_group_id": "1327481290123",
            "sender_user_id": 987654321,
            "sender_name": "Yauheni",
            "caption": "Final cut — v2",
            "message_date": "2026-12-05T18:03:11.000Z",
            "created_at": "2026-12-05T18:03:12.400Z",
            "updated_at": "2026-12-05T18:03:12.400Z"
        });
        let routes = Router::new().route(
            "/api/files",
            route_get(move || async move {
                axum::Json(serde_json::json!({
                    "data": [row],
                    "pagination": { "total": 1337, "limit": 50, "offset": 0 }
                }))
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        let res = client.list_files(&ListParams::default()).await.unwrap();
        assert_eq!(
            res.data[0].file_name.as_deref(),
            Some("design-review-12.mp4")
        );
        assert_eq!(res.pagination.total, 1337);
    }

    #[tokio::test]
    async fn sends_bearer_header_and_builds_query() {
        // The server 401s unless the Authorization header is exactly "Bearer k1".
        let routes = Router::new().route(
            "/api/files",
            route_get(|req: axum::extract::Request| async move {
                let auth = req
                    .headers()
                    .get("authorization")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                if auth != "Bearer k1" {
                    return (
                        axum::http::StatusCode::UNAUTHORIZED,
                        axum::Json(serde_json::json!({
                            "error": { "code": "unauthorized", "message": "no" }
                        })),
                    );
                }
                (
                    axum::http::StatusCode::OK,
                    axum::Json(serde_json::json!({
                        "data": [],
                        "pagination": { "total": 0, "limit": 100, "offset": 50 }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let p = ListParams {
            q: Some("review".into()),
            media_type: Some("video".into()),
            types: None,
            chat_id: Some(-1001234567890),
            limit: 100,
            offset: 50,
        };
        // Wrong key => 401 through the client (proves the header is sent).
        let bad = ArchiveClient::new(&base, "wrong").unwrap();
        assert!(matches!(
            bad.list_files(&p).await,
            Err(ApiError::Unauthorized)
        ));
        // Right key => 200 through the client.
        let client = ArchiveClient::new(&base, "k1").unwrap();
        client.list_files(&p).await.unwrap();
        // Query building is pinned by Display.
        let qs = p.to_string();
        assert!(qs.contains("media_type=video"));
        assert!(qs.contains("q=review"));
        assert!(qs.contains("limit=100"));
        assert!(qs.contains("offset=50"));
        assert!(qs.contains("chat_id=-1001234567890"));
    }

    #[tokio::test]
    async fn maps_400_to_invalid_query() {
        let routes = Router::new().route(
            "/api/files",
            route_get(|| async {
                (
                    axum::http::StatusCode::BAD_REQUEST,
                    axum::Json(serde_json::json!({
                        "error": { "code": "invalid_query", "message": "media_type must be one of: x" }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        match client.list_files(&ListParams::default()).await {
            Err(ApiError::InvalidQuery(msg)) => assert!(msg.contains("media_type")),
            other => panic!("expected InvalidQuery, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn maps_500_config_missing() {
        let routes = Router::new().route(
            "/api/config",
            route_get(|| async {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    axum::Json(serde_json::json!({
                        "error": { "code": "config_missing", "message": "Server Telegram credentials are not configured" }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        match client.get_config().await {
            Err(ApiError::ConfigMissing) => {}
            other => panic!("expected ConfigMissing, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn connection_refused_is_network_error() {
        let client = ArchiveClient::new("http://127.0.0.1:1", "k1").unwrap();
        match client.get_config().await {
            Err(ApiError::Network(_)) => {}
            other => panic!("expected Network, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn parses_a_chats_response() {
        let routes = Router::new().route(
            "/api/chats",
            route_get(|| async move {
                axum::Json(serde_json::json!({
                    "data": [
                        { "id": -100111, "parent_id": 0, "name": "Design Team",
                          "created_at": "2026-12-10T00:00:00Z", "updated_at": "2026-12-10T00:00:00Z" },
                        { "id": 42, "parent_id": -100111, "name": null,
                          "created_at": "2026-12-10T00:00:00Z", "updated_at": "2026-12-10T00:00:00Z" }
                    ]
                }))
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        let chats = client.list_chats().await.unwrap();
        assert_eq!(chats.len(), 2);
        assert_eq!(chats[0].id, -100111);
        assert_eq!(chats[0].parent_id, 0);
        assert_eq!(chats[0].name.as_deref(), Some("Design Team"));
        // Topic row: timestamp fields are ignored by serde, null name survives.
        assert_eq!(chats[1].parent_id, -100111);
        assert!(chats[1].name.is_none());
    }

    #[tokio::test]
    async fn chats_401_maps_to_unauthorized() {
        let routes = Router::new().route(
            "/api/chats",
            route_get(|| async {
                (
                    axum::http::StatusCode::UNAUTHORIZED,
                    axum::Json(serde_json::json!({
                        "error": { "code": "unauthorized", "message": "no" }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "k1").unwrap();
        assert!(matches!(
            client.list_chats().await,
            Err(ApiError::Unauthorized)
        ));
    }

    #[tokio::test]
    async fn login_returns_token_and_chat() {
        let routes = Router::new().route(
            "/api/login",
            route_post(|axum::Json(body): axum::Json<serde_json::Value>| async move {
                assert_eq!(body["code"], "ABC-DEF");
                axum::Json(serde_json::json!({
                    "token": "tok", "chat": { "id": -1001, "title": "Team" }
                }))
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "").unwrap();
        let res = client.login("ABC-DEF").await.unwrap();
        assert_eq!(res.token, "tok");
        assert_eq!(res.chat.id, -1001);
        assert_eq!(res.chat.title, "Team");
    }

    #[tokio::test]
    async fn login_with_a_bad_code_is_invalid_code() {
        let routes = Router::new().route(
            "/api/login",
            route_post(|| async {
                (
                    axum::http::StatusCode::UNAUTHORIZED,
                    axum::Json(serde_json::json!({
                        "error": { "code": "invalid_code", "message": "Invalid or expired code" }
                    })),
                )
            }),
        );
        let base = spawn_server(routes).await;
        let client = ArchiveClient::new(&base, "").unwrap();
        assert!(matches!(client.login("AAA-AAA").await, Err(ApiError::InvalidCode)));
    }
}
