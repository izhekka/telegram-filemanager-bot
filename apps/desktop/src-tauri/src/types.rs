use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaFileRow {
    pub id: String,
    pub chat_id: i64,
    pub message_id: i64,
    #[serde(default)]
    pub message_thread_id: Option<i64>,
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
    #[error("unauthorized: access token rejected — reconnect the chat")]
    Unauthorized,
    #[error("invalid or expired login code")]
    InvalidCode,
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
            (401, Some("invalid_code")) => ApiError::InvalidCode,
            (401, _) => ApiError::Unauthorized,
            (400, Some("invalid_query")) => ApiError::InvalidQuery(message),
            (500, Some("config_missing")) => ApiError::ConfigMissing,
            _ => ApiError::Server(format!("HTTP {status}: {body}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = r#"{"id":"1","chat_id":1,"message_id":1,"media_type":"photo","file_unique_id":"u","message_date":"d","created_at":"d","updated_at":"d""#;

    #[test]
    fn row_reads_message_thread_id_and_defaults_to_none() {
        let with: MediaFileRow =
            serde_json::from_str(&format!("{BASE},\"message_thread_id\":42}}")).unwrap();
        assert_eq!(with.message_thread_id, Some(42));
        let without: MediaFileRow = serde_json::from_str(&format!("{BASE}}}")).unwrap();
        assert_eq!(without.message_thread_id, None);
    }

    #[test]
    fn invalid_code_is_distinct_from_plain_unauthorized() {
        let body = r#"{"error":{"code":"invalid_code","message":"Invalid or expired code"}}"#;
        assert!(matches!(ApiError::from_status(401, body), ApiError::InvalidCode));
        assert!(matches!(
            ApiError::from_status(401, r#"{"error":{"code":"unauthorized","message":"x"}}"#),
            ApiError::Unauthorized
        ));
    }
}
