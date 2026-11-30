//! Native UI sessions use real ACP; project workers are independent durable processes.
use super::{
    agent_process::{executable, AgentProcess},
    native_workspace,
    protocol::EventLog,
    DesktopEvents,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::process::Command;
static RPC_ID: AtomicU64 = AtomicU64::new(10000);
fn runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static RT: OnceLock<Result<tokio::runtime::Runtime, String>> = OnceLock::new();
    RT.get_or_init(|| tokio::runtime::Runtime::new().map_err(|e| e.to_string()))
        .as_ref()
        .map_err(Clone::clone)
}
impl NativeSession {
    async fn abort(&self, root: &Path, p: &Value) -> Result<Value, String> {
        let target = p["projectId"]
            .as_str()
            .map(str::to_owned)
            .or_else(|| self.state.lock().unwrap().project.clone());
        let (agent, session, flag) = {
            let mut s = self.state.lock().unwrap();
            let same = s.project == target;
            let flag = target.as_ref().and_then(|id| s.aborts.get(id)).cloned();
            if same {
                s.busy = false;
                s.phase = "aborted".into();
                s.pending.clear();
                s.inputs.clear();
            }
            (
                if same { s.agent.clone() } else { None },
                if same { s.session.clone() } else { None },
                flag,
            )
        };
        if let Some(flag) = flag {
            flag.store(true, Ordering::SeqCst);
        } else if let Some(id) = &target {
            let state = self.inspect_generation(root, id)?;
            if state["state"] == "running" {
                let pid = state["workerPid"].as_u64().ok_or(
                    "This running worker has no verified process ownership; retained status only",
                )? as u32;
                let stamp = state["workerCreated"]
                    .as_u64()
                    .ok_or("Worker creation receipt absent")?;
                if process_stamp(pid) != Some(stamp) {
                    return Err("Worker process ownership changed; cancellation refused".into());
                }
                if discover_worker(root, id) != Some((pid, stamp)) {
                    return Err(
                        "Recovered worker executable/project ownership could not be verified"
                            .into(),
                    );
                }
                kill_pid(pid).await;
                self.generation_event(root,id,json!({"state":"aborted","phase":"aborted","error":"User stopped this native project worker"}));
            }
        }
        if let (Some(agent), Some(id)) = (agent, session) {
            agent
                .send(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":id}}))
                .await?;
            self.event("agent.status", json!({"state":"aborted"}));
        }
        Ok(json!({"aborted":true,"projectId":target}))
    }
    async fn generate(&self, root: &Path, p: &Value) -> Result<Value, String> {
        validate_generation(p)?;
        let brief = text(p, "brief")?;
        let name = p["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| brief.lines().next().unwrap_or("Native project"))
            .chars()
            .take(160)
            .collect::<String>();
        let id = p["id"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format!("native-{}", uuid::Uuid::new_v4().simple()));
        if !valid_id(&id) {
            return Err("Native project ID must be a lowercase slug".into());
        }
        if let Some(g) = self.state.lock().unwrap().generations.get(&id).cloned() {
            if matches!(g["state"].as_str(), Some("queued" | "running")) {
                return Ok(
                    json!({"projectId":id,"path":format!("projects/{id}"),"state":"running","sessionId":g["sessionId"],"requestPath":format!("projects/{id}/canonical/generation-request.json"),"duplicate":true}),
                );
            }
        }
        let worker = worker(root)?;
        let copilot = executable();
        if !copilot.is_absolute() || !copilot.is_file() {
            return Err(
                "Native Copilot executable unavailable; configure A2SWE_COPILOT_EXE".into(),
            );
        }
        let projects = safe(root, "projects", false)?;
        fs::create_dir_all(&projects).map_err(|e| e.to_string())?;
        let project = safe(root, &format!("projects/{id}"), false)?;
        fs::create_dir(&project)
            .map_err(|e| format!("Native project already exists or cannot be created: {e}"))?;
        for directory in ["canonical", "agent", "intake"] {
            fs::create_dir_all(project.join(directory)).map_err(|e| e.to_string())?;
        }
        let mut request = json!({"schemaVersion":"1.0.0","id":id,"name":name,"kind":p["kind"].as_str().unwrap_or("topic"),"brief":brief,"sources":p["sources"].as_array().cloned().unwrap_or_default(),"libraryPaths":[],"voiceProfile":p["voiceProfile"].as_str().unwrap_or("am_michael"),"speed":p["speed"].as_f64().unwrap_or(1.0),"formats":p["formats"].as_array().cloned().unwrap_or(vec![json!("html"),json!("adaptiveDeck"),json!("pptx"),json!("docx"),json!("pdf"),json!("png"),json!("jpeg"),json!("remotion")]),"mode":p["mode"].as_str().unwrap_or("auto")});
        for key in [
            "audience",
            "brandUrl",
            "timeout",
            "quality",
            "narrativeVariants",
        ] {
            if let Some(value) = p.get(key) {
                request[key] = value.clone();
            }
        }
        atomic(&project.join("canonical/generation-request.json"), &request)?;
        atomic(
            &project.join("agent/runbook.json"),
            &json!({"schemaVersion":"1.0.0","runbookId":id,"projectId":id,"updatedAt":now(),"domainDigest":null,"contentDigest":null,"stage":"intake","gates":[],"stages":[{"name":"intake","status":"in_progress","owner":"native-copilot","dependencies":[],"evidencePaths":["canonical/generation-request.json"]}],"artifacts":[],"blockers":[],"nextAction":"Capture requested sources, author and validate canonical content with actual Copilot ACP, then produce an unpromoted native review package."}),
        )?;
        let busy_chat = self.state.lock().unwrap().busy;
        let started = if busy_chat {
            // Prepare an actual project session without switching or cancelling
            // the selected chat. Worker production does not depend on attachment.
            let agent = self.state.lock().unwrap().agent.clone();
            if let Some(agent) = agent {
                let mcp = super::protocol::local_mcp_config(root)
                    .into_iter()
                    .collect::<Vec<_>>();
                match rpc(
                    &agent,
                    "session/new",
                    json!({"cwd":project,"mcpServers":mcp}),
                    15,
                )
                .await
                {
                    Ok(v) if v["sessionId"].is_string() => {
                        let mut s = self.state.lock().unwrap();
                        s.sessions
                            .insert(id.clone(), v["sessionId"].as_str().unwrap().into());
                        Self::persist(root, &s)?;
                        json!({"sessionId":v["sessionId"],"attached":false})
                    }
                    Ok(_) => {
                        json!({"sessionId":null,"attached":false,"chatAttachmentError":"ACP did not return a session ID"})
                    }
                    Err(e) => json!({"sessionId":null,"attached":false,"chatAttachmentError":e}),
                }
            } else {
                json!({"sessionId":null,"attached":false})
            }
        } else {
            self.start(root,&json!({"projectId":id,"permissions":p["permissions"].as_str().unwrap_or("ask"),"new":true})).await?
        };
        let job = json!({"schemaVersion":"1.0.0","request":{"name":name,"brief":brief,"audience":p["audience"].as_str().unwrap_or("Executive decision-makers"),"companyName":p["companyName"].as_str().unwrap_or(&name),"brandUrl":p["brandUrl"].as_str().unwrap_or(""),"sources":p["sources"].as_array().cloned().unwrap_or_default(),"voiceProfile":p["voiceProfile"].as_str().unwrap_or("am_michael"),"speed":p["speed"].as_f64().unwrap_or(1.0)}});
        let job_file = project.join("intake/native-author-job.json");
        atomic(&job_file, &job)?;
        let out_file = project.join("intake/native-controller-worker-out.json");
        let err_file = project.join("intake/native-controller-worker-errors.log");
        let mut command = Command::new(&worker);
        command
            .arg("--workspace")
            .arg(super::portable_path(root.to_path_buf()))
            .arg("--project")
            .arg(&id)
            .arg("--author-job")
            .arg(super::portable_path(job_file.clone()))
            .arg("--copilot-exe")
            .arg(&copilot)
            .kill_on_drop(false)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::from(
                fs::File::create(&out_file).map_err(|e| e.to_string())?,
            ))
            .stderr(std::process::Stdio::from(
                fs::File::create(&err_file).map_err(|e| e.to_string())?,
            ));
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        let pid = child.id().ok_or("Native worker PID unavailable")?;
        let created = process_stamp(pid);
        atomic(
            &project.join("intake/native-controller-job.json"),
            &json!({"schemaVersion":"1.0.0","projectId":id,"pid":pid,"created":created,"startedAt":now(),"worker":worker,"jobFile":"intake/native-author-job.json","deadlineSeconds":3600}),
        )?;
        let abort = Arc::new(AtomicBool::new(false));
        {
            let mut s = self.state.lock().unwrap();
            s.aborts.insert(id.clone(), abort.clone());
            s.generations.insert(id.clone(),json!({"projectId":id,"state":"running","phase":"starting","attempts":1,"startedAt":now(),"sessionId":started["sessionId"],"workerPid":pid,"workerCreated":created,"runtime":"native-acp","statusLine":"Independent native source and production worker started; one-hour maximum."}));
            Self::persist(root, &s)?;
        }
        self.generation_event(root, &id, json!({"state":"running","phase":"starting"}));
        let this = self.clone();
        let root = root.to_path_buf();
        let project_id = id.clone();
        tokio::spawn(async move {
            let began = std::time::Instant::now();
            let result: Result<Value, String> = async {
                loop {
                    if abort.load(Ordering::SeqCst) || began.elapsed() > Duration::from_secs(3600) {
                        if created.is_some() && process_stamp(pid) == created {
                            kill_pid(pid).await;
                        }
                        let _ = child.wait().await;
                        return Err(if abort.load(Ordering::SeqCst) {
                            "Native worker aborted; intake evidence retained"
                        } else {
                            "Native worker one-hour deadline exceeded; intake evidence retained"
                        }
                        .into());
                    }
                    let _ = this.inspect_generation(&root, &project_id);
                    if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                        if !status.success() {
                            return Err(format!(
                                "Native author/production worker failed: {}",
                                fs::read_to_string(&err_file).unwrap_or_default()
                            ));
                        }
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
                let result = read(&out_file)?;
                verify_completion(&project, &project_id, &result)?;
                Ok(result)
            }
            .await;
            let update = match result {
                Ok(manifest) => completion(&project_id, &manifest),
                Err(e) => {
                    json!({"state":if abort.load(Ordering::SeqCst){"aborted"}else{"failed"},"phase":"finished","error":e})
                }
            };
            this.generation_event(&root, &project_id, update);
            {
                let mut s = this.state.lock().unwrap();
                if s.root.as_deref() == Some(root.as_path()) {
                    s.aborts.remove(&project_id);
                }
            }
        });
        Ok(
            json!({"projectId":id,"path":format!("projects/{id}"),"sessionId":started["sessionId"],"chatAttached":started["attached"].as_bool().unwrap_or(true),"state":"running","requestPath":format!("projects/{id}/canonical/generation-request.json"),"native":true,"workerPid":pid}),
        )
    }
    fn generation_event(&self, root: &Path, id: &str, update: Value) {
        let value = {
            let mut s = self.state.lock().unwrap();
            if s.root.as_deref() != Some(root) {
                return;
            }
            let state = s
                .generations
                .entry(id.into())
                .or_insert(json!({"projectId":id}));
            if let Some(map) = update.as_object() {
                for (k, v) in map {
                    state[k] = v.clone();
                }
            }
            state["updatedAt"] = json!(now());
            let mut value = state.clone();
            value["activeProjectId"] = json!(id);
            if let Some(session) = s.sessions.get(id) {
                value["sessionId"] = json!(session);
            }
            let _ = Self::persist(root, &s);
            value
        };
        self.event("project.generation.status", value);
    }
    fn inspect_generation(&self, root: &Path, id: &str) -> Result<Value, String> {
        if self.state.lock().unwrap().root.as_deref() != Some(root) {
            return Err("Native workspace changed; detached worker continues independently".into());
        }
        let project = project_root(root, id)?;
        let old = self
            .state
            .lock()
            .unwrap()
            .generations
            .get(id)
            .cloned()
            .unwrap_or(json!({"projectId":id}));
        let status =
            match safe(&project, "intake/native-author-status.json", true).and_then(|p| read(&p)) {
                Ok(v) => v,
                Err(_) => {
                    if matches!(old["state"].as_str(), Some("queued" | "running")) {
                        let pid = old["workerPid"].as_u64().unwrap_or(0) as u32;
                        let stamp = old["workerCreated"].as_u64().unwrap_or(0);
                        if pid == 0 || process_stamp(pid) != Some(stamp) {
                            let detail = fs::read_to_string(
                                project.join("intake/native-controller-worker-errors.log"),
                            )
                            .unwrap_or_else(|_| {
                                "Native worker exited before publishing intake status".into()
                            });
                            self.generation_event(
                                root,
                                id,
                                json!({"state":"failed","phase":"startup","error":detail}),
                            );
                            return Ok(self
                                .state
                                .lock()
                                .unwrap()
                                .generations
                                .get(id)
                                .cloned()
                                .unwrap_or(Value::Null));
                        }
                    }
                    return Ok(if old.get("state").is_some() {
                        old
                    } else {
                        Value::Null
                    });
                }
            };
        let mut update = json!({"state":"running","phase":status["phase"],"statusLine":status["detail"],"workerStatus":status});
        if status["phase"] == "completed" || status["status"] == "completed" {
            if let Some(path) = status["manifestPath"].as_str() {
                let candidate = Path::new(path).canonicalize().map_err(|e| e.to_string())?;
                let relative = candidate
                    .strip_prefix(&project)
                    .map_err(|_| "Native completion path escapes its project")?
                    .to_string_lossy()
                    .replace('\\', "/");
                let manifest = read(&safe(&project, &relative, true)?)?;
                verify_completion(&project, id, &manifest)?;
                update = completion(id, &manifest);
            } else {
                update = json!({"state":"needs-attention","phase":"authored","error":"Native authoring completed without a verified production manifest"});
            }
        } else if status["phase"] == "failed" || status["status"] == "failed" {
            update["state"] = json!("failed");
            update["error"] = status["detail"].clone();
        } else {
            let registered = safe(&project, "intake/native-controller-job.json", true)
                .and_then(|p| read(&p))
                .ok();
            let process = registered
                .as_ref()
                .and_then(|v| Some((v["pid"].as_u64()? as u32, v["created"].as_u64()?)))
                .or_else(|| {
                    Some((
                        old["workerPid"].as_u64()? as u32,
                        old["workerCreated"].as_u64()?,
                    ))
                })
                .or_else(|| discover_worker(root, id));
            if let Some((pid, created)) = process {
                if process_stamp(pid) == Some(created) {
                    update["workerPid"] = json!(pid);
                    update["workerCreated"] = json!(created);
                } else {
                    update["state"] = json!("failed");
                    update["error"] = json!(
                        "Native worker is no longer running; retained intake status is incomplete"
                    );
                }
            } else {
                update["state"] = json!("needs-attention");
                update["error"]=json!("Retained native intake status has no verified running worker or completion manifest");
            }
        }
        let changed = update
            .as_object()
            .unwrap()
            .iter()
            .any(|(k, v)| old.get(k) != Some(v));
        if changed {
            self.generation_event(root, id, update);
        }
        Ok(self
            .state
            .lock()
            .unwrap()
            .generations
            .get(id)
            .cloned()
            .unwrap_or(Value::Null))
    }
}
impl NativeSession {
    fn scoped_event(&self, name: &str, session: &str, epoch: u64, mut data: Value) {
        let s = self.state.lock().unwrap();
        if s.epoch != epoch || s.session.as_deref() != Some(session) {
            return;
        }
        data["sessionId"] = json!(session);
        if let Some(project) = &s.project {
            data["activeProjectId"] = json!(project);
        }
        let _ = self
            .events
            .emit("a2swe-bridge-event", json!({"event":name,"data":data}));
    }
}
fn completion(id: &str, manifest: &Value) -> Value {
    let prefix = format!(
        "projects/{id}/qc/native-production/{}",
        &manifest["runId"].as_str().unwrap()[..20]
    );
    let outputs=[("html","index.html"),("adaptiveDeck","deck.json"),("pptx","presentation.pptx"),("docx","document.docx"),("pdf","document.pdf"),("png","poster.png"),("jpeg","poster.jpg"),("mp4","movie.mp4")].iter().map(|(format,path)|json!({"format":format,"path":format!("{prefix}/{path}"),"engine":"native"})).collect::<Vec<_>>();
    json!({"state":"completed","phase":"completed","error":null,"completion":{"releasePath":prefix,"outputs":outputs,"native":true,"promoted":false,"manifestPath":format!("{prefix}/manifest.json")}})
}
fn validate_generation(p: &Value) -> Result<(), String> {
    let allowed = [
        "schemaVersion",
        "id",
        "name",
        "kind",
        "brief",
        "audience",
        "sources",
        "libraryPaths",
        "voiceProfile",
        "speed",
        "formats",
        "mode",
        "evaluation",
        "brandUrl",
        "distribution",
        "timeout",
        "quality",
        "precisionPreset",
        "precision",
        "pointsBudget",
        "narrativeVariants",
        "permissions",
        "companyName",
    ];
    if let Some(key) = p
        .as_object()
        .ok_or("Expected generation object")?
        .keys()
        .find(|key| !allowed.contains(&key.as_str()))
    {
        return Err(format!("Unsupported native generation option: {key}"));
    }
    let brief = text(p, "brief")?;
    if p["schemaVersion"].as_str().is_some_and(|s| s != "1.0.0") {
        return Err("Unsupported GenerationRequest schemaVersion".into());
    }
    if brief.chars().count() > 12000 {
        return Err("Brief exceeds12000characters".into());
    }
    if p["narrativeVariants"]["enabled"] == true {
        return Err("Native engine currently supports Classic canonical outputs. Turn off Character/Hybrid variants; Remotion/Bob remains available on Node-equipped hosts.".into());
    }
    if p["evaluation"].is_string() {
        return Err("Native adversarial bakeoff not yet supported".into());
    }
    if p["libraryPaths"].as_array().is_some_and(|a| !a.is_empty()) {
        return Err("Native source intake supports public URLs, not library attachments".into());
    }
    if let Some(v) = p.get("sources") {
        if !v.as_array().is_some_and(|a| {
            a.len() <= 20
                && a.iter()
                    .all(|v| v.as_str().is_some_and(|s| s.starts_with("https://")))
        }) {
            return Err("Native sources require up to20 public HTTPS URLs".into());
        }
    }
    if p["speed"]
        .as_f64()
        .is_some_and(|s| !s.is_finite() || !(0.5..=2.0).contains(&s))
    {
        return Err("Invalid native speech speed".into());
    }
    if p.get("speed").is_some() && !p["speed"].is_number() {
        return Err("Native speed must be numeric".into());
    }
    if p["timeout"].as_str().is_some_and(|s| s != "1h") {
        return Err("Native durable workers currently use the one-hour deadline; choose1h".into());
    }
    if p["mode"] == "guided"
        || p["quality"] == "quick"
        || p.get("precision").is_some()
        || p.get("pointsBudget").is_some()
        || p["precisionPreset"]
            .as_str()
            .is_some_and(|s| s != "standard")
        || p["distribution"].is_string()
    {
        return Err("Native generation currently supports automatic full-quality review packages with standard precision and source distribution; guided rounds, quick rendering and distribution overrides require the existing core engine".into());
    }
    if p["kind"].as_str().is_some_and(|s| {
        ![
            "company",
            "customer",
            "topic",
            "framework",
            "repository",
            "tool",
        ]
        .contains(&s)
    }) {
        return Err("Invalid project kind".into());
    }
    if p["formats"].as_array().is_some_and(|a| {
        a.is_empty()
            || a.len() > 8
            || a.iter().any(|v| {
                !v.as_str().is_some_and(|s| {
                    [
                        "html",
                        "adaptiveDeck",
                        "pptx",
                        "docx",
                        "pdf",
                        "png",
                        "jpeg",
                        "remotion",
                    ]
                    .contains(&s)
                })
            })
    }) {
        return Err("Invalid native format selection".into());
    }
    if let Some(formats) = p.get("formats") {
        if !formats.as_array().is_some_and(|a| {
            a.len() == 8
                && [
                    "html",
                    "adaptiveDeck",
                    "pptx",
                    "docx",
                    "pdf",
                    "png",
                    "jpeg",
                    "remotion",
                ]
                .iter()
                .all(|name| a.iter().any(|v| v == name))
        }) {
            return Err("The native baseline currently produces all eight formats; select the full output set".into());
        }
    }
    Ok(())
}
fn text<'a>(v: &'a Value, key: &str) -> Result<&'a str, String> {
    v[key]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Expected {key}"))
}
fn read(path: &Path) -> Result<Value, String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > 16 * 1024 * 1024 {
        return Err("Native JSON exceeds16MiB".into());
    }
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
fn atomic(path: &Path, value: &Value) -> Result<(), String> {
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    fs::write(
        &temp,
        serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    fs::rename(temp, path).map_err(|e| e.to_string())
}
fn trim(rows: &mut Vec<Value>) {
    if rows.len() > 500 {
        rows.drain(..rows.len() - 500);
    }
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id.len() <= 80
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn project_root(root: &Path, id: &str) -> Result<PathBuf, String> {
    native_workspace::dispatch(root, "native.project.inspect", &json!({"projectId":id}))
        .unwrap()?;
    safe(root, &format!("projects/{id}"), true)
}
fn safe(root: &Path, relative: &str, must_exist: bool) -> Result<PathBuf, String> {
    if relative.is_empty()
        || relative.contains(['\\', ':'])
        || relative
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == ".." || s.ends_with(['.', ' ']))
        || relative.chars().any(char::is_control)
    {
        return Err("Invalid native scoped path".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut path = root.clone();
    for part in relative.split('/') {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(meta) => {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x400 != 0 {
                        return Err("Native reparse alias refused".into());
                    }
                }
                if meta.file_type().is_symlink() {
                    return Err("Native symlink refused".into());
                }
                if !path
                    .canonicalize()
                    .map_err(|e| e.to_string())?
                    .starts_with(&root)
                {
                    return Err("Native path escape".into());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    if must_exist && !path.exists() {
        return Err("Native scoped file missing".into());
    }
    Ok(path)
}
fn worker(root: &Path) -> Result<PathBuf, String> {
    let mut paths = vec![];
    if let Some(path) = std::env::var_os("A2SWE_NATIVE_PRODUCTION_WORKER") {
        let p = PathBuf::from(path);
        if !p.is_absolute() {
            return Err("Native worker override must be absolute".into());
        }
        paths.push(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(p) = exe.parent() {
            paths.push(p.join("A2swe.Production.exe"));
            paths.push(p.join("native-production/A2swe.Production.exe"));
        }
    }
    paths.push(root.join("apps/native/A2swe.Production/bin/Release/net10.0-windows/win-x64/publish/A2swe.Production.exe"));
    paths
        .into_iter()
        .find(|p| p.is_file())
        .ok_or("Native Windows production worker unavailable".into())
}
async fn rpc(
    agent: &Arc<AgentProcess>,
    method: &str,
    params: Value,
    seconds: u64,
) -> Result<Value, String> {
    let id = RPC_ID.fetch_add(1, Ordering::Relaxed);
    let response = tokio::time::timeout(
        Duration::from_secs(seconds),
        agent.send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})),
    )
    .await
    .map_err(|_| format!("Native ACP {method} timed out"))??
    .ok_or("Native ACP response absent")?;
    if response.get("error").is_some() {
        return Err(format!("Native ACP {method}: {}", response["error"]));
    }
    response
        .get("result")
        .cloned()
        .ok_or("Native ACP result absent".into())
}
fn permission_result(request: &Value, approved: bool) -> Value {
    permission_option(request, approved)
        .map(|id| json!({"outcome":{"outcome":"selected","optionId":id}}))
        .unwrap_or(json!({"outcome":{"outcome":"cancelled"}}))
}
fn permission_option(request: &Value, approved: bool) -> Option<String> {
    request["params"]["options"]
        .as_array()?
        .iter()
        .find(|v| {
            matches!(
                (approved, v["kind"].as_str()),
                (true, Some("allow_once")) | (false, Some("reject_once"))
            )
        })
        .or_else(|| {
            request["params"]["options"]
                .as_array()?
                .iter()
                .find(|v| !approved && v["kind"] == "reject_always")
        })
        .and_then(|v| v["optionId"].as_str())
        .map(str::to_owned)
}
fn verify_completion(project: &Path, id: &str, result: &Value) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let run = text(result, "runId")?;
    if run.len() != 64
        || !run
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        || result["projectId"] != id
        || result["engine"] != "a2swe-native-windows-1"
        || result["promoted"] != false
    {
        return Err("Native final manifest identity mismatch".into());
    }
    let dir = safe(
        project,
        &format!("qc/native-production/{}", &run[..20]),
        true,
    )?;
    let files = result["files"]
        .as_array()
        .ok_or("Native final files absent")?;
    for name in [
        "presentation.pptx",
        "document.docx",
        "document.pdf",
        "index.html",
        "deck.json",
        "poster.png",
        "poster.jpg",
        "movie.mp4",
        "captions.vtt",
        "video-acceptance.json",
        "audio/raw.wav.json",
    ] {
        if !files.iter().any(|f| f["path"] == name) {
            return Err(format!("Native final primary/receipt absent: {name}"));
        }
    }
    for file in files {
        let path = safe(&dir, text(file, "path")?, true)?;
        let mut input = fs::File::open(&path).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 65536];
        loop {
            let n = input.read(&mut buffer).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            hash.update(&buffer[..n]);
        }
        if format!("{:x}", hash.finalize()) != text(file, "sha256")?
            || fs::metadata(path).map_err(|e| e.to_string())?.len()
                != file["bytes"].as_u64().ok_or("Native file size absent")?
        {
            return Err("Native output hash/size mismatch".into());
        }
    }
    let on_disk = read(&dir.join("manifest.json"))?;
    if on_disk["runId"] != result["runId"] || on_disk["files"] != result["files"] {
        return Err("Native returned manifest differs from published package".into());
    }
    let acceptance = read(&dir.join("video-acceptance.json"))?;
    if acceptance["passed"] != true || acceptance["fullDecode"] != true {
        return Err("Native video acceptance failed".into());
    }
    let speech = read(&dir.join("audio/raw.wav.json"))?;
    if !speech["actualMisakiCalls"]
        .as_array()
        .is_some_and(|a| !a.is_empty())
        || !speech["actualInferenceCalls"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    {
        return Err("Native speech inference receipt absent".into());
    }
    Ok(())
}
#[cfg(windows)]
fn process_stamp(pid: u32) -> Option<u64> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, id: u32) -> isize;
        fn GetProcessTimes(
            process: isize,
            created: *mut u64,
            exit: *mut u64,
            kernel: *mut u64,
            user: *mut u64,
        ) -> i32;
        fn GetExitCodeProcess(process: isize, code: *mut u32) -> i32;
        fn CloseHandle(handle: isize) -> i32;
    }
    unsafe {
        let handle = OpenProcess(0x1000, 0, pid);
        if handle == 0 {
            return None;
        }
        let (mut created, mut exit, mut kernel, mut user) = (0, 0, 0, 0);
        let mut code = 0;
        let valid = GetProcessTimes(handle, &mut created, &mut exit, &mut kernel, &mut user) != 0
            && GetExitCodeProcess(handle, &mut code) != 0
            && code == 259;
        CloseHandle(handle);
        valid.then_some(created)
    }
}
#[cfg(not(windows))]
fn process_stamp(_pid: u32) -> Option<u64> {
    None
}
async fn kill_pid(pid: u32) {
    #[cfg(windows)]
    {
        let exe = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .unwrap_or(PathBuf::from("C:/Windows"))
            .join("System32/taskkill.exe");
        let mut command = Command::new(exe);
        command
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        command.creation_flags(0x08000000);
        let _ = command.status().await;
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status()
            .await;
    }
}
fn discover_worker(root: &Path, id: &str) -> Option<(u32, u64)> {
    #[cfg(windows)]
    {
        let exe = std::env::var_os("SystemRoot")
            .map(PathBuf::from)?
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let script = r#"$r=$env:A2SWE_DISCOVER_ROOT.Replace('\','/'); $p=[regex]::Escape($env:A2SWE_DISCOVER_PROJECT); @(Get-CimInstance Win32_Process -Filter "Name='A2swe.Production.exe'" | Where-Object { $c=$_.CommandLine.Replace('\','/'); $c -match ('--project\s+"?'+$p+'"?(?:\s|$)') -and $c -match ('--workspace\s+"?'+[regex]::Escape($r)+'"?(?:\s|$)') } | Select-Object ProcessId,ExecutablePath) | ConvertTo-Json -Compress"#;
        let mut command = std::process::Command::new(exe);
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        let output = command
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env(
                "A2SWE_DISCOVER_ROOT",
                super::portable_path(root.to_path_buf()),
            )
            .env("A2SWE_DISCOVER_PROJECT", id)
            .output()
            .ok()?;
        let value: Value = serde_json::from_slice(&output.stdout).ok()?;
        let rows = if let Some(rows) = value.as_array() {
            rows.clone()
        } else {
            vec![value]
        };
        for row in rows {
            let path = PathBuf::from(row["ExecutablePath"].as_str()?);
            let canonical = path.canonicalize().ok()?;
            let install = std::env::current_exe()
                .ok()?
                .parent()?
                .canonicalize()
                .ok()?;
            let configured = worker(root).ok().and_then(|p| p.canonicalize().ok());
            if !canonical.starts_with(root)
                && !canonical.starts_with(install)
                && configured.as_ref() != Some(&canonical)
            {
                continue;
            }
            let pid = row["ProcessId"].as_u64()? as u32;
            if let Some(stamp) = process_stamp(pid) {
                return Some((pid, stamp));
            }
        }
    }
    None
}
fn now() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let days = (seconds / 86400) as i64;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let mut y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    y += if m <= 2 { 1 } else { 0 };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        seconds / 3600 % 24,
        seconds / 60 % 60,
        seconds % 60
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn late_terminal_events_cannot_switch_the_new_project_session() {
        let events = DesktopEvents {
            window: None,
            events: tokio::sync::broadcast::channel(8).0,
            view: Arc::new(Mutex::new(Value::Null)),
            form: Arc::default(),
        };
        let mut receiver = events.events.subscribe();
        let controller = NativeSession::new(events);
        {
            let mut s = controller.state.lock().unwrap();
            s.session = Some("new-session".into());
            s.project = Some("new-project".into());
            s.epoch = 9;
        }
        controller.scoped_event("agent.status", "old-session", 8, json!({"state":"idle"}));
        assert!(receiver.try_recv().is_err());
        controller.scoped_event("agent.status", "new-session", 9, json!({"state":"ready"}));
        let event = receiver.try_recv().unwrap();
        assert_eq!(event["data"]["sessionId"], "new-session");
        assert_eq!(event["data"]["activeProjectId"], "new-project");
    }
    #[test]
    fn permission_never_invents_allow_or_grants_persistent_authority() {
        let p = json!({"params":{"options":[{"kind":"allow_always","optionId":"persistent"},{"kind":"allow_once","optionId":"once"},{"kind":"reject_once","optionId":"no"}]}});
        assert_eq!(permission_option(&p, true).as_deref(), Some("once"));
        assert_eq!(permission_option(&p, false).as_deref(), Some("no"));
        assert!(permission_option(
            &json!({"params":{"options":[{"kind":"reject_once","optionId":"no"}]}}),
            true
        )
        .is_none());
    }
    #[test]
    fn native_defaults_supported_and_unsupported_requests_explicit() {
        assert!(validate_generation(&json!({"brief":"Original factual overview","sources":[],"narrativeVariants":{"enabled":false}})).is_ok());
        for patch in [
            json!({"narrativeVariants":{"enabled":true}}),
            json!({"libraryPaths":["a.pdf"]}),
            json!({"evaluation":"adversarial-bakeoff"}),
            json!({"sources":["http://unsafe"]}),
        ] {
            let mut v = json!({"brief":"Original request"});
            for (k, val) in patch.as_object().unwrap() {
                v[k] = val.clone();
            }
            assert!(validate_generation(&v).is_err());
        }
    }
    #[test]
    fn timestamps_ids_and_process_ownership_are_real() {
        assert!(now().ends_with('Z'));
        assert_eq!(now().len(), 20);
        assert!(valid_id("original-1"));
        for id in ["../escape", "folder/project", "CON", "", "mixedCase"] {
            assert!(!valid_id(id));
        }
        #[cfg(windows)]
        assert!(process_stamp(std::process::id()).is_some());
    }
}
#[derive(Clone)]
pub struct NativeSession {
    state: Arc<Mutex<State>>,
    events: DesktopEvents,
    lifecycle: Arc<tokio::sync::Mutex<()>>,
}
impl std::fmt::Debug for NativeSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NativeSession").finish_non_exhaustive()
    }
}
#[derive(Default)]
struct State {
    root: Option<PathBuf>,
    agent: Option<Arc<AgentProcess>>,
    log: Option<Arc<EventLog>>,
    processed_cursor: u64,
    session: Option<String>,
    saved: Option<String>,
    project: Option<String>,
    sessions: HashMap<String, String>,
    phase: String,
    busy: bool,
    epoch: u64,
    permissions: String,
    assistant: String,
    transcript: Vec<Value>,
    pending: HashMap<String, Value>,
    inputs: HashMap<String, Value>,
    generations: HashMap<String, Value>,
    aborts: HashMap<String, Arc<AtomicBool>>,
}
const METHODS: &[&str] = &[
    "status",
    "context",
    "context.refresh",
    "agent.snapshot",
    "agent.start",
    "agent.send",
    "agent.abort",
    "agent.permission",
    "agent.input",
    "project.generate",
    "project.generation.status",
];
impl NativeSession {
    pub(crate) fn new(events: DesktopEvents) -> Self {
        Self {
            state: Arc::default(),
            events,
            lifecycle: Arc::new(tokio::sync::Mutex::new(())),
        }
    }
    pub(crate) fn request(
        &self,
        root: &Path,
        method: &str,
        params: Value,
    ) -> Option<Result<Value, String>> {
        if !METHODS.contains(&method) {
            return None;
        }
        Some((|| {
            let root = root.canonicalize().map_err(|e| e.to_string())?;
            self.load(&root)?;
            runtime()?.block_on(self.handle(root, method, params))
        })())
    }
    /// Durable project workers deliberately survive UI selection changes and host shutdown.
    pub(crate) fn shutdown(&self) {
        let agent = {
            let mut s = self.state.lock().unwrap();
            s.epoch += 1;
            s.busy = false;
            s.phase = "idle".into();
            s.agent.take()
        };
        if let (Some(agent), Ok(rt)) = (agent, runtime()) {
            rt.block_on(agent.shutdown());
        }
    }
    fn load(&self, root: &Path) -> Result<(), String> {
        let mut s = self.state.lock().map_err(|_| "Native session lock")?;
        if s.root.as_deref() == Some(root) {
            return Ok(());
        }
        if s.agent.is_some() || s.busy {
            return Err("Stop the active chat before switching workspaces".into());
        }
        let next_epoch = s.epoch + 1;
        *s = State {
            epoch: next_epoch,
            root: Some(root.into()),
            phase: "idle".into(),
            permissions: "ask".into(),
            ..State::default()
        };
        let profile = super::flobot_profile()?;
        if let Ok(path) = safe(
            root,
            &format!(".a2swe/desktop/native-session-{profile}.json"),
            true,
        ) {
            if let Ok(v) = read(&path) {
                s.saved = v["sessionId"].as_str().map(str::to_owned);
                s.project = v["activeProjectId"].as_str().map(str::to_owned);
                s.sessions =
                    serde_json::from_value(v["projectSessions"].clone()).unwrap_or_default();
                s.transcript = v["transcript"].as_array().cloned().unwrap_or_default();
                s.generations =
                    serde_json::from_value(v["generations"].clone()).unwrap_or_default();
            }
        }
        Ok(())
    }
    fn persist(root: &Path, s: &State) -> Result<(), String> {
        let dir = safe(root, ".a2swe/desktop", false)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        atomic(
            &dir.join(format!("native-session-{}.json", super::flobot_profile()?)),
            &json!({"sessionId":s.session.as_ref().or(s.saved.as_ref()),"activeProjectId":s.project,"projectSessions":s.sessions,"transcript":s.transcript,"generations":s.generations,"updatedAt":now()}),
        )
    }
    fn event(&self, name: &str, mut data: Value) {
        let s = self.state.lock().unwrap();
        if data.get("sessionId").is_none() {
            if let Some(id) = &s.session {
                data["sessionId"] = json!(id);
            }
        }
        if data.get("activeProjectId").is_none() {
            if let Some(id) = &s.project {
                data["activeProjectId"] = json!(id);
            }
        }
        drop(s);
        let _ = self
            .events
            .emit("a2swe-bridge-event", json!({"event":name,"data":data}));
    }
    async fn handle(&self, root: PathBuf, method: &str, p: Value) -> Result<Value, String> {
        if !p.is_object() {
            return Err("Expected native request object".into());
        }
        match method {
            "status" => {
                let s = self.state.lock().unwrap();
                let exe = executable();
                Ok(
                    json!({"connected":s.agent.is_some(),"authenticated":s.session.is_some(),"authenticationEvidence":if s.session.is_some(){"ACP session established; actual prompts validate model authentication"}else{"not checked"},"workspace":root,"runtime":"native-acp","nodeRequired":false,"nativeOnly":true,"copilotExecutable":exe,"copilotAvailable":exe.is_file(),"sessionId":s.session,"savedSessionId":s.saved,"activeProjectId":s.project,"capabilities":{"parallelJobs":true,"nativeProjectGeneration":true,"nativeFormats":["html","adaptiveDeck","pptx","docx","pdf","png","jpeg","mp4"],"uiMediaFormat":"remotion","narrativeVariants":false,"adversarialBakeoff":false,"azureSpeech":false,"libraryAttachments":false,"guidedGeneration":false,"quickRendering":false,"precisionOverrides":false,"distributionOverrides":false,"formatSelection":false,"timeoutChoices":["1h"]}}),
                )
            }
            "context" | "context.refresh" => {
                let projects =
                    native_workspace::dispatch(&root, "projects", &json!({})).unwrap()?;
                let s = self.state.lock().unwrap();
                Ok(
                    json!({"workspace":root,"projects":projects["projects"],"tools":super::native_catalog::catalog()["tools"],"library":{"agents":[],"skills":[],"profiles":[],"plugins":[]},"activeProjectId":s.project,"sessionState":{"currentSessionId":s.session,"savedSessionId":s.saved,"lastState":s.phase,"canResume":s.saved.is_some()},"refreshedAt":now()}),
                )
            }
            "agent.snapshot" => {
                let s = self.state.lock().unwrap();
                let limit = p["limit"].as_u64().unwrap_or(100).min(500) as usize;
                let rows: Vec<_> = s
                    .transcript
                    .iter()
                    .filter(|v| v["projectId"].as_str() == s.project.as_deref())
                    .rev()
                    .take(limit)
                    .cloned()
                    .collect();
                Ok(
                    json!({"sessionState":{"currentSessionId":s.session,"savedSessionId":s.saved,"activeProjectId":s.project,"lastState":s.phase},"transcript":{"events":rows.into_iter().rev().collect::<Vec<_>>()},"pendingPermissions":s.pending.iter().map(|(id,v)|json!({"requestId":id,"request":v["params"]})).collect::<Vec<_>>(),"pendingInputs":s.inputs.iter().map(|(id,v)|json!({"requestId":id,"question":v["params"]["question"],"choices":v["params"]["choices"]})).collect::<Vec<_>>()}),
                )
            }
            "agent.start" => self.start(&root, &p).await,
            "agent.send" => self.send(&root, &p).await,
            "agent.abort" => self.abort(&root, &p).await,
            "agent.permission" => self.permission(&p).await,
            "agent.input" => self.input(&p).await,
            "project.generate" => self.generate(&root, &p).await,
            "project.generation.status" => self.inspect_generation(&root, text(&p, "projectId")?),
            _ => unreachable!(),
        }
    }
    async fn ensure_agent(&self, root: &Path) -> Result<Arc<AgentProcess>, String> {
        if let Some(agent) = self.state.lock().unwrap().agent.clone() {
            return Ok(agent);
        }
        let log = Arc::new(EventLog::default());
        let agent = Arc::new(AgentProcess::launch(root, log.clone())?);
        let reply=rpc(&agent,"initialize",json!({"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"a2swe-native-ui","version":env!("CARGO_PKG_VERSION")}}),60).await?;
        if reply["protocolVersion"] != 1 {
            agent.shutdown().await;
            return Err("Native ACP protocolVersion1 required".into());
        }
        let epoch = {
            let mut s = self.state.lock().unwrap();
            s.epoch += 1;
            s.agent = Some(agent.clone());
            s.log = Some(log.clone());
            s.processed_cursor = 0;
            s.epoch
        };
        let this = self.clone();
        let root = root.to_path_buf();
        let process = agent.clone();
        tokio::spawn(async move {
            let mut cursor = 0;
            loop {
                if this.state.lock().unwrap().epoch != epoch {
                    break;
                }
                if let Some(rows) = log.after(cursor) {
                    for (id, raw) in rows {
                        cursor = id;
                        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                            this.incoming(&root, &process, epoch, v).await;
                        }
                        {
                            let mut s = this.state.lock().unwrap();
                            if s.epoch == epoch {
                                s.processed_cursor = id;
                            }
                        }
                    }
                } else {
                    this.event(
                        "agent.error",
                        json!({"message":"ACP event window expired; refresh transcript"}),
                    );
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        });
        Ok(agent)
    }
    async fn start(&self, root: &Path, p: &Value) -> Result<Value, String> {
        let _guard = self.lifecycle.lock().await;
        if self.state.lock().unwrap().busy {
            return Err("Native chat turn active; stop it before switching projects".into());
        }
        let project = p["projectId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let cwd = if let Some(id) = &project {
            project_root(root, id)?
        } else {
            root.to_path_buf()
        };
        let mode = p["permissions"].as_str().unwrap_or("ask");
        if !["ask", "auto", "deny"].contains(&mode) {
            return Err("Unknown native permission mode".into());
        }
        let agent = self.ensure_agent(root).await?;
        let requested = p["sessionId"].as_str().map(str::to_owned);
        let saved = {
            let s = self.state.lock().unwrap();
            if let Some(id) = &project {
                s.sessions.get(id).cloned()
            } else {
                s.saved.clone()
            }
        };
        if let (Some(explicit), Some(id)) = (&requested, &project) {
            if self.state.lock().unwrap().sessions.get(id) != Some(explicit) {
                return Err("Native session is not bound to selected project".into());
            }
        }
        let resume = if p["new"] == true {
            None
        } else {
            requested.clone().or(saved)
        };
        let mcp = super::protocol::local_mcp_config(root)
            .into_iter()
            .collect::<Vec<_>>();
        let mut resumed = false;
        let reply = if let Some(id) = resume {
            match rpc(
                &agent,
                "session/load",
                json!({"sessionId":id,"cwd":cwd,"mcpServers":mcp}),
                60,
            )
            .await
            {
                Ok(v) => {
                    resumed = true;
                    if v["sessionId"].is_string() {
                        v
                    } else {
                        json!({"sessionId":id})
                    }
                }
                Err(e) if requested.is_some() => return Err(e),
                Err(_) => {
                    rpc(
                        &agent,
                        "session/new",
                        json!({"cwd":cwd,"mcpServers":mcp}),
                        60,
                    )
                    .await?
                }
            }
        } else {
            rpc(
                &agent,
                "session/new",
                json!({"cwd":cwd,"mcpServers":mcp}),
                60,
            )
            .await?
        };
        let id = text(&reply, "sessionId")?.to_owned();
        if let Some(model) = p["model"].as_str() {
            rpc(
                &agent,
                "session/set_model",
                json!({"sessionId":id,"modelId":model}),
                30,
            )
            .await?;
        }
        {
            let mut s = self.state.lock().unwrap();
            s.session = Some(id.clone());
            s.saved = Some(id.clone());
            s.project = project.clone();
            s.permissions = mode.into();
            s.phase = "ready".into();
            s.pending.clear();
            s.inputs.clear();
            s.assistant.clear();
            if let Some(project) = &project {
                s.sessions.insert(project.clone(), id.clone());
            }
            Self::persist(root, &s)?;
        }
        self.event("agent.status", json!({"state":"ready"}));
        Ok(json!({"sessionId":id,"resumed":resumed,"saved":true,"runtime":"native-acp"}))
    }
    async fn send(&self, root: &Path, p: &Value) -> Result<Value, String> {
        let prompt = text(p, "prompt")?.to_owned();
        let role = super::flobot_profile()?;
        let context = [
            "agent/account-context.md".to_owned(),
            format!("agent/profiles/{role}.md"),
            "agent/workflows/claims.md".to_owned(),
            "library/skills/copilot-studio-harness-picker/references/current-platform-context.md"
                .to_owned(),
        ]
        .iter()
        .map(|file| std::fs::read_to_string(root.join(file)).map_err(|error| error.to_string()))
        .collect::<Result<Vec<_>, _>>()?
        .join("\n\n");
        let account_prompt =
            format!("Selected Flobot profile: {role}\n\n{context}\n\nOperator request:\n{prompt}");
        if prompt.len() > 128 * 1024 {
            return Err("Native prompt exceeds128KiB".into());
        }
        if self.state.lock().unwrap().session.is_none() {
            let project = self.state.lock().unwrap().project.clone();
            self.start(root, &json!({"projectId":project,"resume":true}))
                .await?;
        }
        let (agent, session, epoch) = {
            let mut s = self.state.lock().unwrap();
            if s.busy {
                return Err("Native chat busy".into());
            }
            s.busy = true;
            s.phase = "running".into();
            s.assistant.clear();
            let project = s.project.clone();
            let session = s.session.clone().ok_or("Native ACP session absent")?;
            s.transcript.push(json!({"id":uuid::Uuid::new_v4().to_string(),"type":"user.message","content":prompt,"sessionId":session,"projectId":project}));
            trim(&mut s.transcript);
            Self::persist(root, &s)?;
            (
                s.agent.clone().ok_or("Native ACP unavailable")?,
                session,
                s.epoch,
            )
        };
        self.event("agent.user", json!({"text":prompt}));
        self.event("agent.status", json!({"state":"running"}));
        let this = self.clone();
        let root = root.to_path_buf();
        let message_id = uuid::Uuid::new_v4().to_string();
        tokio::spawn(async move {
            let result = rpc(
                &agent,
                "session/prompt",
                json!({"sessionId":session,"prompt":[{"type":"text","text":account_prompt}]}),
                3600,
            )
            .await;
            // stdout publishes notifications before the correlated prompt result. Drain
            // that real queue before emitting the terminal status, preserving final text.
            let drained = std::time::Instant::now();
            loop {
                let empty = {
                    let s = this.state.lock().unwrap();
                    s.epoch != epoch
                        || s.log
                            .as_ref()
                            .and_then(|log| log.after(s.processed_cursor))
                            .is_none_or(|rows| rows.is_empty())
                };
                if empty || drained.elapsed() > Duration::from_secs(5) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            if result.is_err() {
                let _=agent.send(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":session}})).await;
            }
            {
                let mut s = this.state.lock().unwrap();
                if s.epoch != epoch
                    || s.session.as_deref() != Some(&session)
                    || s.phase == "aborted"
                {
                    return;
                }
                s.busy = false;
                s.phase = if result.is_ok() { "idle" } else { "failed" }.into();
                let _ = Self::persist(&root, &s);
            }
            if let Err(e) = result {
                this.scoped_event("agent.error", &session, epoch, json!({"message":e}));
            }
            let phase = this.state.lock().unwrap().phase.clone();
            this.scoped_event("agent.status", &session, epoch, json!({"state":phase}));
        });
        Ok(json!({"messageId":message_id,"accepted":true}))
    }
    async fn incoming(&self, root: &Path, agent: &Arc<AgentProcess>, epoch: u64, v: Value) {
        if self.state.lock().unwrap().epoch != epoch {
            return;
        }
        let method = v["method"].as_str().unwrap_or("");
        if method == "_a2swe/agentExited" {
            {
                let mut s = self.state.lock().unwrap();
                s.agent = None;
                s.busy = false;
                s.phase = "failed".into();
                s.pending.clear();
                s.inputs.clear();
                let _ = Self::persist(root, &s);
            }
            self.event(
                "agent.error",
                json!({"message":"Native Copilot ACP exited"}),
            );
            self.event("agent.status", json!({"state":"failed"}));
            return;
        }
        if method == "session/update" {
            let update = &v["params"]["update"];
            if v["params"]["sessionId"].as_str() != self.state.lock().unwrap().session.as_deref() {
                return;
            }
            match update["sessionUpdate"].as_str().unwrap_or("") {
                "agent_message_chunk" => {
                    if let Some(text) = update["content"]["text"].as_str() {
                        {
                            let mut s = self.state.lock().unwrap();
                            s.assistant.push_str(text);
                            let full = s.assistant.clone();
                            let project = s.project.clone();
                            let sid = s.session.clone();
                            if let Some(last) = s.transcript.last_mut().filter(|last| {
                                last["type"] == "assistant.message"
                                    && last["sessionId"] == json!(sid)
                            }) {
                                last["content"] = json!(full);
                            } else {
                                s.transcript.push(json!({"id":uuid::Uuid::new_v4().to_string(),"type":"assistant.message","content":full,"projectId":project,"sessionId":sid}));
                            }
                            trim(&mut s.transcript);
                            let _ = Self::persist(root, &s);
                        }
                        if let Some(session) = v["params"]["sessionId"].as_str() {
                            self.scoped_event(
                                "agent.message.delta",
                                session,
                                epoch,
                                json!({"text":text}),
                            );
                        }
                    }
                }
                "tool_call" | "tool_call_update" => self.event(
                    "agent.tool",
                    json!({"name":update["title"],"status":update["status"],"details":update}),
                ),
                _ => {}
            }
            return;
        }
        if v.get("id").is_some() {
            let id = v["id"].to_string();
            if method == "session/request_permission" {
                let mode = self.state.lock().unwrap().permissions.clone();
                if mode == "auto" || mode == "deny" {
                    let result = permission_result(&v, mode == "auto");
                    let _ = agent
                        .send(json!({"jsonrpc":"2.0","id":v["id"],"result":result}))
                        .await;
                } else {
                    self.state
                        .lock()
                        .unwrap()
                        .pending
                        .insert(id.clone(), v.clone());
                    self.event(
                        "agent.permission",
                        json!({"requestId":id,"request":v["params"]}),
                    );
                }
            } else if method == "session/request_user_input" {
                self.state
                    .lock()
                    .unwrap()
                    .inputs
                    .insert(id.clone(), v.clone());
                self.event("agent.input",json!({"requestId":id,"question":v["params"]["question"],"choices":v["params"]["choices"]}));
            } else {
                let _=agent.send(json!({"jsonrpc":"2.0","id":v["id"],"error":{"code":-32601,"message":"Native UI client does not implement this ACP request"}})).await;
            }
        }
    }
    async fn permission(&self, p: &Value) -> Result<Value, String> {
        let id = text(p, "requestId")?;
        let approve = p["approved"]
            .as_bool()
            .ok_or("Expected permission boolean")?;
        let (request, agent) = {
            let mut s = self.state.lock().unwrap();
            (
                s.pending.remove(id).ok_or("Permission no longer pending")?,
                s.agent.clone().ok_or("ACP disconnected")?,
            )
        };
        agent.send(json!({"jsonrpc":"2.0","id":request["id"],"result":permission_result(&request,approve)})).await?;
        self.event("agent.permission.resolved", json!({"requestId":id}));
        Ok(json!({"resolved":true}))
    }
    async fn input(&self, p: &Value) -> Result<Value, String> {
        let id = text(p, "requestId")?;
        let answer = text(p, "answer")?;
        let (request, agent) = {
            let mut s = self.state.lock().unwrap();
            (
                s.inputs.remove(id).ok_or("Input no longer pending")?,
                s.agent.clone().ok_or("ACP disconnected")?,
            )
        };
        agent
            .send(json!({"jsonrpc":"2.0","id":request["id"],"result":{"answer":answer}}))
            .await?;
        self.event("agent.input.resolved", json!({"requestId":id}));
        Ok(json!({"resolved":true}))
    }
}
