#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, BufWriter, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{Emitter, Manager, RunEvent, State};
mod agent_process;
mod native_catalog;
mod native_media;
mod native_session;
mod native_workspace;
mod protocol;
mod workspace;

const BRIDGE_TIMEOUT: Duration = Duration::from_secs(45);
const ALLOWED_METHODS: &[&str] = &[
    "status",
    "context",
    "context.refresh",
    "projects",
    "project.generate",
    "project.generation.status",
    "project.audience.get",
    "project.audience.set",
    "narrative.review",
    "narrative.story.import",
    "project.videoContext.review",
    "narrative.decide",
    "narrative.produce",
    "library",
    "library.project",
    "project.videoContext.list",
    "library.open",
    "wiki.list",
    "knowledge.search",
    "agent.start",
    "agent.send",
    "agent.abort",
    "agent.permission",
    "agent.input",
    "agent.snapshot",
    "tools.list",
    "tools.call",
    "tools.cancel",
    "intake",
    "brand.project",
    "review.list",
    "review.open",
    "review.state",
    "review.studio",
    "review.seek",
    "review.play",
    "review.pause",
    "review.ack",
    "review.update",
    "review.frame",
    "review.subtitles",
    "review.spectrogram",
];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppSettings {
    workspace: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    node_path: Option<String>,
}

#[derive(Debug)]
struct BridgeInner {
    child: Option<Child>,
    stdin: Option<BufWriter<ChildStdin>>,
    pending: HashMap<String, Sender<Result<Value, String>>>,
    next_id: AtomicU64,
    workspace: PathBuf,
    node_path: Option<PathBuf>,
    generation: u64,
    native_only: Option<bool>,
}

#[derive(Clone, Debug)]
struct DesktopEvents {
    window: Option<tauri::AppHandle>,
    events: tokio::sync::broadcast::Sender<Value>,
    view: Arc<Mutex<Value>>,
    form: Arc<Mutex<Option<String>>>,
}
impl DesktopEvents {
    fn emit(&self, name: &str, value: Value) -> Result<(), String> {
        let _ = self.events.send(value.clone());
        if let Some(app) = &self.window {
            app.emit(name, value).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}
#[derive(Clone)]
struct BridgeManager {
    inner: Arc<Mutex<BridgeInner>>,
    media: Arc<Mutex<Option<Arc<native_media::NativeMedia>>>>,
    app: DesktopEvents,
    native: native_session::NativeSession,
}

impl BridgeManager {
    fn new(app: Option<tauri::AppHandle>, settings: &AppSettings) -> Self {
        let events = DesktopEvents {
            window: app,
            events: tokio::sync::broadcast::channel(256).0,
            view: Arc::new(Mutex::new(Value::Null)),
            form: Arc::default(),
        };
        Self {
            media: Arc::default(),
            inner: Arc::new(Mutex::new(BridgeInner {
                child: None,
                stdin: None,
                pending: HashMap::new(),
                next_id: AtomicU64::new(1),
                workspace: PathBuf::from(&settings.workspace),
                node_path: settings.node_path.as_ref().map(PathBuf::from),
                generation: 0,
                native_only: None,
            })),
            native: native_session::NativeSession::new(events.clone()),
            app: events,
        }
    }

    fn start(&self) -> Result<(), String> {
        if self.native_only() {
            return Ok(());
        }
        let mut inner = self.inner.lock().map_err(|_| "bridge state poisoned")?;
        if inner.child.is_some() {
            return Ok(());
        }
        if workspace::verified_workspace(&inner.workspace).is_none() {
            return Err("No valid a2swe workspace is configured. Run scripts/toolbox.ps1 -Step Workspace in the extracted source checkout, set A2SWE_WORKSPACE, or choose the checkout in Workspace settings.".to_string());
        }
        let node = std::env::var_os("A2SWE_NODE")
            .map(PathBuf::from)
            .or_else(|| inner.node_path.clone())
            .unwrap_or_else(|| PathBuf::from("node"));
        let script = inner
            .workspace
            .join("library/integrations/copilot/desktop.ts");
        if !script.is_file() {
            return Err(format!("Bridge script not found: {}", script.display()));
        }
        let mut command = Command::new(&node);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        command
            .arg(&script)
            .arg("--workspace")
            .arg(&inner.workspace)
            .current_dir(&inner.workspace)
            .env("A2SWE_DESKTOP_BRIDGE", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command.spawn().map_err(|error| {
            format!(
                "Unable to start Node bridge with {}: {error}",
                node.display()
            )
        })?;
        let stdout = child
            .stdout
            .take()
            .ok_or("Node bridge stdout unavailable")?;
        let stderr = child
            .stderr
            .take()
            .ok_or("Node bridge stderr unavailable")?;
        let stdin = child.stdin.take().ok_or("Node bridge stdin unavailable")?;
        inner.stdin = Some(BufWriter::new(stdin));
        inner.child = Some(child);
        inner.generation += 1;
        let generation = inner.generation;
        let shared = Arc::clone(&self.inner);
        let app = self.app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                match line {
                    Ok(line) if line.trim().is_empty() => {}
                    Ok(line) => handle_bridge_line(&shared, &app, &line),
                    Err(error) => {
                        let _ = app.emit(
                            "a2swe-bridge-event",
                            json!({
                                "event": "agent.error",
                                "data": { "message": format!("Bridge stdout error: {error}") }
                            }),
                        );
                        break;
                    }
                }
            }
            if let Ok(mut inner) = shared.lock() {
                if inner.generation == generation {
                    inner.stdin.take();
                    if let Some(mut child) = inner.child.take() {
                        let _ = child.wait();
                    }
                    for (_, sender) in inner.pending.drain() {
                        let _ = sender.send(Err(
                            "Node bridge exited; reconnect to restart it".to_string()
                        ));
                    }
                    let _ = app.emit(
                        "a2swe-bridge-event",
                        json!({
                            "event": "agent.error", "data": {"message": "Node bridge exited"}
                        }),
                    );
                }
            }
        });
        let app = self.app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    let _ = app.emit(
                        "a2swe-bridge-event",
                        json!({
                            "event": "agent.tool",
                            "data": { "name": "bridge", "status": "log", "details": line }
                        }),
                    );
                }
            }
        });
        Ok(())
    }

    fn restart(&self, settings: &AppSettings) -> Result<(), String> {
        if let Some(media) = self
            .media
            .lock()
            .map_err(|_| "Native media state unavailable")?
            .clone()
        {
            media.relocate(PathBuf::from(&settings.workspace))?;
        }
        self.shutdown();
        {
            let mut inner = self.inner.lock().map_err(|_| "bridge state poisoned")?;
            inner.workspace = PathBuf::from(&settings.workspace);
            inner.node_path = settings.node_path.as_ref().map(PathBuf::from);
            inner.native_only = None;
        }
        self.start()
    }

    fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        let params = if params.is_null() { json!({}) } else { params };
        if method == "tools.list" {
            return Ok(native_catalog::catalog());
        }
        let root = self.workspace()?;
        if method == "ui.state" {
            return Ok(
                json!({"attached":self.app.window.is_some(),"view":self.app.view.lock().map_err(|_|"UI state unavailable")?.clone(),"draftId":self.app.form.lock().map_err(|_|"Form state unavailable")?.clone()}),
            );
        }
        if method == "ui.composeProject" {
            let app = self
                .app
                .window
                .as_ref()
                .ok_or("This host has no attached desktop window")?;
            let mut draft = params.clone();
            for (key, limit) in [("name", 160), ("id", 80), ("brief", 16000)] {
                if !draft[key]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty() && s.len() <= limit)
                {
                    return Err(format!("Invalid project field: {key}"));
                }
            }
            if !draft["id"]
                .as_str()
                .unwrap()
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            {
                return Err("Invalid project ID".into());
            }
            for key in ["audience", "brandUrl"] {
                if !draft[key].is_null() && !draft[key].is_string() {
                    return Err(format!("Expected text for {key}"));
                }
            }
            if !draft["sources"].is_null()
                && !draft["sources"]
                    .as_array()
                    .is_some_and(|a| a.len() <= 20 && a.iter().all(|v| v.is_string()))
            {
                return Err("Invalid project sources".into());
            }
            for key in ["claimsCast", "adversarialBakeoff"] {
                if !draft[key].is_null() && !draft[key].is_boolean() {
                    return Err(format!("Expected boolean for {key}"));
                }
            }
            if !draft["durationSeconds"].is_null()
                && !draft["durationSeconds"]
                    .as_u64()
                    .is_some_and(|n| (10..=900).contains(&n))
            {
                return Err("Invalid target duration".into());
            }
            let draft_id = uuid::Uuid::new_v4().to_string();
            draft["draftId"] = json!(draft_id);
            show_window(app, "main")?;
            app.emit("a2swe-compose-project", draft)
                .map_err(|e| e.to_string())?;
            return Ok(json!({"draftId":draft_id}));
        }
        if method == "ui.submitProject" {
            let app = self
                .app
                .window
                .as_ref()
                .ok_or("This host has no attached desktop window")?;
            let draft = params["draftId"].as_str().ok_or("Expected draftId")?;
            let mut open = self.app.form.lock().map_err(|_| "Form state unavailable")?;
            if open.as_deref() != Some(draft) {
                return Err("The requested form is not ready for submission".into());
            }
            app.emit("a2swe-submit-project", json!({"draftId":draft}))
                .map_err(|e| e.to_string())?;
            *open = None;
            return Ok(json!({"submitted":draft}));
        }
        if method == "ui.navigate" {
            let app = self
                .app
                .window
                .as_ref()
                .ok_or("This host has no attached desktop window")?;
            let tab = params["tab"].as_str().ok_or("Expected a tab name")?;
            if ![
                "chat",
                "studio",
                "review",
                "narrative",
                "library",
                "wiki",
                "intake",
                "tools",
            ]
            .contains(&tab)
            {
                return Err("Unknown desktop tab".into());
            }
            if let Some(id) = params["projectId"].as_str() {
                let projects =
                    native_workspace::dispatch(&root, "projects", &json!({})).unwrap()?;
                if !projects["projects"]
                    .as_array()
                    .is_some_and(|rows| rows.iter().any(|p| p["id"] == id))
                {
                    return Err("Unknown project".into());
                }
            }
            show_window(app, "main")?;
            self.app.emit("a2swe-navigation", params.clone())?;
            return Ok(json!({"requested":params}));
        }
        if let Some(result) = native_workspace::dispatch(&root, method, &params) {
            return result;
        }
        if self.native_only() {
            if let Some(result) = self.native.request(&root, method, params.clone()) {
                let mut value = result?;
                if matches!(method, "context" | "context.refresh") {
                    let service = self
                        .media
                        .lock()
                        .map_err(|_| "Native media state unavailable")?
                        .clone()
                        .ok_or("Native framework library is initializing")?;
                    value["library"] = service
                        .dispatch("library", &json!({}))
                        .ok_or("Native library method unavailable")??;
                }
                return Ok(value);
            }
            let service = self
                .media
                .lock()
                .map_err(|_| "Native media state unavailable")?
                .clone();
            if let Some(service) = service {
                if let Some(result) = service.dispatch(method, &params) {
                    for event in service.drain_events() {
                        self.app.emit("a2swe-bridge-event", event)?;
                    }
                    return result;
                }
            }
        }
        if method == "tools.call" {
            if let Some(name) = params["name"].as_str().filter(|n| n.starts_with("native.")) {
                if let Some(result) = native_workspace::dispatch(&root, name, &params["arguments"])
                {
                    return result;
                }
            }
        }
        if !ALLOWED_METHODS.contains(&method) {
            return Err(format!("Bridge method is not allowed: {method}"));
        }
        if self.native_only() {
            return Err(format!("The native backend does not yet support {method}. Supported native capabilities are listed in status."));
        }
        self.start()?;
        let id = {
            let inner = self.inner.lock().map_err(|_| "bridge state poisoned")?;
            inner.next_id.fetch_add(1, Ordering::Relaxed).to_string()
        };
        let (sender, receiver) = mpsc::channel();
        {
            let mut inner = self.inner.lock().map_err(|_| "bridge state poisoned")?;
            inner.pending.insert(id.clone(), sender);
            let payload = json!({ "id": id.clone(), "method": method, "params": params });
            let serialized = match serde_json::to_vec(&payload) {
                Ok(bytes) => bytes,
                Err(error) => {
                    inner.pending.remove(&id);
                    return Err(error.to_string());
                }
            };
            let write_result = match inner.stdin.as_mut() {
                Some(stdin) => stdin
                    .write_all(&serialized)
                    .and_then(|_| stdin.write_all(b"\n"))
                    .and_then(|_| stdin.flush()),
                None => {
                    inner.pending.remove(&id);
                    return Err("Bridge stdin unavailable".to_string());
                }
            };
            if let Err(error) = write_result {
                inner.pending.remove(&id);
                return Err(error.to_string());
            }
        }
        let timeout = if method == "tools.call" {
            Duration::from_secs(2100)
        } else if method == "narrative.produce" {
            Duration::from_secs(2100)
        } else if method == "project.generate" {
            Duration::from_secs(600)
        } else if method == "review.studio" {
            Duration::from_secs(150)
        } else if method == "review.frame" || method == "review.spectrogram" {
            Duration::from_secs(120)
        } else {
            BRIDGE_TIMEOUT
        };
        match receiver.recv_timeout(timeout) {
            Ok(result) => result,
            Err(_) => {
                if let Ok(mut inner) = self.inner.lock() {
                    inner.pending.remove(&id);
                }
                Err(format!(
                    "Bridge request timed out after {} seconds: {method}",
                    timeout.as_secs()
                ))
            }
        }
    }

    fn workspace(&self) -> Result<PathBuf, String> {
        self.inner
            .lock()
            .map(|inner| inner.workspace.clone())
            .map_err(|_| "bridge state poisoned".to_string())
    }

    fn native_only(&self) -> bool {
        if std::env::var("A2SWE_NATIVE_ONLY").is_ok_and(|v| v == "1" || v == "true") {
            return true;
        }
        let mut inner = match self.inner.lock() {
            Ok(v) => v,
            Err(_) => return true,
        };
        if let Some(value) = inner.native_only {
            return value;
        }
        let node = std::env::var_os("A2SWE_NODE")
            .map(PathBuf::from)
            .or_else(|| inner.node_path.clone())
            .unwrap_or_else(|| PathBuf::from("node"));
        let mut command = Command::new(node);
        command
            .arg("--version")
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let available = match command.spawn() {
            Ok(mut child) => {
                let began = std::time::Instant::now();
                loop {
                    match child.try_wait() {
                        Ok(Some(status)) => {
                            let mut version = String::new();
                            if let Some(mut out) = child.stdout.take() {
                                use std::io::Read;
                                let _ = out.read_to_string(&mut version);
                            }
                            break status.success()
                                && version
                                    .trim()
                                    .strip_prefix('v')
                                    .and_then(|v| v.split('.').next())
                                    .is_some_and(|v| v == "26");
                        }
                        Ok(None) if began.elapsed() < Duration::from_secs(3) => {
                            thread::sleep(Duration::from_millis(25))
                        }
                        _ => {
                            let _ = child.kill();
                            let _ = child.wait();
                            break false;
                        }
                    }
                }
            }
            Err(_) => false,
        };
        inner.native_only = Some(!available);
        !available
    }

    fn shutdown(&self) {
        self.native.shutdown();
        if let Ok(mut inner) = self.inner.lock() {
            inner.generation += 1;
            for (_, sender) in inner.pending.drain() {
                let _ = sender.send(Err("Bridge shutting down".to_string()));
            }
            inner.stdin.take();
            if let Some(mut child) = inner.child.take() {
                let deadline = std::time::Instant::now() + Duration::from_secs(7);
                while std::time::Instant::now() < deadline {
                    if matches!(child.try_wait(), Ok(Some(_))) {
                        return;
                    }
                    thread::sleep(Duration::from_millis(50));
                }
                #[cfg(windows)]
                {
                    let _ = Command::new("taskkill")
                        .args(["/PID", &child.id().to_string(), "/T", "/F"])
                        .creation_flags(0x08000000)
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                }
                #[cfg(not(windows))]
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn handle_bridge_line(shared: &Arc<Mutex<BridgeInner>>, app: &DesktopEvents, line: &str) {
    let parsed: Value = match serde_json::from_str(line) {
        Ok(value) => value,
        Err(error) => {
            let _ = app.emit(
                "a2swe-bridge-event",
                json!({
                    "event": "agent.error",
                    "data": { "message": format!("Invalid bridge JSON: {error}") }
                }),
            );
            return;
        }
    };
    if let Some(id) = parsed.get("id").and_then(Value::as_str) {
        if let Ok(mut inner) = shared.lock() {
            if let Some(sender) = inner.pending.remove(id) {
                let result = if let Some(error) = parsed.get("error") {
                    Err(error
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Bridge request failed")
                        .to_string())
                } else {
                    Ok(parsed.get("result").cloned().unwrap_or(Value::Null))
                };
                let _ = sender.send(result);
                return;
            }
        }
    }
    if parsed.get("event").is_some() {
        let _ = app.emit("a2swe-bridge-event", parsed);
    }
}

fn registered_workspace() -> Option<AppSettings> {
    let path = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("a2swe/workspace.json");
    let value: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    if value.get("schemaVersion")?.as_str()? != "1.0.0" {
        return None;
    }
    let mut settings: AppSettings = serde_json::from_value(value).ok()?;
    settings.workspace = portable_path(workspace::verified_workspace(std::path::Path::new(
        &settings.workspace,
    ))?)
    .display()
    .to_string();
    settings.node_path = settings.node_path.and_then(|node| {
        let node = PathBuf::from(node).canonicalize().ok()?;
        node.is_file()
            .then(|| portable_path(node).display().to_string())
    });
    Some(settings)
}

fn portable_path(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("settings.json"))
}

fn load_settings(app: &tauri::AppHandle) -> Result<AppSettings, String> {
    // Explicit process configuration wins over saved settings and toolbox discovery.
    if let Some(value) = std::env::var_os("A2SWE_WORKSPACE").filter(|value| !value.is_empty()) {
        let selected = PathBuf::from(value);
        let selected = selected.canonicalize().unwrap_or(selected);
        return Ok(AppSettings {
            workspace: portable_path(selected).display().to_string(),
            node_path: std::env::var_os("A2SWE_NODE")
                .map(|node| PathBuf::from(node).display().to_string()),
        });
    }
    let path = settings_path(app)?;
    let saved = if path.is_file() {
        let contents = fs::read_to_string(&path).map_err(|error| error.to_string())?;
        Some(
            serde_json::from_str::<AppSettings>(&contents).map_err(|error| {
                format!("Invalid desktop settings at {}: {error}", path.display())
            })?,
        )
    } else {
        None
    };
    if let Some(mut settings) = saved.clone() {
        if let Some(root) = workspace::verified_workspace(std::path::Path::new(&settings.workspace))
        {
            settings.workspace = portable_path(root).display().to_string();
            return Ok(settings);
        }
    }
    let registered = registered_workspace();
    let mut locations = Vec::new();
    if let Ok(current) = std::env::current_dir() {
        locations.push(current);
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(parent) = executable.parent() {
            locations.push(parent.to_path_buf());
        }
    }
    #[cfg(debug_assertions)]
    let developer = Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.."));
    #[cfg(not(debug_assertions))]
    let developer: Option<PathBuf> = None;
    let discovered = workspace::discover_workspace(
        registered
            .as_ref()
            .map(|settings| std::path::Path::new(&settings.workspace)),
        &locations,
        developer.as_deref(),
    );
    if let Some(root) = discovered {
        let node_path = registered.and_then(|settings| settings.node_path);
        return Ok(AppSettings {
            workspace: portable_path(root).display().to_string(),
            node_path,
        });
    }
    Ok(AppSettings {
        // Keep the shell usable so an unconfigured installation can open Settings.
        workspace: saved
            .as_ref()
            .map(|settings| settings.workspace.clone())
            .unwrap_or_default(),
        node_path: saved.and_then(|settings| settings.node_path),
    })
}

fn validate_settings(settings: &AppSettings) -> Result<AppSettings, String> {
    let workspace = portable_path(
        PathBuf::from(&settings.workspace)
            .canonicalize()
            .map_err(|error| format!("Workspace is not accessible: {error}"))?,
    );
    if workspace::verified_workspace(&workspace).is_none() {
        return Err("Select an a2swe checkout or extracted framework distribution containing its core, desktop bridge, contracts and toolbox".to_string());
    }
    let node_path = match settings
        .node_path
        .as_ref()
        .filter(|value| !value.trim().is_empty())
    {
        Some(path) => {
            let value = portable_path(
                PathBuf::from(path)
                    .canonicalize()
                    .map_err(|error| format!("Node runtime is not accessible: {error}"))?,
            );
            if !value.is_file() {
                return Err("Node runtime setting must point to a file".to_string());
            }
            Some(value.display().to_string())
        }
        None => None,
    };
    Ok(AppSettings {
        workspace: workspace.display().to_string(),
        node_path,
    })
}

#[tauri::command]
fn get_settings(app: tauri::AppHandle) -> Result<AppSettings, String> {
    load_settings(&app)
}

#[tauri::command]
fn save_settings(app: tauri::AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    let settings = validate_settings(&settings)?;
    let path = settings_path(&app)?;
    fs::write(
        path,
        serde_json::to_vec_pretty(&settings).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    Ok(settings)
}

#[tauri::command]
async fn restart_bridge(
    manager: State<'_, BridgeManager>,
    settings: AppSettings,
) -> Result<(), String> {
    let manager = manager.inner().clone();
    let settings = validate_settings(&settings)?;
    tauri::async_runtime::spawn_blocking(move || manager.restart(&settings))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn report_form(
    manager: State<'_, BridgeManager>,
    draft_id: String,
    open: bool,
) -> Result<(), String> {
    let mut current = manager
        .app
        .form
        .lock()
        .map_err(|_| "Form state unavailable")?;
    if open {
        *current = Some(draft_id)
    } else if current.as_deref() == Some(&draft_id) {
        *current = None
    }
    Ok(())
}
#[tauri::command]
fn report_view(
    manager: State<'_, BridgeManager>,
    project_id: String,
    tab: String,
) -> Result<(), String> {
    let view = json!({"projectId":project_id,"tab":tab});
    *manager
        .app
        .view
        .lock()
        .map_err(|_| "UI state unavailable")? = view.clone();
    manager.app.emit(
        "a2swe-bridge-event",
        json!({"event":"ui.changed","data":view}),
    )
}
#[tauri::command]
async fn bridge_request(
    manager: State<'_, BridgeManager>,
    method: String,
    params: Value,
) -> Result<Value, String> {
    let manager = manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.request(&method, params))
        .await
        .map_err(|e| e.to_string())?
}

fn show_window(app: &tauri::AppHandle, label: &str) -> Result<(), String> {
    let window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("Window not found: {label}"))?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
fn show_widget(app: tauri::AppHandle) -> Result<(), String> {
    show_window(&app, "widget")
}

#[tauri::command]
fn hide_widget(app: tauri::AppHandle) -> Result<(), String> {
    app.get_webview_window("widget")
        .ok_or("Window not found: widget")?
        .hide()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn focus_main(app: tauri::AppHandle) -> Result<(), String> {
    show_window(&app, "main")
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn read_image(manager: State<'_, BridgeManager>, path: String) -> Result<String, String> {
    let workspace = manager
        .workspace()?
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let input = PathBuf::from(path);
    let requested = if input.is_absolute() {
        input
    } else {
        workspace.join(input)
    }
    .canonicalize()
    .map_err(|error| format!("Asset is not accessible: {error}"))?;
    if !requested.starts_with(&workspace) {
        return Err("Asset path is outside the selected workspace".to_string());
    }
    let metadata = fs::metadata(&requested).map_err(|error| error.to_string())?;
    if metadata.len() > 10 * 1024 * 1024 {
        return Err("Asset preview exceeds the 10 MB limit".to_string());
    }
    let mime = match requested
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return Err("Only image assets can be previewed".to_string()),
    };
    let bytes = fs::read(requested).map_err(|error| error.to_string())?;
    Ok(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let settings = load_settings(app.handle())?;
            let manager = BridgeManager::new(Some(app.handle().clone()), &settings);
            let protocol_bridge = manager.clone();
            let descriptor = connection_file()?;
            tauri::async_runtime::spawn(async move {
                if let Err(error) = protocol::serve(protocol_bridge, descriptor).await {
                    eprintln!("a2swe protocol: {error}")
                }
            });
            // Keep the native shell usable when the explicitly configured workspace
            // does not yet contain the backend adapter. Requests will return the
            // concrete startup error instead of fabricating project or agent data.
            if let Err(error) = manager.start() {
                eprintln!("a2swe bridge startup: {error}");
            }
            app.manage(manager);
            for config in &app.config().app.windows {
                tauri::WebviewWindowBuilder::from_config(app, config)?.build()?;
            }
            let position_path = app.path().app_config_dir()?.join("widget-position.json");
            if position_path.is_file() {
                let position: [i32; 2] = serde_json::from_slice(&fs::read(position_path)?)?;
                if let Some(widget) = app.get_webview_window("widget") {
                    let visible = widget.available_monitors()?.iter().any(|monitor| {
                        let start = monitor.position();
                        let size = monitor.size();
                        position[0] >= start.x
                            && position[0] < start.x + size.width as i32 - 40
                            && position[1] >= start.y
                            && position[1] < start.y + size.height as i32 - 40
                    });
                    if visible {
                        widget
                            .set_position(tauri::PhysicalPosition::new(position[0], position[1]))?;
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bridge_request,
            report_view,
            report_form,
            flobot_profile,
            get_settings,
            save_settings,
            restart_bridge,
            show_widget,
            hide_widget,
            focus_main,
            quit_app,
            read_image
        ])
        .on_window_event(|window, event| {
            if window.label() == "widget" {
                if let tauri::WindowEvent::Moved(position) = event {
                    let result = (|| -> Result<(), String> {
                        let directory = window
                            .app_handle()
                            .path()
                            .app_config_dir()
                            .map_err(|e| e.to_string())?;
                        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
                        let bytes = serde_json::to_vec(&[position.x, position.y])
                            .map_err(|e| e.to_string())?;
                        let staging = directory.join("widget-position.json.tmp");
                        fs::write(&staging, bytes).map_err(|e| e.to_string())?;
                        fs::rename(staging, directory.join("widget-position.json"))
                            .map_err(|e| e.to_string())
                    })();
                    if let Err(error) = result {
                        eprintln!("Persist widget position: {error}");
                    }
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if window.label() == "widget" {
                    api.prevent_close();
                    if let Err(error) = window.hide() {
                        eprintln!("Hide widget: {error}");
                    }
                } else if app
                    .get_webview_window("widget")
                    .and_then(|w| w.is_visible().ok())
                    .unwrap_or(false)
                {
                    api.prevent_close();
                    if let Err(error) = window.hide() {
                        eprintln!("Hide console: {error}");
                    }
                } else {
                    app.exit(0);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building a2swe desktop")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
                if let Some(manager) = app.try_state::<BridgeManager>() {
                    manager.shutdown();
                }
            }
        });
}

#[tauri::command]
fn flobot_profile() -> Result<String, String> {
    let profile = std::env::var("FLOBOT_PROFILE").unwrap_or_else(|_| "flobot-analyst".into());
    if !matches!(
        profile.as_str(),
        "flobot-analyst" | "flobot-flashcard" | "flobot-swe" | "flobot-claims"
    ) {
        return Err("Unknown Flobot profile".into());
    }
    Ok(profile)
}

fn connection_file() -> Result<PathBuf, String> {
    if let Some(root) = std::env::var_os("A2SWE_WORKSPACE")
        .and_then(|value| workspace::verified_workspace(&PathBuf::from(value)))
    {
        return Ok(root
            .join(".a2swe/protocol")
            .join(format!("{}.json", flobot_profile()?)));
    }
    std::env::var_os("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join("a2swe/protocol/connection.json"))
        .ok_or_else(|| "Windows local application data directory unavailable".to_owned())
}
fn run_protocol(args: &[String]) -> Result<(), String> {
    let arg = |name: &str| {
        args.windows(2)
            .find(|v| v[0] == name)
            .map(|v| PathBuf::from(&v[1]))
    };
    let workspace = arg("--workspace")
        .and_then(|p| workspace::verified_workspace(&p))
        .ok_or("Expected --workspace pointing to the a2swe framework")?;
    let descriptor = arg("--connection-file")
        .map(Ok)
        .unwrap_or_else(connection_file)?;
    let manager = BridgeManager::new(
        None,
        &AppSettings {
            workspace: workspace.to_string_lossy().into_owned(),
            node_path: None,
        },
    );
    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    let result = runtime.block_on(protocol::serve(manager.clone(), descriptor));
    manager.shutdown();
    result
}
fn main() {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.first().is_some_and(|arg| arg == "--protocol-only") {
        if let Err(error) = run_protocol(&args) {
            eprintln!("{error}");
            std::process::exit(1)
        }
    } else {
        run();
    }
}
