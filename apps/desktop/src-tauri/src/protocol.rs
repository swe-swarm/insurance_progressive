use super::{agent_process::AgentProcess, BridgeManager};
use axum::{
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::post,
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    convert::Infallible,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::watch;
use uuid::Uuid;

struct LocalMcp {
    root: PathBuf,
    authority: String,
    token: String,
}
fn local_mcp_state() -> &'static Mutex<Option<LocalMcp>> {
    static STATE: std::sync::OnceLock<Mutex<Option<LocalMcp>>> = std::sync::OnceLock::new();
    STATE.get_or_init(|| Mutex::new(None))
}
pub(crate) fn local_mcp_config(root: &std::path::Path) -> Option<Value> {
    let canonical = root.canonicalize().ok()?;
    let state = local_mcp_state().lock().ok()?;
    let current = state.as_ref()?;
    if current.root != canonical {
        return None;
    }
    Some(
        json!({"type":"http","name":"a2swe","url":format!("http://{}/mcp",current.authority),"headers":[{"name":"Authorization","value":format!("Bearer {}",current.token)}]}),
    )
}

const CONNECTION: &str = "a2swe-connection-id";
struct History {
    next: u64,
    bytes: usize,
    rows: VecDeque<(u64, String)>,
}
pub struct EventLog {
    history: Mutex<History>,
    change: watch::Sender<u64>,
}
impl Default for EventLog {
    fn default() -> Self {
        Self {
            history: Mutex::new(History {
                next: 0,
                bytes: 0,
                rows: VecDeque::new(),
            }),
            change: watch::channel(0).0,
        }
    }
}
impl EventLog {
    pub fn publish(&self, message: Value) {
        let mut h = self.history.lock().unwrap();
        let encoded = message.to_string();
        h.next += 1;
        let id = h.next;
        h.bytes += encoded.len();
        h.rows.push_back((id, encoded));
        while h.rows.len() > 512 || (h.bytes > 8 * 1024 * 1024 && h.rows.len() > 1) {
            if let Some((_, row)) = h.rows.pop_front() {
                h.bytes -= row.len();
            }
        }
        self.change.send_replace(id);
    }
    pub(crate) fn after(&self, cursor: u64) -> Option<Vec<(u64, String)>> {
        let h = self.history.lock().unwrap();
        if cursor > h.next
            || h.rows
                .front()
                .is_some_and(|(n, _)| cursor.saturating_add(1) < *n)
        {
            return None;
        }
        Some(
            h.rows
                .iter()
                .filter(|(n, _)| *n > cursor)
                .cloned()
                .collect(),
        )
    }
}
struct Connection {
    agent: AgentProcess,
    events: Arc<EventLog>,
    touched: Mutex<Instant>,
}
type Connections = Arc<Mutex<HashMap<String, Arc<Connection>>>>;
#[derive(Clone)]
struct Host {
    bridge: BridgeManager,
    authority: String,
    token: String,
    connections: Connections,
}
impl Host {
    fn authorized(&self, headers: &HeaderMap) -> bool {
        let header = |name: &str| headers.get(name).and_then(|s| s.to_str().ok());
        header("host") == Some(self.authority.as_str())
            && header("origin").is_none_or(|v| v == format!("http://{}", self.authority))
            && header("authorization").and_then(|s| s.strip_prefix("Bearer "))
                == Some(self.token.as_str())
    }
    fn connection(&self, headers: &HeaderMap) -> Option<Arc<Connection>> {
        let key = headers.get(CONNECTION)?.to_str().ok()?;
        let connection = self.connections.lock().unwrap().get(key)?.clone();
        *connection.touched.lock().unwrap() = Instant::now();
        Some(connection)
    }
    async fn call(&self, method: String, params: Value) -> Result<Value, String> {
        let bridge = self.bridge.clone();
        tokio::task::spawn_blocking(move || bridge.request(&method, params))
            .await
            .map_err(|e| e.to_string())?
    }
}
fn rpc(id: &Value, result: Result<Value, String>) -> Response {
    Json(match result {
        Ok(v) => json!({"jsonrpc":"2.0","id":id,"result":v}),
        Err(e) => json!({"jsonrpc":"2.0","id":id,"error":{"code":-32000,"message":e}}),
    })
    .into_response()
}
async fn acp(State(host): State<Host>, headers: HeaderMap, Json(mut msg): Json<Value>) -> Response {
    if !host.authorized(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let id = msg.get("id").cloned().unwrap_or(Value::Null);
    if msg.get("jsonrpc") != Some(&json!("2.0")) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let method = msg["method"].as_str().unwrap_or("").to_owned();
    if method == "initialize" {
        if id.is_null() {
            return StatusCode::BAD_REQUEST.into_response();
        }
        let log = Arc::new(EventLog::default());
        let root = match host.bridge.workspace() {
            Ok(root) => root,
            Err(e) => return rpc(&id, Err(e)),
        };
        let key = Uuid::new_v4().to_string();
        let connection = {
            let mut sessions = host.connections.lock().unwrap();
            if sessions.len() >= 16 {
                return StatusCode::TOO_MANY_REQUESTS.into_response();
            }
            let agent = match AgentProcess::launch(&root, log.clone()) {
                Ok(agent) => agent,
                Err(e) => return rpc(&id, Err(e)),
            };
            let c = Arc::new(Connection {
                agent,
                events: log,
                touched: Mutex::new(Instant::now()),
            });
            sessions.insert(key.clone(), c.clone());
            c
        };
        let result = connection.agent.send(msg).await;
        if let Ok(Some(mut reply)) = result {
            if reply.get("result").is_some() {
                reply["result"]["_meta"]["a2swe"] =
                    json!({"transport":"http-sse","uiMethod":"_a2swe/call","mcp":"/mcp"});
                let mut response = Json(reply).into_response();
                response
                    .headers_mut()
                    .insert(CONNECTION, key.parse().unwrap());
                return response;
            }
            host.connections.lock().unwrap().remove(&key);
            return Json(reply).into_response();
        }
        host.connections.lock().unwrap().remove(&key);
        return rpc(&id, Err("Copilot ACP initialization failed".into()));
    }
    let Some(conn) = host.connection(&headers) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if method == "_a2swe/call" {
        let Some(name) = msg["params"]["method"].as_str() else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        let result = host
            .call(name.to_owned(), msg["params"]["arguments"].clone())
            .await;
        return rpc(&id, result);
    }
    if matches!(
        method.as_str(),
        "session/new" | "session/load" | "session/resume" | "session/fork"
    ) {
        let cwd = msg["params"]["cwd"]
            .as_str()
            .and_then(|p| std::path::Path::new(p).canonicalize().ok());
        let root = host
            .bridge
            .workspace()
            .ok()
            .and_then(|p| p.canonicalize().ok());
        if !matches!((cwd,root),(Some(dir),Some(root)) if dir.is_dir()&&dir.starts_with(&root)) {
            return rpc(
                &id,
                Err("Session directory must be inside the active workspace".into()),
            );
        }
        let Some(servers) = msg["params"]["mcpServers"].as_array_mut() else {
            return rpc(&id, Err("Expected mcpServers array".into()));
        };
        if servers.iter().any(|s| s["name"] == "a2swe") {
            return rpc(
                &id,
                Err("The a2swe server name is reserved for the desktop".into()),
            );
        }
        servers.push(json!({"type":"http","name":"a2swe","url":format!("http://{}/mcp",host.authority),"headers":[{"name":"Authorization","value":format!("Bearer {}",host.token)}]}));
    }
    match conn.agent.send(msg).await {
        Ok(Some(v)) => Json(v).into_response(),
        Ok(None) => StatusCode::ACCEPTED.into_response(),
        Err(e) => rpc(&id, Err(e)),
    }
}
async fn stream(State(host): State<Host>, headers: HeaderMap) -> Response {
    if !host.authorized(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(connection) = host.connection(&headers) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let log = connection.events.clone();
    drop(connection);
    let mut changed = log.change.subscribe();
    let mut cursor = match headers.get("last-event-id") {
        Some(id) => match id.to_str().ok().and_then(|s| s.parse::<u64>().ok()) {
            Some(n) => n,
            None => return StatusCode::BAD_REQUEST.into_response(),
        },
        None => log
            .history
            .lock()
            .unwrap()
            .rows
            .front()
            .map_or(*changed.borrow(), |(n, _)| n - 1),
    };
    if log.after(cursor).is_none() {
        return StatusCode::GONE.into_response();
    }
    let events = async_stream::stream! {
        loop{
            let Some(pending)=log.after(cursor) else{yield Ok::<_,Infallible>(Event::default().event("reset").data("replay window expired"));break};
            for (n,data) in pending{cursor=n;yield Ok::<_,Infallible>(Event::default().id(n.to_string()).event("message").data(data));}
            if changed.changed().await.is_err(){break}
        }
    };
    Sse::new(events)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(12)))
        .into_response()
}
async fn disconnect(State(host): State<Host>, headers: HeaderMap) -> Response {
    if !host.authorized(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let c = headers
        .get(CONNECTION)
        .and_then(|s| s.to_str().ok())
        .and_then(|id| host.connections.lock().unwrap().remove(id));
    if let Some(c) = c {
        c.agent.shutdown().await;
        StatusCode::NO_CONTENT.into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}
async fn mcp(State(host): State<Host>, headers: HeaderMap, Json(msg): Json<Value>) -> Response {
    if !host.authorized(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if msg["jsonrpc"] != "2.0" {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let id = &msg["id"];
    if id.is_null() {
        return StatusCode::ACCEPTED.into_response();
    }
    let result = match msg["method"].as_str() {
        Some("initialize") => Ok(
            json!({"protocolVersion":match msg["params"]["protocolVersion"].as_str(){Some("2025-03-26")=>"2025-03-26",Some("2025-06-18")=>"2025-06-18",_=>"2025-11-25"},"capabilities":{"tools":{}},"serverInfo":{"name":"a2swe","version":env!("CARGO_PKG_VERSION")}}),
        ),
        Some("ping") => Ok(json!({})),
        Some("tools/list") => host
            .call("tools.list".into(), json!({}))
            .await
            .and_then(|catalog| {
                let tools = catalog["tools"]
                    .as_array()
                    .ok_or("Missing desktop tool catalog")?;
                Ok(json!({"tools":tools}))
            }),
        Some("tools/call") => match host.call("tools.call".into(), msg["params"].clone()).await {
            Ok(value) => Ok(json!({"content":[{"type":"text","text":value.to_string()}]})),
            Err(e) => Ok(json!({"isError":true,"content":[{"type":"text","text":e}]})),
        },
        _ => return Json(
            json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Unknown MCP method"}}),
        )
        .into_response(),
    };
    rpc(id, result)
}
pub async fn serve(bridge: BridgeManager, descriptor: PathBuf) -> Result<(), String> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| e.to_string())?;
    let authority = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .to_string();
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    *local_mcp_state()
        .lock()
        .map_err(|_| "Native MCP scope unavailable")? = Some(LocalMcp {
        root: bridge
            .workspace()?
            .canonicalize()
            .map_err(|e| e.to_string())?,
        authority: authority.clone(),
        token: token.clone(),
    });
    let media = Arc::new(super::native_media::NativeMedia::new(
        bridge.workspace()?,
        format!("http://{authority}"),
    ));
    *bridge
        .media
        .lock()
        .map_err(|_| "Native media state unavailable")? = Some(media.clone());
    let host = Host {
        bridge: bridge.clone(),
        authority: authority.clone(),
        token: token.clone(),
        connections: Arc::default(),
    };
    let api = Router::new()
        .route("/acp", post(acp).get(stream).delete(disconnect))
        .route("/mcp", post(mcp))
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .with_state(host.clone())
        .merge(super::native_media::router(media));
    fs::create_dir_all(descriptor.parent().ok_or("Invalid connection descriptor")?)
        .map_err(|e| e.to_string())?;
    let tmp = descriptor.with_extension(Uuid::new_v4().to_string());
    fs::write(&tmp,json!({"endpoint":format!("http://{authority}/acp"),"token":token,"pid":std::process::id()}).to_string()).map_err(|e|e.to_string())?;
    fs::rename(tmp, &descriptor).map_err(|e| e.to_string())?;
    let mut desktop = bridge.app.events.subscribe();
    let sessions = host.connections.clone();
    let relay = tokio::spawn(async move {
        loop {
            match desktop.recv().await {
                Ok(event) => {
                    for session in sessions.lock().unwrap().values() {
                        session.events.publish(
                            json!({"jsonrpc":"2.0","method":"_a2swe/event","params":event}),
                        );
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
    });
    let expiry = tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(600)).await;
            host.connections.lock().unwrap().retain(|_, c| {
                c.touched.lock().unwrap().elapsed() < Duration::from_secs(12 * 3600)
            });
        }
    });
    let result = axum::serve(listener, api)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .map_err(|e| e.to_string());
    relay.abort();
    expiry.abort();
    {
        let mut state = local_mcp_state().lock().unwrap();
        if state.as_ref().is_some_and(|v| v.token == token) {
            *state = None;
        }
    }
    if fs::read(&descriptor)
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .is_some_and(|v| v["token"] == token)
    {
        let _ = fs::remove_file(descriptor);
    }
    result
}
