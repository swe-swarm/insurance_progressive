use super::protocol::EventLog;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::oneshot,
};

type ReplyMap = Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>;

/// One stdio agent per authenticated client. Its requests, permissions and updates stay on that connection.
pub struct AgentProcess {
    child: tokio::sync::Mutex<Child>,
    stdin: tokio::sync::Mutex<ChildStdin>,
    pending: ReplyMap,
}

pub(crate) fn executable() -> PathBuf {
    if let Some(path) = ["A2SWE_COPILOT_EXE", "A2SWE_COPILOT_CLI", "COPILOT_CLI_PATH"]
        .iter()
        .find_map(|name| std::env::var_os(name))
    {
        return path.into();
    }
    if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
        let installed = PathBuf::from(dir).join("Microsoft/WinGet/Links/copilot.exe");
        if installed.is_file() {
            return installed;
        }
    }
    PathBuf::from("copilot")
}
impl AgentProcess {
    pub fn launch(workspace: &Path, events: Arc<EventLog>) -> Result<Self, String> {
        let mut command = Command::new(executable());
        command
            .arg("--acp")
            .current_dir(workspace)
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .spawn()
            .map_err(|e| format!("Unable to launch the native Copilot ACP program: {e}"))?;
        let stdout = child.stdout.take().ok_or("ACP stdout unavailable")?;
        let stdin = child.stdin.take().ok_or("ACP stdin unavailable")?;
        let pending: ReplyMap = Arc::default();
        let waiting = pending.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if message.get("method").is_some() {
                    events.publish(message);
                } else if let Some(id) = message.get("id") {
                    let sender = waiting.lock().unwrap().remove(&id.to_string());
                    if let Some(sender) = sender {
                        let _ = sender.send(message);
                    }
                }
            }
            waiting.lock().unwrap().clear();
            events.publish(json!({"jsonrpc":"2.0","method":"_a2swe/agentExited","params":{}}));
        });
        Ok(Self {
            child: tokio::sync::Mutex::new(child),
            stdin: tokio::sync::Mutex::new(stdin),
            pending,
        })
    }
    async fn write(&self, value: &Value) -> Result<(), String> {
        let mut bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
        bytes.push(b'\n');
        let mut writer = self.stdin.lock().await;
        writer.write_all(&bytes).await.map_err(|e| e.to_string())?;
        writer.flush().await.map_err(|e| e.to_string())
    }
    pub async fn send(&self, message: Value) -> Result<Option<Value>, String> {
        if message.get("method").is_none() || message.get("id").is_none() {
            self.write(&message).await?;
            return Ok(None);
        }
        let id = message["id"].to_string();
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = self.pending.lock().unwrap();
            if pending.len() >= 64 || pending.contains_key(&id) {
                return Err("Too many pending requests or a duplicate ID".into());
            }
            pending.insert(id.clone(), tx);
        }
        let result = match self.write(&message).await {
            Ok(()) => match tokio::time::timeout(Duration::from_secs(7200), rx).await {
                Ok(Ok(reply)) => Ok(Some(reply)),
                Ok(Err(_)) => Err("ACP process exited".into()),
                Err(_) => Err("ACP request timed out".into()),
            },
            Err(error) => Err(error),
        };
        self.pending.lock().unwrap().remove(&id);
        result
    }
    pub async fn shutdown(&self) {
        let mut child = self.child.lock().await;
        let _ = child.kill().await;
        let _ = child.wait().await;
        self.pending.lock().unwrap().clear();
    }
}
