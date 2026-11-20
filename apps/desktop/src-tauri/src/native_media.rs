//! Exact, receipt-bound native production inventory and opaque localhost media grants.
//! Compatibility inventory remains owned by the TypeScript bridge when it is available.
use axum::{
    body::Body,
    extract::{Path as RoutePath, State},
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, RwLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::io::AsyncReadExt;
use uuid::Uuid;

const PRIMARY: [&str; 8] = [
    "presentation.pptx",
    "document.docx",
    "document.pdf",
    "index.html",
    "deck.json",
    "poster.png",
    "poster.jpg",
    "movie.mp4",
];
const RECEIPTS: [&str; 6] = [
    "captions.vtt",
    "caption-cues.json",
    "video-acceptance.json",
    "scene-notes.json",
    "audio/raw.wav.json",
    "audio/normalization-receipt.json",
];
const METHODS: [&str; 16] = [
    "library",
    "library.project",
    "library.open",
    "review.list",
    "review.open",
    "review.state",
    "review.seek",
    "review.play",
    "review.pause",
    "review.ack",
    "review.update",
    "review.subtitles",
    "review.studio",
    "review.frame",
    "review.spectrogram",
    "review.close",
];

#[derive(Clone)]
struct Artifact {
    relative: String,
    path: PathBuf,
    sha256: String,
    bytes: u64,
}
struct Run {
    id: String,
    prefix: String,
    title: String,
    current: bool,
    files: Vec<Artifact>,
    pages: Vec<Artifact>,
    assets: Vec<Artifact>,
    slides: Value,
}
#[derive(Clone)]
struct Grant {
    generation: u64,
    issued: Instant,
    project: String,
    file: Artifact,
    mime: String,
    links: Vec<(String, String)>,
}
pub struct NativeMedia {
    root: RwLock<PathBuf>,
    generation: AtomicU64,
    base: String,
    authority: String,
    read_grant: String,
    grants: Mutex<HashMap<String, Grant>>,
    reviews: Mutex<BTreeMap<String, Value>>,
    events: Mutex<Vec<Value>>,
}
impl std::fmt::Debug for NativeMedia {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("NativeMedia")
            .field("base", &self.base)
            .finish_non_exhaustive()
    }
}

impl NativeMedia {
    pub fn new(root: PathBuf, base_url: String) -> Self {
        let base = base_url.trim_end_matches('/').to_owned();
        Self {
            root: RwLock::new(root.canonicalize().unwrap_or(root)),
            generation: AtomicU64::new(0),
            authority: base.strip_prefix("http://").unwrap_or("").to_owned(),
            base,
            read_grant: Uuid::new_v4().simple().to_string(),
            grants: Mutex::new(HashMap::new()),
            reviews: Mutex::new(BTreeMap::new()),
            events: Mutex::new(Vec::new()),
        }
    }
    pub fn drain_events(&self) -> Vec<Value> {
        std::mem::take(&mut *self.events.lock().unwrap())
    }
    pub fn relocate(&self, root: PathBuf) -> Result<(), String> {
        let root = root.canonicalize().map_err(err)?;
        if !root.is_dir() {
            return Err("native_media_workspace_not_directory".into());
        }
        let mut current = self.root.write().map_err(err)?;
        if *current != root {
            self.generation.fetch_add(1, Ordering::SeqCst);
            *current = root;
            self.grants.lock().unwrap().clear();
            self.reviews.lock().unwrap().clear();
            self.events.lock().unwrap().clear();
        }
        Ok(())
    }
    fn root(&self) -> PathBuf {
        self.root.read().unwrap().clone()
    }
    fn emit(&self, event: &str, data: Value) {
        let mut rows = self.events.lock().unwrap();
        if rows.len() >= 128 {
            rows.remove(0);
        }
        rows.push(json!({"event":event,"data":data}));
    }
    pub fn dispatch(&self, method: &str, params: &Value) -> Option<Result<Value, String>> {
        if !METHODS.contains(&method) {
            return None;
        }
        let generation = self.generation.load(Ordering::SeqCst);
        let result = (|| {
            if !params.is_object() {
                return Err("native_media_params_must_be_object".into());
            }
            match method {
                "library" => self.framework_library(),
                "library.project" => self.library(string(params, "projectId")?),
                "library.open" => {
                    self.open_original(string(params, "projectId")?, string(params, "path")?)
                }
                "review.list" => self.media_list(params.get("projectId").and_then(Value::as_str)),
                "review.open" => self.open_review(params),
                "review.state" => {
                    let reviews = self.reviews.lock().unwrap();
                    let review = if let Some(id) = params.get("reviewId").and_then(Value::as_str) {
                        reviews.get(id)
                    } else {
                        reviews.values().next_back()
                    };
                    Ok(json!({"state":review}))
                }
                "review.studio" => Ok(
                    json!({"available":false,"reason":"Native canonical films are available in the project video selector. This engine does not execute an editable Remotion Studio bundle."}),
                ),
                "review.seek" | "review.play" | "review.pause" => {
                    self.control(params, method.strip_prefix("review.").unwrap())
                }
                "review.update" | "review.ack" => self.update(params, method == "review.ack"),
                "review.subtitles" => {
                    let id = string(params, "reviewId")?;
                    let reviews = self.reviews.lock().unwrap();
                    let review = reviews.get(id).ok_or("native_review_not_found")?;
                    let cues = review["tracks"]["subtitleCues"].clone();
                    Ok(json!({"reviewId":id,"cues":cues,"vtt":cues_vtt(&cues)}))
                }
                "review.close" => {
                    let id = string(params, "reviewId")?;
                    let closed = self.reviews.lock().unwrap().remove(id).is_some();
                    self.events.lock().unwrap().retain(|event| {
                        event["data"]["reviewId"] != id && event["data"]["state"]["reviewId"] != id
                    });
                    Ok(json!({"reviewId":id,"closed":closed}))
                }
                "review.frame" | "review.spectrogram" => {
                    self.extract(params, method == "review.frame")
                }
                _ => unreachable!(),
            }
        })();
        Some(if generation != self.generation.load(Ordering::SeqCst) {
            Err("native_media_workspace_changed".into())
        } else {
            result
        })
    }
    fn project(&self, id: &str) -> Result<PathBuf, String> {
        if !safe_relative(id) {
            return Err("native_media_invalid_project".into());
        }
        let workspace = self.root();
        let requested = workspace.join("projects").join(id);
        let actual = requested.canonicalize().map_err(err)?;
        if requested != actual || !actual.starts_with(workspace.join("projects")) {
            return Err("native_media_project_alias".into());
        }
        if ![
            "canonical/domain-pack.json",
            "agent/runbook.json",
            "release/parity-manifest.json",
        ]
        .iter()
        .any(|p| actual.join(p).is_file())
        {
            return Err("native_media_project_not_found".into());
        }
        Ok(actual)
    }
    fn runs(&self, id: &str) -> Result<Vec<Run>, String> {
        let project = self.project(id)?;
        let directory = project.join("qc/native-production");
        let mut runs = Vec::new();
        if !directory.exists() {
            return Ok(runs);
        }
        if directory.canonicalize().map_err(err)? != directory {
            return Err("native_media_output_alias".into());
        }
        let current = read_json(&project, "canonical/content-ir.json")
            .ok()
            .map(|v| canonical_digest(&v));
        let mut count = 0;
        for entry in fs::read_dir(&directory).map_err(err)? {
            let entry = entry.map_err(err)?;
            let name = entry.file_name().to_string_lossy().to_string();
            if !hex(&name, 20) || !entry.file_type().map_err(err)?.is_dir() {
                continue;
            }
            count += 1;
            if count > 500 {
                break;
            }
            if let Ok(run) = self.run(id, &project, &name, current.as_deref()) {
                runs.push(run);
            }
        }
        runs.sort_by(|a, b| b.current.cmp(&a.current).then_with(|| b.id.cmp(&a.id)));
        Ok(runs)
    }
    fn run(
        &self,
        id: &str,
        project: &Path,
        name: &str,
        current: Option<&str>,
    ) -> Result<Run, String> {
        let prefix = format!("qc/native-production/{name}/");
        let manifest = read_json(project, &format!("{prefix}manifest.json"))?;
        let run_id = string(&manifest, "runId")?.to_owned();
        if manifest["schemaVersion"] != "1.0.0"
            || manifest["engine"] != "a2swe-native-windows-1"
            || manifest["projectId"] != id
            || !hex(&run_id, 64)
            || !run_id.starts_with(name)
            || manifest["certifiedRelease"] != false
            || manifest["promoted"] != false
        {
            return Err("native_media_manifest_binding".into());
        }
        let rows = manifest["files"]
            .as_array()
            .ok_or("native_media_file_receipts_missing")?;
        if rows.len() > 10000 {
            return Err("native_media_receipt_bound".into());
        }
        let mut records = BTreeMap::new();
        for row in rows {
            let relative = string(row, "path")?;
            if !safe_relative(relative)
                || !hex(string(row, "sha256")?, 64)
                || row["bytes"].as_u64().unwrap_or(0) == 0
                || records.insert(relative.to_owned(), row.clone()).is_some()
            {
                return Err("native_media_bad_file_receipt".into());
            }
        }
        let verify = |relative: &str| -> Result<Artifact, String> {
            let record = records
                .get(relative)
                .ok_or("native_media_required_output_missing")?;
            let logical = format!("{prefix}{relative}");
            let path = exact_file(project, &logical)?;
            let bytes = path.metadata().map_err(err)?.len();
            let sha256 = string(record, "sha256")?.to_owned();
            if Some(bytes) != record["bytes"].as_u64() || file_hash(&path)? != sha256 {
                return Err("native_media_output_digest_mismatch".into());
            }
            Ok(Artifact {
                relative: logical,
                path,
                sha256,
                bytes,
            })
        };
        verify("source/content-ir.json")?;
        verify("source/domain-pack.json")?;
        let content = read_json(project, &format!("{prefix}source/content-ir.json"))?;
        let domain = read_json(project, &format!("{prefix}source/domain-pack.json"))?;
        if canonical_digest(&content) != string(&manifest, "contentDigest")?
            || canonical_digest(&domain) != string(&manifest, "domainDigest")?
            || content["domainDigest"] != manifest["domainDigest"]
        {
            return Err("native_media_source_binding".into());
        }
        let mut files = Vec::new();
        for name in PRIMARY {
            files.push(verify(name)?);
        }
        for required in [
            "captions.vtt",
            "video-acceptance.json",
            "audio/raw.wav.json",
        ] {
            if !records.contains_key(required) {
                return Err("native_media_required_receipt_missing".into());
            }
        }
        for name in RECEIPTS {
            if records.contains_key(name) {
                files.push(verify(name)?);
            }
        }
        let acceptance = read_json(project, &format!("{prefix}video-acceptance.json"))?;
        if acceptance["passed"] != true
            || acceptance["fullDecode"] != true
            || acceptance["cueCount"].as_u64().unwrap_or(0) == 0
        {
            return Err("native_media_acceptance_missing".into());
        }
        let captions = fs::read_to_string(exact_file(project, &format!("{prefix}captions.vtt"))?)
            .map_err(err)?;
        if captions.len() > 2 * 1024 * 1024
            || !captions.starts_with("WEBVTT")
            || !captions.contains("-->")
        {
            return Err("native_media_captions_invalid".into());
        }
        let deck = read_json(project, &format!("{prefix}deck.json"))?;
        let page_names: Vec<_> = records
            .keys()
            .filter(|p| {
                p.starts_with("pages/")
                    && p.ends_with(".png")
                    && p[6..p.len() - 4].chars().all(|c| c.is_ascii_digit())
            })
            .cloned()
            .collect();
        let mut pages = Vec::new();
        if page_names.len() <= 250
            && deck["slides"]
                .as_array()
                .is_some_and(|s| s.len() == page_names.len())
            && page_names
                .iter()
                .enumerate()
                .all(|(i, p)| p[6..p.len() - 4].parse::<usize>().ok() == Some(i + 1))
        {
            for name in page_names {
                pages.push(verify(&name)?);
            }
        }
        let mut assets = Vec::new();
        for name in records.keys().filter(|p| {
            p.starts_with("source/assets/")
                && matches!(
                    Path::new(p).extension().and_then(|s| s.to_str()),
                    Some("png" | "jpg" | "jpeg")
                )
        }) {
            assets.push(verify(name)?);
        }
        let manifest_path = exact_file(project, &format!("{prefix}manifest.json"))?;
        files.push(Artifact {
            relative: format!("{prefix}manifest.json"),
            bytes: manifest_path.metadata().map_err(err)?.len(),
            sha256: file_hash(&manifest_path)?,
            path: manifest_path,
        });
        Ok(Run {
            id: run_id,
            prefix,
            title: content["title"]
                .as_str()
                .unwrap_or("Native canonical production")
                .to_owned(),
            current: current == manifest["contentDigest"].as_str()
                && read_json(project, "canonical/domain-pack.json")
                    .ok()
                    .is_some_and(|domain| {
                        canonical_digest(&domain) == manifest["domainDigest"].as_str().unwrap_or("")
                    }),
            files,
            pages,
            assets,
            slides: deck["slides"].clone(),
        })
    }
    fn grant(&self, id: &str, file: &Artifact) -> String {
        let key = hash(format!("{id}\0{}\0{}", file.relative, file.sha256).as_bytes());
        let mut grants = self.grants.lock().unwrap();
        grants.retain(|_, grant| {
            grant.issued.elapsed() < Duration::from_secs(3600)
                && grant.generation == self.generation.load(Ordering::SeqCst)
        });
        if grants.len() >= 8192 && !grants.contains_key(&key) {
            if let Some(oldest) = grants
                .iter()
                .min_by_key(|(_, g)| g.issued)
                .map(|(key, _)| key.clone())
            {
                grants.remove(&oldest);
            }
        }
        grants.insert(
            key.clone(),
            Grant {
                generation: self.generation.load(Ordering::SeqCst),
                issued: Instant::now(),
                project: id.to_owned(),
                file: file.clone(),
                mime: mime(&file.relative).to_owned(),
                links: Vec::new(),
            },
        );
        format!(
            "{}/view/{}/library/{}/{}",
            self.base,
            self.read_grant,
            key,
            Path::new(&file.relative)
                .file_name()
                .unwrap()
                .to_string_lossy()
        )
    }
    fn library(&self, id: &str) -> Result<Value, String> {
        let mut items = Vec::new();
        for run in self.runs(id)? {
            let pages: Vec<_> = run.pages.iter().map(|p| self.grant(id, p)).collect();
            let mut links = Vec::new();
            for file in run.files.iter().chain(run.assets.iter()) {
                links.push((
                    file.relative[run.prefix.len()..].to_owned(),
                    self.grant(id, file),
                ));
            }
            for file in &run.files {
                let url = self.grant(id, file);
                let name = Path::new(&file.relative)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .to_string();
                let format = format_of(&name);
                let mut item = json!({"path":format!("projects/{id}/{}",file.relative),"title":format!("{} · Native · {}",run.title,if name=="movie.mp4"{"Movie"}else{&name}),"format":format,"mediaType":mime(&name),"byteSize":file.bytes,"modifiedAt":timestamp(file.path.metadata().map_err(err)?.modified().unwrap_or(UNIX_EPOCH)),"url":format!("{url}?download=1"),"tags":["Native production","Review",if run.current{"Current canonical"}else{"Archived canonical"}],"detail":"Native Windows canonical engine · separate editorial review required"});
                if matches!(
                    format,
                    "image" | "png" | "jpeg" | "html" | "video" | "audio"
                ) {
                    item["previewType"] = json!(if matches!(format, "png" | "jpeg") {
                        "image"
                    } else {
                        format
                    });
                    item["previewUrl"] = json!(url);
                }
                if matches!(format, "pptx" | "docx" | "pdf") && !pages.is_empty() {
                    item["previewType"] = json!("image");
                    item["previewUrl"] = json!(pages[0]);
                    item["previewPages"] = json!(pages);
                    item["detail"] =
                        json!(format!("{} native pages · review required", pages.len()));
                }
                if format == "adaptiveDeck" {
                    item["slides"]=json!(run.slides.as_array().unwrap_or(&Vec::new()).iter().map(|slide|json!({"title":slide["title"].as_str().unwrap_or(""),"text":tile_text(&slide["body"])})).collect::<Vec<_>>());
                }
                if name == "index.html" {
                    let key = url.split('/').rev().nth(1).unwrap_or("");
                    if let Some(grant) = self.grants.lock().unwrap().get_mut(key) {
                        grant.links = links.clone();
                    }
                }
                items.push(item);
            }
        }
        Ok(json!({"projectId":id,"items":items}))
    }
    fn media_list(&self, id: Option<&str>) -> Result<Value, String> {
        let Some(id) = id else {
            return Ok(json!({"items":[],"scope":"Choose a project to review its native output."}));
        };
        let library = self.library(id)?;
        let items=library["items"].as_array().unwrap().iter().filter_map(|item|{
            let kind=match item["format"].as_str()?{"video"=>"video","png"|"jpeg"=>"image",_=>return None};
            Some(json!({"id":item["path"],"path":item["path"],"title":item["title"],"tags":item["tags"],"kind":kind,"mediaType":item["mediaType"],"byteSize":item["byteSize"],"hasSubtitles":kind=="video","hasSpectrogram":false,"hasQc":true}))
        }).collect::<Vec<_>>();
        Ok(json!({"projectId":id,"items":items}))
    }
    fn open_review(&self, params: &Value) -> Result<Value, String> {
        let id = string(params, "projectId")?;
        let library = self.library(id)?;
        let requested = params.get("path").and_then(Value::as_str);
        let item = library["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| {
                requested
                    .map(|p| item["path"] == p)
                    .unwrap_or(item["format"] == "video")
            })
            .ok_or("native_review_file_not_in_inventory")?;
        let path = string(item, "path")?;
        let relative = path
            .strip_prefix(&format!("projects/{id}/"))
            .ok_or("native_review_project_mismatch")?;
        let runs = self.runs(id)?;
        let run = runs
            .iter()
            .find(|run| run.files.iter().any(|f| f.relative == relative))
            .ok_or("native_review_receipt_missing")?;
        let artifact = run.files.iter().find(|f| f.relative == relative).unwrap();
        let kind = match item["format"].as_str() {
            Some("video") => "video",
            Some("png" | "jpeg") => "image",
            _ => return Err("native_review_unsupported_media_kind".into()),
        };
        let track = run
            .files
            .iter()
            .find(|f| f.relative.ends_with("/captions.vtt"));
        let text = track
            .map(|f| fs::read_to_string(&f.path))
            .transpose()
            .map_err(err)?
            .unwrap_or_default();
        let cues = parse_vtt(
            &text,
            track
                .map(|f| format!("projects/{id}/{}", f.relative))
                .as_deref()
                .unwrap_or(""),
        );
        let review_id = Uuid::new_v4().to_string();
        let media_url = self.grant(id, artifact);
        let state = json!({"reviewId":review_id,"projectId":id,"media":{"kind":kind,"path":path,"mediaType":mime(relative),"byteSize":artifact.bytes,"digest":artifact.sha256,"url":media_url},"playback":{"timeSeconds":0,"playing":false,"rate":1,"updatedAt":timestamp(SystemTime::now())},"tracks":{"subtitles":if cues.as_array().unwrap().is_empty(){json!([])}else{json!([{"id":"native-measured-captions","path":format!("projects/{id}/{}captions.vtt",run.prefix),"url":format!("{}/view/{}/subtitles/{}.vtt",self.base,self.read_grant,review_id),"cueCount":cues.as_array().unwrap().len(),"cues":cues}])},"subtitleCues":cues,"spectrogram":{"available":false}},"qc":{"receipts":run.files.iter().filter(|f|f.relative.ends_with(".json")).map(|f|json!({"kind":Path::new(&f.relative).file_stem().unwrap().to_string_lossy(),"path":format!("projects/{id}/{}",f.relative),"summary":"Native receipt · editorial review required"})).collect::<Vec<_>>()},"pendingControls":[]});
        let mut reviews = self.reviews.lock().unwrap();
        if reviews.len() >= 128 {
            if let Some(old) = reviews.keys().next().cloned() {
                reviews.remove(&old);
            }
        }
        reviews.insert(review_id.clone(), state.clone());
        drop(reviews);
        if params["announce"] != false {
            self.emit("review.opened", json!({"state":state}));
        }
        Ok(json!({"reviewId":review_id,"state":state,"mediaUrl":media_url}))
    }
    fn control(&self, params: &Value, action: &str) -> Result<Value, String> {
        let id = string(params, "reviewId")?;
        let request_id = Uuid::new_v4().to_string();
        let mut reviews = self.reviews.lock().unwrap();
        let state = reviews.get_mut(id).ok_or("native_review_not_found")?;
        let mut control = json!({"requestId":request_id,"reviewId":id,"action":action,"requestedAt":timestamp(SystemTime::now()),"status":"pending"});
        if action == "seek" {
            control["timeSeconds"] = json!(bounded_number(params, "timeSeconds", 0.0, 86400.0)?);
        }
        let pending = state["pendingControls"].as_array_mut().unwrap();
        if pending.len() >= 64 {
            pending.remove(0);
        }
        pending.push(control.clone());
        drop(reviews);
        self.emit("review.control.requested", control.clone());
        control["status"] = json!("requested");
        Ok(control)
    }
    fn update(&self, params: &Value, ack: bool) -> Result<Value, String> {
        let id = string(params, "reviewId")?;
        let time = params
            .get("timeSeconds")
            .map(|_| bounded_number(params, "timeSeconds", 0.0, 86400.0))
            .transpose()?;
        let rate = params
            .get("rate")
            .map(|_| bounded_number(params, "rate", 0.25, 4.0))
            .transpose()?;
        let playing = params
            .get("playing")
            .map(|value| {
                value
                    .as_bool()
                    .ok_or("native_review_playing_must_be_boolean")
            })
            .transpose()?;
        let error = params
            .get("error")
            .map(|value| value.as_str().ok_or("native_review_error_must_be_string"))
            .transpose()?;
        let mut reviews = self.reviews.lock().unwrap();
        let state = reviews.get_mut(id).ok_or("native_review_not_found")?;
        if ack {
            let request = string(params, "requestId")?;
            let control = state["pendingControls"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|c| c["requestId"] == request)
                .ok_or("native_review_control_not_found")?;
            if control["status"] != "pending" {
                return Err("native_review_control_already_terminal".into());
            }
            control["status"] = json!(if error.is_some() { "failed" } else { "applied" });
            if let Some(error) = error {
                control["error"] = json!(error.chars().take(1000).collect::<String>());
            }
        }
        if let Some(time) = time.filter(|_| error.is_none()) {
            state["playback"]["timeSeconds"] = json!(time);
        }
        if let Some(playing) = playing.filter(|_| error.is_none()) {
            state["playback"]["playing"] = json!(playing);
        }
        if let Some(rate) = rate.filter(|_| error.is_none()) {
            state["playback"]["rate"] = json!(rate);
        }
        state["playback"]["updatedAt"] = json!(timestamp(SystemTime::now()));
        let result = state.clone();
        drop(reviews);
        self.emit("review.state", json!({"state":result}));
        Ok(result)
    }
    fn open_original(&self, id: &str, requested: &str) -> Result<Value, String> {
        let library = self.library(id)?;
        let item = library["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["path"] == requested)
            .ok_or("native_library_file_not_in_inventory")?;
        let root = self.project(id)?;
        let relative = requested
            .strip_prefix(&format!("projects/{id}/"))
            .ok_or("native_library_wrong_project")?;
        let file = exact_file(&root, relative)?;
        open_file(&file)?;
        Ok(json!({"opened":true,"path":requested,"url":item["url"]}))
    }
    fn extract(&self, params: &Value, frame: bool) -> Result<Value, String> {
        let generation = self.generation.load(Ordering::SeqCst);
        let review_id = string(params, "reviewId")?;
        let state = self
            .reviews
            .lock()
            .unwrap()
            .get(review_id)
            .cloned()
            .ok_or("native_review_not_found")?;
        let id = string(&state, "projectId")?;
        let project = self.project(id)?;
        let repo_path = string(&state["media"], "path")?;
        let relative = repo_path
            .strip_prefix(&format!("projects/{id}/"))
            .ok_or("native_review_project_mismatch")?;
        let runs = self.runs(id)?;
        let file = runs
            .iter()
            .flat_map(|r| r.files.iter())
            .find(|file| file.relative == relative)
            .ok_or("native_review_source_receipt_missing")?;
        if frame && state["media"]["kind"] != "video" {
            return Err("native_review_frame_requires_video".into());
        }
        let executable = ffmpeg_path()?;
        let mut args = vec!["-v".to_owned(), "error".into(), "-nostdin".into()];
        let start = if frame {
            bounded_number(params, "timeSeconds", 0.0, 86400.0)?
        } else {
            params
                .get("startSeconds")
                .map(|_| bounded_number(params, "startSeconds", 0.0, 86400.0))
                .transpose()?
                .unwrap_or(0.0)
        };
        if frame || start > 0.0 {
            args.extend(["-ss".into(), start.to_string()]);
        }
        args.extend(["-i".into(), file.path.to_string_lossy().to_string()]);
        let end = if frame {
            None
        } else {
            params
                .get("endSeconds")
                .map(|_| bounded_number(params, "endSeconds", start + 0.001, 86400.0))
                .transpose()?
        };
        if let Some(end) = end {
            args.extend(["-t".into(), (end - start).to_string()]);
        }
        if frame {
            args.extend([
                "-frames:v".into(),
                "1".into(),
                "-vf".into(),
                "scale=1280:-2".into(),
            ]);
        } else {
            args.extend([
                "-lavfi".into(),
                "showspectrumpic=s=1600x500:legend=1:scale=log:color=intensity".into(),
                "-frames:v".into(),
                "1".into(),
            ]);
        }
        args.extend([
            "-threads".into(),
            "2".into(),
            "-f".into(),
            "image2pipe".into(),
            "-vcodec".into(),
            "png".into(),
            "pipe:1".into(),
        ]);
        if generation != self.generation.load(Ordering::SeqCst) {
            return Err("native_media_workspace_changed".into());
        }
        let bytes = run_ffmpeg(&executable, &args)?;
        if generation != self.generation.load(Ordering::SeqCst) {
            return Err("native_media_workspace_changed".into());
        }
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("native_media_extraction_not_png".into());
        }
        let workspace_guard = self.root.read().map_err(err)?;
        if generation != self.generation.load(Ordering::SeqCst)
            || workspace_guard.join("projects").join(id) != project
        {
            return Err("native_media_workspace_changed".into());
        }
        let folder = format!("qc/native-media/{}", &file.sha256[..20]);
        let directory = exact_directory_for_write(&project, &folder)?;
        let name = format!(
            "{}-{}.png",
            if frame { "frame" } else { "spectrogram" },
            Uuid::new_v4().simple()
        );
        let target = directory.join(&name);
        fs::write(&target, &bytes).map_err(err)?;
        let relative_output = format!("{folder}/{name}");
        let receipt = json!({"schemaVersion":"1.0.0","engine":"FFmpeg","kind":if frame{"frame"}else{"spectrogram"},"sourcePath":relative,"sourceSha256":file.sha256,"sha256":hash(&bytes),"bytes":bytes.len(),"requestedStartSeconds":start,"requestedEndSeconds":end,"engineSha256":file_hash(&executable)?,"createdAt":timestamp(SystemTime::now()),"timingDisclosure":if frame{"Decoded frame at requested seek; not an independently certified exact media PTS."}else{"Frequency/time visualization of the selected audio interval; no speech transcription or editorial quality judgment."}});
        fs::write(
            directory.join(format!("{name}.json")),
            serde_json::to_vec_pretty(&receipt).map_err(err)?,
        )
        .map_err(err)?;
        Ok(
            json!({"mimeType":"image/png","data":STANDARD.encode(bytes),"path":format!("projects/{id}/{relative_output}"),"receipt":receipt}),
        )
    }
    fn framework_library(&self) -> Result<Value, String> {
        let mut result =
            json!({"agents":[],"skills":[],"plugins":[],"assets":[],"documents":[],"profiles":[]});
        for category in [
            "agents",
            "skills",
            "plugins",
            "assets",
            "documents",
            "profiles",
        ] {
            let directory = self.root().join("library").join(category);
            let mut rows = Vec::new();
            for entry in fs::read_dir(&directory)
                .into_iter()
                .flatten()
                .take(500)
                .flatten()
            {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || entry.file_type().map_err(err)?.is_symlink() {
                    continue;
                }
                let relative = format!("library/{category}/{name}");
                let physical = entry.path().canonicalize().map_err(err)?;
                if physical != entry.path() {
                    continue;
                }
                rows.push(json!({"id":format!("{category}:{name}"),"name":name,"path":relative,"description":"Framework source item · native inventory"}));
            }
            result[category] = json!(rows);
        }
        Ok(result)
    }
}

pub fn router(media: Arc<NativeMedia>) -> Router {
    Router::new()
        .route("/view/{read}/library/{id}/{name}", get(serve_file))
        .route("/view/{read}/media/{id}", get(serve_media))
        .route("/view/{read}/subtitles/{id}", get(serve_subtitles))
        .with_state(media)
}
fn authorized(media: &NativeMedia, read: &str, headers: &HeaderMap) -> bool {
    read == media.read_grant
        && headers.get("host").and_then(|v| v.to_str().ok()) == Some(media.authority.as_str())
        && headers
            .get("origin")
            .and_then(|v| v.to_str().ok())
            .is_none_or(|origin| {
                origin == media.base
                    || matches!(
                        origin,
                        "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost"
                    )
            })
}
async fn serve_file(
    State(media): State<Arc<NativeMedia>>,
    RoutePath((read, id, name)): RoutePath<(String, String, String)>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    if !authorized(&media, &read, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let grant = media.grants.lock().unwrap().get(&id).cloned();
    let Some(grant) = grant else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if Path::new(&grant.file.relative)
        .file_name()
        .and_then(|p| p.to_str())
        != Some(name.as_str())
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let download = uri
        .query()
        .unwrap_or("")
        .split('&')
        .any(|pair| pair == "download=1");
    grant_response(media, grant, headers, download).await
}
async fn serve_media(
    State(media): State<Arc<NativeMedia>>,
    RoutePath((read, id)): RoutePath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&media, &read, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let grant = media.grants.lock().unwrap().get(&id).cloned();
    let Some(grant) = grant else {
        return StatusCode::NOT_FOUND.into_response();
    };
    grant_response(media, grant, headers, false).await
}
async fn serve_subtitles(
    State(media): State<Arc<NativeMedia>>,
    RoutePath((read, id)): RoutePath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&media, &read, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let id = id.strip_suffix(".vtt").unwrap_or(&id);
    let reviews = media.reviews.lock().unwrap();
    let Some(review) = reviews.get(id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let body = cues_vtt(&review["tracks"]["subtitleCues"]);
    Response::builder()
        .header("content-type", "text/vtt; charset=utf-8")
        .header("cache-control", "no-store")
        .header("x-content-type-options", "nosniff")
        .body(Body::from(body))
        .unwrap()
}
async fn grant_response(
    media: Arc<NativeMedia>,
    grant: Grant,
    headers: HeaderMap,
    download: bool,
) -> Response {
    let check = grant.clone();
    if grant.generation != media.generation.load(Ordering::SeqCst)
        || grant.issued.elapsed() > Duration::from_secs(3600)
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let root = media.root();
    let opened = tokio::task::spawn_blocking(move || -> Result<fs::File, String> {
        let project = root.join("projects").join(&check.project);
        let path = exact_file(&project, &check.file.relative)?;
        let mut file = fs::File::open(path).map_err(err)?;
        if file.metadata().map_err(err)?.len() != check.file.bytes {
            return Err("native_media_size_changed".into());
        }
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 65536];
        loop {
            let count = file.read(&mut buffer).map_err(err)?;
            if count == 0 {
                break;
            }
            hash.update(&buffer[..count]);
        }
        if format!("{:x}", hash.finalize()) != check.file.sha256 {
            return Err("native_media_digest_changed".into());
        }
        file.seek(SeekFrom::Start(0)).map_err(err)?;
        Ok(file)
    })
    .await;
    let Ok(Ok(file)) = opened else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if grant.generation != media.generation.load(Ordering::SeqCst) {
        return StatusCode::NOT_FOUND.into_response();
    }
    if grant.mime.starts_with("text/html") && !download {
        if grant.file.bytes > 8 * 1024 * 1024 {
            return StatusCode::PAYLOAD_TOO_LARGE.into_response();
        }
        let mut text = String::new();
        if std::io::BufReader::new(file)
            .read_to_string(&mut text)
            .is_err()
        {
            return StatusCode::NOT_FOUND.into_response();
        }
        for (relative, url) in &grant.links {
            for attribute in ["src", "href"] {
                text = text.replace(
                    &format!("{attribute}=\"{relative}\""),
                    &format!("{attribute}=\"{url}\""),
                );
            }
        }
        return Response::builder().header("content-type",grant.mime).header("cache-control","no-store").header("x-content-type-options","nosniff").header("content-security-policy","default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'").body(Body::from(text)).unwrap();
    }
    let range = headers.get("range").and_then(|h| h.to_str().ok());
    let bounds = range_bounds(range, grant.file.bytes);
    let Ok((start, end, partial)) = bounds else {
        return Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header("content-range", format!("bytes */{}", grant.file.bytes))
            .body(Body::empty())
            .unwrap();
    };
    let length = end - start + 1;
    let mut file = tokio::fs::File::from_std(file);
    if tokio::io::AsyncSeekExt::seek(&mut file, SeekFrom::Start(start))
        .await
        .is_err()
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let stream = async_stream::stream! {
        let mut remaining=length;let mut buffer=vec![0u8;65536];
        while remaining>0{
            let bound=(remaining as usize).min(buffer.len());
            match file.read(&mut buffer[..bound]).await {
                Ok(0)=>{yield Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof,"native_media_short_read"));break;},
                Ok(count)=>{remaining-=count as u64;yield Ok::<_,std::io::Error>(axum::body::Bytes::copy_from_slice(&buffer[..count]));},
                Err(error)=>{yield Err(error);break;}
            }
        }
    };
    let mut response = Response::builder()
        .status(if partial {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        })
        .header("content-type", grant.mime)
        .header("content-length", length)
        .header("accept-ranges", "bytes")
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .header("etag", format!("\"{}\"", grant.file.sha256));
    if partial {
        response = response.header(
            "content-range",
            format!("bytes {start}-{end}/{}", grant.file.bytes),
        );
    }
    if download {
        let name = Path::new(&grant.file.relative)
            .file_name()
            .unwrap()
            .to_string_lossy();
        let encoded = name
            .bytes()
            .map(|byte| {
                if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
                    (byte as char).to_string()
                } else {
                    format!("%{byte:02X}")
                }
            })
            .collect::<String>();
        response = response.header(
            "content-disposition",
            format!("attachment; filename=\"download\"; filename*=UTF-8''{encoded}"),
        );
    }
    response.body(Body::from_stream(stream)).unwrap()
}
fn range_bounds(range: Option<&str>, length: u64) -> Result<(u64, u64, bool), String> {
    if length == 0 {
        return Err("empty_media".into());
    }
    let Some(range) = range else {
        return Ok((0, length - 1, false));
    };
    let value = range.strip_prefix("bytes=").ok_or("invalid_range")?;
    if value.contains(',') {
        return Err("multiple_ranges_not_supported".into());
    }
    let (start, end) = value.split_once('-').ok_or("invalid_range")?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().map_err(err)?;
        if suffix == 0 {
            return Err("empty_suffix_range".into());
        }
        return Ok((length.saturating_sub(suffix), length - 1, true));
    }
    let start = start.parse::<u64>().map_err(err)?;
    let end = if end.is_empty() {
        length - 1
    } else {
        end.parse::<u64>().map_err(err)?.min(length - 1)
    };
    if start >= length || end < start {
        return Err("unsatisfiable_range".into());
    }
    Ok((start, end, true))
}
fn safe_relative(value: &str) -> bool {
    !value.is_empty()
        && !value.contains(['\\', ':'])
        && !value.chars().any(|c| c.is_control())
        && value.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with([' ', '.'])
                && !part.contains(['<', '>', '"', '|', '?', '*'])
        })
        && Path::new(value)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}
fn exact_file(root: &Path, relative: &str) -> Result<PathBuf, String> {
    if !safe_relative(relative) {
        return Err("native_media_invalid_path".into());
    }
    let logical = root.join(relative);
    let physical = logical.canonicalize().map_err(err)?;
    if logical != physical || !physical.starts_with(root) || !physical.is_file() {
        return Err("native_media_file_alias".into());
    }
    Ok(physical)
}
fn read_json(root: &Path, relative: &str) -> Result<Value, String> {
    let path = exact_file(root, relative)?;
    if path.metadata().map_err(err)?.len() > 8 * 1024 * 1024 {
        return Err("native_media_json_bound".into());
    }
    serde_json::from_slice(&fs::read(path).map_err(err)?).map_err(err)
}
fn string<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("native_media_missing_{key}"))
}
fn hex(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn file_hash(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(err)?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let count = file.read(&mut buffer).map_err(err)?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
fn canonical(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let sorted: BTreeMap<_, _> = map.iter().collect();
            format!(
                "{{{}}}",
                sorted
                    .into_iter()
                    .map(|(k, v)| format!("{}:{}", json!(k), canonical(v)))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
        Value::Array(values) => format!(
            "[{}]",
            values.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        _ => value.to_string(),
    }
}
fn canonical_digest(value: &Value) -> String {
    hash(canonical(value).as_bytes())
}
fn mime(path: &str) -> &'static str {
    if path == "deck.json" || path.ends_with("/deck.json") {
        return "application/vnd.adaptive-deck+json";
    }
    match Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
    {
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pdf" => "application/pdf",
        "html" => "text/html; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "mp4" => "video/mp4",
        "vtt" => "text/vtt; charset=utf-8",
        _ => "application/json; charset=utf-8",
    }
}
fn format_of(name: &str) -> &str {
    match name {
        "movie.mp4" => "video",
        "deck.json" => "adaptiveDeck",
        "captions.vtt" => "captions",
        _ => match Path::new(name)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
        {
            "jpg" => "jpeg",
            "json" => "json",
            other => other,
        },
    }
}
fn tile_text(value: &Value) -> Vec<String> {
    match value {
        Value::String(s) => vec![s.clone()],
        Value::Array(a) => a.iter().flat_map(tile_text).collect(),
        Value::Object(m) => m
            .iter()
            .filter(|(k, _)| matches!(k.as_str(), "text" | "body" | "items" | "content"))
            .flat_map(|(_, v)| tile_text(v))
            .collect(),
        _ => Vec::new(),
    }
}
fn seconds(value: &str) -> Option<f64> {
    let chunks: Vec<_> = value.trim().split(':').collect();
    if chunks.len() != 3 {
        return None;
    }
    Some(
        chunks[0].parse::<f64>().ok()? * 3600.0
            + chunks[1].parse::<f64>().ok()? * 60.0
            + chunks[2].replace(',', ".").parse::<f64>().ok()?,
    )
}
fn parse_vtt(text: &str, source: &str) -> Value {
    let mut cues = Vec::new();
    for block in text.replace("\r\n", "\n").split("\n\n") {
        let lines: Vec<_> = block.lines().collect();
        if let Some(index) = lines.iter().position(|line| line.contains("-->")) {
            let Some((start, end)) = lines[index].split_once("-->") else {
                continue;
            };
            if let (Some(start), Some(end)) = (
                seconds(start),
                seconds(end.trim().split_whitespace().next().unwrap_or("")),
            ) {
                if start.is_finite() && end.is_finite() && start >= 0.0 && end > start {
                    cues.push(json!({"startSeconds":start,"endSeconds":end,"text":lines[index+1..].join(" "),"sourcePath":source}));
                }
            }
        }
        if cues.len() >= 10000 {
            break;
        }
    }
    json!(cues)
}
fn vtt_time(value: f64) -> String {
    let ms = (value * 1000.0).round().max(0.0) as u64;
    format!(
        "{:02}:{:02}:{:02}.{:03}",
        ms / 3600000,
        (ms / 60000) % 60,
        (ms / 1000) % 60,
        ms % 1000
    )
}
fn cues_vtt(cues: &Value) -> String {
    let mut text = "WEBVTT\n\n".to_owned();
    if let Some(cues) = cues.as_array() {
        for cue in cues {
            text += &format!(
                "{} --> {}\n{}\n\n",
                vtt_time(cue["startSeconds"].as_f64().unwrap_or(0.0)),
                vtt_time(cue["endSeconds"].as_f64().unwrap_or(0.0)),
                cue["text"].as_str().unwrap_or("")
            );
        }
    }
    text
}
fn bounded_number(params: &Value, key: &str, min: f64, max: f64) -> Result<f64, String> {
    params[key]
        .as_f64()
        .filter(|n| n.is_finite() && *n >= min && *n <= max)
        .ok_or_else(|| format!("native_review_invalid_{key}"))
}
fn timestamp(time: SystemTime) -> String {
    let seconds = time
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let days = (seconds / 86400) as i64;
    let z = days + 719468;
    let era = z / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.000Z",
        seconds / 3600 % 24,
        seconds / 60 % 60,
        seconds % 60
    )
}
fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}
fn exact_directory_for_write(root: &Path, relative: &str) -> Result<PathBuf, String> {
    if !safe_relative(relative) {
        return Err("native_media_invalid_output_directory".into());
    }
    let mut directory = root.to_path_buf();
    for component in relative.split('/') {
        directory.push(component);
        match fs::symlink_metadata(&directory) {
            Ok(info) => {
                if info.file_type().is_symlink()
                    || !info.is_dir()
                    || directory.canonicalize().map_err(err)? != directory
                {
                    return Err("native_media_output_directory_alias".into());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&directory).map_err(err)?;
                if directory.canonicalize().map_err(err)? != directory {
                    return Err("native_media_output_directory_alias".into());
                }
            }
            Err(error) => return Err(err(error)),
        }
    }
    Ok(directory)
}
fn ffmpeg_path() -> Result<PathBuf, String> {
    if let Some(value) = std::env::var_os("FFMPEG_PATH") {
        let path = PathBuf::from(value);
        if path.is_absolute() && path.is_file() {
            return path.canonicalize().map_err(err);
        }
        return Err("FFMPEG_PATH must name an installed absolute executable".into());
    }
    for directory in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        for name in ["ffmpeg.exe", "ffmpeg"] {
            let file = directory.join(name);
            if file.is_file() {
                return file.canonicalize().map_err(err);
            }
        }
    }
    Err("FFmpeg must be installed or selected explicitly with FFMPEG_PATH".into())
}
fn run_ffmpeg(executable: &Path, args: &[String]) -> Result<Vec<u8>, String> {
    use std::process::{Command, Stdio};
    let mut command = Command::new(executable);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(err)?;
    let stdout = child.stdout.take().ok_or("native_media_stdout_missing")?;
    let stderr = child.stderr.take().ok_or("native_media_stderr_missing")?;
    let output = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout
            .take(16 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let errors = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr.take(65537).read_to_end(&mut bytes).map(|_| bytes)
    });
    let deadline = Instant::now() + Duration::from_secs(45);
    let mut expired = false;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(err)? {
            break status;
        }
        if Instant::now() >= deadline {
            expired = true;
            let _ = child.kill();
            break child.wait().map_err(err)?;
        }
        std::thread::sleep(Duration::from_millis(25));
    };
    let bytes = output
        .join()
        .map_err(|_| "native_media_output_reader_failed")?
        .map_err(err)?;
    let errors = errors
        .join()
        .map_err(|_| "native_media_error_reader_failed")?
        .map_err(err)?;
    if expired {
        return Err("native_media_ffmpeg_timeout".into());
    }
    if bytes.len() > 16 * 1024 * 1024 {
        return Err("native_media_image_too_large".into());
    }
    if !status.success() {
        return Err(format!(
            "native_media_ffmpeg_failed: {}",
            String::from_utf8_lossy(&errors)
                .chars()
                .take(1500)
                .collect::<String>()
        ));
    }
    Ok(bytes)
}
#[cfg(windows)]
fn open_file(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            window: isize,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> isize;
    }
    let operation: Vec<u16> = "open\0".encode_utf16().collect();
    let file: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let result = unsafe {
        ShellExecuteW(
            0,
            operation.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if result <= 32 {
        Err(format!("native_library_open_failed:{result}"))
    } else {
        Ok(())
    }
}
#[cfg(not(windows))]
fn open_file(_path: &Path) -> Result<(), String> {
    Err("native_library_open_requires_windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires an explicitly selected real native production fixture and installed FFmpeg"]
    fn actual_native_fixture_http_controls_extraction_and_relocation() {
        use std::io::Write;
        use std::net::TcpStream;
        let root = PathBuf::from(
            std::env::var("A2SWE_NATIVE_MEDIA_FIXTURE")
                .expect("Select an isolated original native fixture"),
        );
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        let listener = runtime
            .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
            .unwrap();
        let address = listener.local_addr().unwrap();
        let base = format!("http://{address}");
        let media = Arc::new(NativeMedia::new(root, base.clone()));
        let serving = media.clone();
        let task =
            runtime.spawn(async move { axum::serve(listener, router(serving)).await.unwrap() });
        let request = |url: &str, range: Option<&str>, host: Option<&str>| {
            let mut socket = TcpStream::connect(address).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(15)))
                .unwrap();
            let target = url.strip_prefix(&base).unwrap();
            let range = range.map(|r| format!("Range: {r}\r\n")).unwrap_or_default();
            write!(
                socket,
                "GET {target} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n{range}\r\n",
                host.unwrap_or(&address.to_string())
            )
            .unwrap();
            let mut response = Vec::new();
            socket.read_to_end(&mut response).unwrap();
            response
        };
        let inventory = media
            .dispatch("library.project", &json!({"projectId":"original"}))
            .unwrap()
            .unwrap();
        let items = inventory["items"].as_array().unwrap();
        assert!(PRIMARY.iter().all(|name| items
            .iter()
            .any(|item| item["path"].as_str().unwrap().ends_with(name))));
        assert!(media
            .dispatch("library.project", &json!({"projectId":"../private"}))
            .unwrap()
            .is_err());
        let movie = items.iter().find(|item| item["format"] == "video").unwrap();
        let opened = media
            .dispatch(
                "review.open",
                &json!({"projectId":"original","path":movie["path"],"announce":false}),
            )
            .unwrap()
            .unwrap();
        assert!(!opened["state"]["tracks"]["subtitleCues"]
            .as_array()
            .unwrap()
            .is_empty());
        let url = opened["mediaUrl"].as_str().unwrap();
        let bytes = request(url, Some("bytes=0-31"), None);
        let split = bytes.windows(4).position(|p| p == b"\r\n\r\n").unwrap() + 4;
        assert!(String::from_utf8_lossy(&bytes[..split]).contains("206 Partial Content"));
        assert_eq!(bytes.len() - split, 32);
        assert!(
            String::from_utf8_lossy(&request(url, Some("bytes=0-1,3-4"), None))
                .contains("416 Range Not Satisfiable")
        );
        assert!(
            String::from_utf8_lossy(&request(url, None, Some("attacker.invalid")))
                .contains("403 Forbidden")
        );
        let poster = items.iter().find(|item| item["format"] == "pptx").unwrap()["previewUrl"]
            .as_str()
            .unwrap();
        assert!(request(poster, None, None)
            .windows(8)
            .any(|p| p == b"\x89PNG\r\n\x1a\n"));
        let review_id = opened["reviewId"].as_str().unwrap();
        let command = media
            .dispatch(
                "review.seek",
                &json!({"reviewId":review_id,"timeSeconds":0.5}),
            )
            .unwrap()
            .unwrap();
        assert!(media
            .drain_events()
            .iter()
            .any(|event| event["event"] == "review.control.requested"));
        assert!(media
            .dispatch(
                "review.ack",
                &json!({"reviewId":review_id,"requestId":command["requestId"],"timeSeconds":-1})
            )
            .unwrap()
            .is_err());
        let applied=media.dispatch("review.ack",&json!({"reviewId":review_id,"requestId":command["requestId"],"timeSeconds":0.5,"playing":false})).unwrap().unwrap();
        assert_eq!(applied["playback"]["timeSeconds"], 0.5);
        for method in ["review.frame", "review.spectrogram"] {
            let image = media
                .dispatch(method, &json!({"reviewId":review_id,"timeSeconds":0.5}))
                .unwrap()
                .unwrap();
            assert!(STANDARD
                .decode(image["data"].as_str().unwrap())
                .unwrap()
                .starts_with(b"\x89PNG\r\n\x1a\n"));
            assert_eq!(
                image["receipt"]["sourceSha256"],
                opened["state"]["media"]["digest"]
            );
        }
        media
            .dispatch("review.close", &json!({"reviewId":review_id}))
            .unwrap()
            .unwrap();
        assert!(media
            .dispatch("review.state", &json!({"reviewId":review_id}))
            .unwrap()
            .unwrap()["state"]
            .is_null());
        let temporary = std::env::temp_dir().join(format!(
            "a2swe-native-relocation-{}",
            Uuid::new_v4().simple()
        ));
        fs::create_dir(&temporary).unwrap();
        media.relocate(temporary.clone()).unwrap();
        assert!(String::from_utf8_lossy(&request(url, None, None)).contains("404 Not Found"));
        assert!(media.grants.lock().unwrap().is_empty());
        assert!(media.reviews.lock().unwrap().is_empty());
        task.abort();
        fs::remove_dir(&temporary).unwrap();
    }
    #[test]
    fn range_and_scope_contract() {
        assert_eq!(range_bounds(Some("bytes=2-5"), 10).unwrap(), (2, 5, true));
        assert_eq!(range_bounds(Some("bytes=-4"), 10).unwrap(), (6, 9, true));
        assert!(range_bounds(Some("bytes=50-"), 10).is_err());
        assert!(range_bounds(Some("bytes=0-1,3-4"), 10).is_err());
        for bad in ["../outside", "A/../B", "A\\B", "C:/private", ".env", "a/"] {
            assert!(!safe_relative(bad));
        }
        assert!(safe_relative("Customers/A"));
        assert_eq!(timestamp(UNIX_EPOCH), "1970-01-01T00:00:00.000Z");
    }
    #[test]
    fn native_captions_are_measured_not_invented() {
        let cues = parse_vtt(
            "WEBVTT\n\n00:00:00.500 --> 00:00:01.250\nOriginal caption\n",
            "captions.vtt",
        );
        assert_eq!(cues[0]["startSeconds"], 0.5);
        assert!(cues_vtt(&cues).contains("00:00:00.500 --> 00:00:01.250"));
    }
}
