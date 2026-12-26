use serde_json::{Map, Value};

/// Prefix used to carry structured, translatable errors across Tauri IPC.
pub const PREFIX: &str = "PROJTIDY_ERR:";

pub fn msg(code: &str, fallback: impl Into<String>) -> String {
    msg_with(code, fallback, &[])
}

pub fn msg_with(code: &str, fallback: impl Into<String>, params: &[(&str, Value)]) -> String {
    let mut map = Map::new();
    for (key, value) in params {
        map.insert((*key).to_owned(), value.clone());
    }
    let payload = serde_json::json!({
        "code": code,
        "params": Value::Object(map),
        "fallback": fallback.into(),
    });
    format!("{PREFIX}{payload}")
}

/// Extracts the first structured error payload from an anyhow error chain.
/// Outer English/internal context is discarded so the frontend sees a clean payload.
pub fn extract(text: &str) -> String {
    let Some(index) = text.find(PREFIX) else {
        return text.to_owned();
    };
    let rest = &text[index + PREFIX.len()..];
    if let Some(value) = serde_json::Deserializer::from_str(rest)
        .into_iter::<Value>()
        .next()
        .and_then(|result| result.ok())
    {
        return format!("{PREFIX}{value}");
    }
    text.to_owned()
}
