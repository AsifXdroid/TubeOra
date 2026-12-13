use rustypipe::client::{ClientType, RustyPipe};
use serde_json::{json, Value};

fn count_video_renderers(v: &Value) -> usize {
    match v {
        Value::Object(map) => {
            let here = if map.contains_key("videoRenderer") { 1 } else { 0 };
            here + map.values().map(count_video_renderers).sum::<usize>()
        }
        Value::Array(arr) => arr.iter().map(count_video_renderers).sum(),
        _ => 0,
    }
}

fn first_title(v: &Value) -> Option<String> {
    match v {
        Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                if let Some(t) = vr.pointer("/title/runs/0/text").and_then(|x| x.as_str()) {
                    return Some(t.to_string());
                }
            }
            map.values().find_map(first_title)
        }
        Value::Array(arr) => arr.iter().find_map(first_title),
        _ => None,
    }
}

#[tokio::main]
async fn main() {
    let rp = RustyPipe::new();
    let variants: Vec<(&str, ClientType, Value)> = vec![
        ("android-FEtrending", ClientType::Android, json!({"browseId": "FEtrending"})),
        ("desktop-FEwhat_to_watch", ClientType::Desktop, json!({"browseId": "FEwhat_to_watch"})),
        ("android-FEwhat_to_watch", ClientType::Android, json!({"browseId": "FEwhat_to_watch"})),
        ("tv-FEwhat_to_watch", ClientType::Tv, json!({"browseId": "FEwhat_to_watch"})),
    ];
    for (label, ctype, body) in variants {
        match rp.query().raw(ctype, "browse", &body).await {
            Ok(text) => {
                let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                println!(
                    "{label}: OK len={} videoRenderers={} first={:?}",
                    text.len(),
                    count_video_renderers(&v),
                    first_title(&v)
                );
            }
            Err(e) => println!("{label}: FAIL {e}"),
        }
    }
}
