use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaFileRow {
    pub id: String,
    pub chat_id: i64,
    pub message_id: i64,
    pub media_type: String,
    pub file_unique_id: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub file_size: Option<i64>,
    #[serde(default)]
    pub media_group_id: Option<String>,
    #[serde(default)]
    pub sender_user_id: Option<i64>,
    #[serde(default)]
    pub sender_name: Option<String>,
    #[serde(default)]
    pub caption: Option<String>,
    pub message_date: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pagination {
    pub total: i64,
    pub limit: i32,
    pub offset: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilesResponse {
    pub data: Vec<MediaFileRow>,
    pub pagination: Pagination,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TgConfig {
    pub api_id: i64,
    pub api_hash: String,
    pub bot_token: String,
    pub webhook_secret: String,
}

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("unauthorized: bad or missing API key")]
    Unauthorized,
    #[error("invalid query: {0}")]
    InvalidQuery(String),
    #[error("server Telegram credentials are not configured")]
    ConfigMissing,
    #[error("server error: {0}")]
    Server(String),
    #[error("network error: {0}")]
    Network(String),
}

impl ApiError {
    pub fn from_status(status: u16, body: &str) -> ApiError {
        let parsed = serde_json::from_str::<serde_json::Value>(body).ok();
        let code = parsed
            .as_ref()
            .and_then(|v| v.get("error"))
            .and_then(|e| e.get("code"))
            .and_then(|c| c.as_str())
            .map(|s| s.to_string());
        let message = parsed
            .as_ref()
            .and_then(|v| v.get("error"))
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("")
            .to_string();
        match (status, code.as_deref()) {
            (401, _) => ApiError::Unauthorized,
            (400, Some("invalid_query")) => ApiError::InvalidQuery(message),
            (500, Some("config_missing")) => ApiError::ConfigMissing,
            _ => ApiError::Server(format!("HTTP {status}: {body}")),
        }
    }
}
