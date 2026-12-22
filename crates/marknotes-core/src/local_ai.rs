use crate::error::{CoreError, Result};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Once,
    time::Duration,
};
use sysinfo::System;
use url::Url;

pub const MIN_RAM_GB: f64 = 8.0;
pub const MIN_CPU_CORES: usize = 4;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LocalAiProvider {
    Ollama,
    LlamaCpp,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LocalAiSettings {
    pub enabled: bool,
    pub provider: LocalAiProvider,
    pub endpoint: String,
    pub model: String,
}

impl Default for LocalAiSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: LocalAiProvider::Ollama,
            endpoint: "http://127.0.0.1:11434".to_string(),
            model: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiStatus {
    pub supported: bool,
    pub reason: Option<String>,
    pub runtime_available: bool,
    pub models: Vec<String>,
    pub ram_gb: f64,
    pub cpu_cores: usize,
    pub enabled: bool,
    pub provider: LocalAiProvider,
    pub endpoint: String,
    pub model: String,
}

pub fn settings_path() -> Result<PathBuf> {
    let base = dirs::data_dir()
        .ok_or_else(|| CoreError::LocalAi("Could not find app data directory".to_string()))?;
    let directory = base.join("Marknotes");
    fs::create_dir_all(&directory)?;
    Ok(directory.join("local-ai.json"))
}

pub fn load_settings() -> Result<LocalAiSettings> {
    load_settings_from(&settings_path()?)
}

pub fn save_settings(settings: &LocalAiSettings) -> Result<()> {
    save_settings_to(&settings_path()?, settings)
}

pub fn configure(
    provider: LocalAiProvider,
    endpoint: String,
    model: String,
    enabled: bool,
) -> Result<LocalAiStatus> {
    let endpoint = normalize_endpoint(&endpoint)?;
    let settings = LocalAiSettings {
        enabled,
        provider,
        endpoint,
        model: model.trim().to_string(),
    };
    save_settings(&settings)?;
    status()
}

pub fn status() -> Result<LocalAiStatus> {
    let settings = load_settings()?;
    let (ram_gb, cpu_cores) = hardware();
    status_for(&settings, ram_gb, cpu_cores, true)
}

pub fn complete(prompt: &str, context: &str) -> Result<String> {
    let prompt = prompt.trim();
    if prompt.is_empty() {
        return Err(CoreError::LocalAi("Write a request first".to_string()));
    }

    let settings = load_settings()?;
    if !settings.enabled {
        return Err(CoreError::LocalAi(
            "Local assistant is disabled in settings".to_string(),
        ));
    }
    if settings.model.trim().is_empty() {
        return Err(CoreError::LocalAi(
            "Choose a local model before asking the assistant".to_string(),
        ));
    }

    let (ram_gb, cpu_cores) = hardware();
    let reasons = hardware_reasons(ram_gb, cpu_cores);
    if !reasons.is_empty() {
        return Err(CoreError::LocalAi(format!(
            "This device does not meet the local assistant requirements: {}",
            reasons.join(" ")
        )));
    }

    complete_with(&settings, prompt, context)
}

fn complete_with(settings: &LocalAiSettings, prompt: &str, context: &str) -> Result<String> {
    let endpoint = normalize_endpoint(&settings.endpoint)?;
    let client = http_client(120)?;
    let full_prompt = build_prompt(prompt, context);
    let url = match settings.provider {
        LocalAiProvider::Ollama => format!("{endpoint}/api/generate"),
        LocalAiProvider::LlamaCpp => format!("{endpoint}/v1/chat/completions"),
    };
    let body = match settings.provider {
        LocalAiProvider::Ollama => json!({
            "model": settings.model,
            "prompt": full_prompt,
            "stream": false
        }),
        LocalAiProvider::LlamaCpp => json!({
            "model": settings.model,
            "messages": [{ "role": "user", "content": full_prompt }],
            "stream": false
        }),
    };

    let response = client.post(url).json(&body).send()?.error_for_status()?;
    let value: Value = response.json()?;
    parse_completion(settings.provider, &value)
}

fn status_for(
    settings: &LocalAiSettings,
    ram_gb: f64,
    cpu_cores: usize,
    probe: bool,
) -> Result<LocalAiStatus> {
    let mut reasons = hardware_reasons(ram_gb, cpu_cores);
    let endpoint = match normalize_endpoint(&settings.endpoint) {
        Ok(endpoint) => Some(endpoint),
        Err(error) => {
            reasons.push(error.to_string());
            None
        }
    };

    let mut models = Vec::new();
    let mut runtime_available = false;
    if probe && reasons.is_empty() {
        if let Some(endpoint) = &endpoint {
            if let Ok(found) = probe_models(settings.provider, endpoint) {
                runtime_available = true;
                models = found;
            }
        }
    }

    Ok(LocalAiStatus {
        supported: reasons.is_empty(),
        reason: if reasons.is_empty() {
            None
        } else {
            Some(reasons.join(" "))
        },
        runtime_available,
        models,
        ram_gb: (ram_gb * 10.0).round() / 10.0,
        cpu_cores,
        enabled: settings.enabled,
        provider: settings.provider,
        endpoint: settings.endpoint.clone(),
        model: settings.model.clone(),
    })
}

fn hardware() -> (f64, usize) {
    match System::new_all() {
        Ok(system) => {
            let ram_gb = system.total_memory() as f64 / 1024.0 / 1024.0 / 1024.0;
            (ram_gb, system.cpus().len())
        }
        Err(_) => (0.0, 0),
    }
}

fn hardware_reasons(ram_gb: f64, cpu_cores: usize) -> Vec<String> {
    let mut reasons = Vec::new();
    if ram_gb < MIN_RAM_GB {
        reasons.push(format!(
            "At least {MIN_RAM_GB:.0} GB RAM is required (found {ram_gb:.1} GB)."
        ));
    }
    if cpu_cores < MIN_CPU_CORES {
        reasons.push(format!(
            "At least {MIN_CPU_CORES} CPU cores are required (found {cpu_cores})."
        ));
    }
    reasons
}

fn normalize_endpoint(raw: &str) -> Result<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(CoreError::Endpoint("Enter a local endpoint".to_string()));
    }
    let parsed = Url::parse(trimmed)?;
    if parsed.scheme() != "http" {
        return Err(CoreError::Endpoint(
            "Only http:// loopback endpoints are supported".to_string(),
        ));
    }
    let host = parsed.host_str().unwrap_or_default();
    if !matches!(host, "localhost" | "127.0.0.1" | "::1") {
        return Err(CoreError::Endpoint(
            "Local assistant endpoints must use localhost, 127.0.0.1, or ::1".to_string(),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(CoreError::Endpoint(
            "Credentials are not allowed in the local endpoint".to_string(),
        ));
    }
    if parsed.path() != "/" || parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(CoreError::Endpoint(
            "Use only a scheme, host, and optional port".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

fn ensure_rustls_provider() {
    static PROVIDER: Once = Once::new();
    PROVIDER.call_once(|| {
        // reqwest's workspace feature set enables rustls without a provider; the
        // updater installs ring in the app, and core tests/CLI paths need the same.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

fn http_client(timeout_seconds: u64) -> Result<Client> {
    ensure_rustls_provider();
    Ok(Client::builder()
        .timeout(Duration::from_secs(timeout_seconds))
        .build()?)
}

fn probe_models(provider: LocalAiProvider, endpoint: &str) -> Result<Vec<String>> {
    let client = http_client(3)?;
    let url = match provider {
        LocalAiProvider::Ollama => format!("{endpoint}/api/tags"),
        LocalAiProvider::LlamaCpp => format!("{endpoint}/v1/models"),
    };
    let response = client.get(url).send()?.error_for_status()?;
    let value: Value = response.json()?;
    Ok(parse_models(provider, &value))
}

fn parse_models(provider: LocalAiProvider, value: &Value) -> Vec<String> {
    let items = match provider {
        LocalAiProvider::Ollama => value.get("models").and_then(Value::as_array),
        LocalAiProvider::LlamaCpp => value.get("data").and_then(Value::as_array),
    };
    items
        .into_iter()
        .flatten()
        .filter_map(|item| match provider {
            LocalAiProvider::Ollama => item
                .get("name")
                .or_else(|| item.get("model"))
                .and_then(Value::as_str),
            LocalAiProvider::LlamaCpp => item.get("id").and_then(Value::as_str),
        })
        .map(str::to_string)
        .collect()
}

fn parse_completion(provider: LocalAiProvider, value: &Value) -> Result<String> {
    let text = match provider {
        LocalAiProvider::Ollama => value.get("response").and_then(Value::as_str),
        LocalAiProvider::LlamaCpp => value
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str),
    };
    text.map(str::to_string)
        .filter(|text| !text.trim().is_empty())
        .ok_or_else(|| CoreError::LocalAi("The local runtime returned an empty response".to_string()))
}

fn build_prompt(prompt: &str, context: &str) -> String {
    let context = context.trim();
    if context.is_empty() {
        prompt.to_string()
    } else {
        format!("Note context:\n{context}\n\nRequest:\n{prompt}")
    }
}

fn load_settings_from(path: &Path) -> Result<LocalAiSettings> {
    if !path.exists() {
        let settings = LocalAiSettings::default();
        save_settings_to(path, &settings)?;
        return Ok(settings);
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&raw)?)
}

fn save_settings_to(path: &Path, settings: &LocalAiSettings) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let atomic = path.with_extension("json.tmp");
    fs::write(&atomic, serde_json::to_string_pretty(settings)?)?;
    fs::rename(atomic, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };
    use ulid::Ulid;

    fn spawn_json_server(body: &'static str) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut request = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let read = stream.read(&mut chunk).unwrap_or(0);
                if read == 0 {
                    break;
                }
                request.extend_from_slice(&chunk[..read]);
                let text = String::from_utf8_lossy(&request);
                if let Some(header_end) = text.find("\r\n\r\n") {
                    let content_length = text[..header_end]
                        .lines()
                        .find_map(|line| {
                            let (name, value) = line.split_once(':')?;
                            if name.eq_ignore_ascii_case("content-length") {
                                value.trim().parse::<usize>().ok()
                            } else {
                                None
                            }
                        })
                        .unwrap_or(0);
                    if request.len() >= header_end + 4 + content_length {
                        break;
                    }
                }
            }
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.flush().unwrap();
            String::from_utf8_lossy(&request).to_string()
        });
        (endpoint, handle)
    }

    #[test]
    fn normalizes_loopback_endpoints_only() {
        assert_eq!(
            normalize_endpoint(" http://127.0.0.1:11434/ ").unwrap(),
            "http://127.0.0.1:11434"
        );
        assert_eq!(
            normalize_endpoint("http://localhost:8080").unwrap(),
            "http://localhost:8080"
        );
        assert!(normalize_endpoint("https://127.0.0.1:11434").is_err());
        assert!(normalize_endpoint("http://example.com:11434").is_err());
        assert!(normalize_endpoint("http://user:pass@localhost:11434").is_err());
        assert!(normalize_endpoint("http://localhost:11434/v1").is_err());
    }

    #[test]
    fn hardware_gate_requires_memory_and_cores() {
        assert!(hardware_reasons(16.0, 8).is_empty());
        assert_eq!(hardware_reasons(4.0, 8).len(), 1);
        assert_eq!(hardware_reasons(16.0, 2).len(), 1);
        assert_eq!(hardware_reasons(4.0, 2).len(), 2);
    }

    #[test]
    fn parses_runtime_models() {
        let ollama = json!({ "models": [{ "name": "qwen3:8b" }, { "model": "llama3.2" }] });
        assert_eq!(
            parse_models(LocalAiProvider::Ollama, &ollama),
            vec!["qwen3:8b", "llama3.2"]
        );
        let llama_cpp = json!({ "data": [{ "id": "local-model" }] });
        assert_eq!(
            parse_models(LocalAiProvider::LlamaCpp, &llama_cpp),
            vec!["local-model"]
        );
    }

    #[test]
    fn parses_runtime_completions() {
        let ollama = json!({ "response": "Local answer" });
        assert_eq!(
            parse_completion(LocalAiProvider::Ollama, &ollama).unwrap(),
            "Local answer"
        );
        let llama_cpp = json!({ "choices": [{ "message": { "content": "Local chat" } }] });
        assert_eq!(
            parse_completion(LocalAiProvider::LlamaCpp, &llama_cpp).unwrap(),
            "Local chat"
        );
        assert!(parse_completion(LocalAiProvider::Ollama, &json!({})).is_err());
    }

    #[test]
    fn prompt_includes_note_context() {
        assert_eq!(build_prompt("Summarize", "  "), "Summarize");
        assert_eq!(
            build_prompt("Summarize", "# Note"),
            "Note context:\n# Note\n\nRequest:\nSummarize"
        );
    }

    #[test]
    fn settings_round_trip_without_touching_real_app_data() {
        let root = std::env::temp_dir().join(format!("marknotes-ai-test-{}", Ulid::generate()));
        let path = root.join("local-ai.json");
        let mut settings = LocalAiSettings::default();
        settings.enabled = true;
        settings.model = "qwen3:8b".to_string();
        save_settings_to(&path, &settings).unwrap();
        let loaded = load_settings_from(&path).unwrap();
        assert!(loaded.enabled);
        assert_eq!(loaded.model, "qwen3:8b");
        assert_eq!(loaded.endpoint, "http://127.0.0.1:11434");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn probes_ollama_models_over_loopback() {
        let (endpoint, handle) = spawn_json_server(r#"{"models":[{"name":"qwen3:8b"}]}"#);
        let models = probe_models(LocalAiProvider::Ollama, &endpoint).unwrap();
        let request = handle.join().unwrap();
        assert_eq!(models, vec!["qwen3:8b"]);
        assert!(request.starts_with("GET /api/tags "));
    }

    #[test]
    fn completes_ollama_request_over_loopback() {
        let (endpoint, handle) = spawn_json_server(r#"{"response":"Local test answer"}"#);
        let settings = LocalAiSettings {
            enabled: true,
            provider: LocalAiProvider::Ollama,
            endpoint,
            model: "test-model".to_string(),
        };
        let answer = complete_with(&settings, "Summarize", "# Note").unwrap();
        let request = handle.join().unwrap();
        assert_eq!(answer, "Local test answer");
        assert!(request.starts_with("POST /api/generate "));
        assert!(request.contains("Note context:"));
    }
}
