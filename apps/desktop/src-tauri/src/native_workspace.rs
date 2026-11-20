//! Node-independent, project-scoped inspection and editable review exports.
//! These checks bind real files; they do not certify freshness, approve claims or render media.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

const MARKERS: [&str; 3] = [
    "canonical/domain-pack.json",
    "agent/runbook.json",
    "release/parity-manifest.json",
];
const METHODS: [&str; 8] = [
    "projects",
    "native.workspace.status",
    "native.project.inspect",
    "native.project.verify",
    "native.asset.digest",
    "native.project.review",
    "native.project.export",
    "native.project.produce",
];

pub fn dispatch(root: &Path, method: &str, params: &Value) -> Option<Result<Value, String>> {
    if !METHODS.contains(&method) {
        return None;
    }
    Some((|| {
        if !params.is_object() {
            return Err("native_params_must_be_object".into());
        }
        let root = root.canonicalize().map_err(err)?;
        if method == "projects" {
            return discover(&root);
        }
        if method == "native.workspace.status" {
            return Ok(
                json!({"runtime":"rust", "nodeRequired":false, "workspace":root,
                "methods":METHODS, "projects":discover(&root)?["projects"],
                "capabilities":{"discovery":true,"canonicalVerification":true,"sha256":true,"editableReviewExport":true,"inProcessMediaRendering":false,"windowsProduction":cfg!(windows),"productionWorkerRequired":true},
                "limitations":["Verification is structural and digest-based; it does not replace core schema validation, editorial approval or source freshness review.","Windows production requires its separate worker, provisioned Python 3.15 speech environment and local model files. Native outputs remain unpromoted review packages."]}),
            );
        }
        let id = string(params, "projectId")?;
        let project = resolve_project(&root, id)?;
        match method {
            "native.asset.digest" => {
                let path = string(params, "path")?;
                let file = scoped_existing(&project, path)?;
                if !file.is_file() {
                    return Err("native_asset_not_file".into());
                }
                let actual = file_hash(&file)?;
                let expected = params.get("sha256").and_then(Value::as_str);
                Ok(
                    json!({"projectId":id,"path":path,"bytes":fs::metadata(&file).map_err(err)?.len(),"sha256":actual,"matches":expected.map(|s|s==actual)}),
                )
            }
            "native.project.inspect" => inspect(&project, id),
            "native.project.verify" => verify(&project, id),
            "native.project.review" => review(&project, id),
            "native.project.export" => export(&project, id),
            "native.project.produce" => produce(&root, &project, id),
            _ => unreachable!(),
        }
    })())
}
fn produce(workspace: &Path, project: &Path, id: &str) -> Result<Value, String> {
    let verification = verify(project, id)?;
    if verification["ok"] != true {
        return Err(format!(
            "native_production_input_verification_failed: {}",
            verification["issues"]
        ));
    }
    let mut candidates = Vec::new();
    if let Some(exe) = std::env::var_os("A2SWE_NATIVE_PRODUCTION_WORKER") {
        let path = PathBuf::from(exe);
        if !path.is_absolute() {
            return Err("native_worker_override_must_be_absolute".into());
        }
        candidates.push(path);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("A2swe.Production.exe"));
            candidates.push(parent.join("native-production/A2swe.Production.exe"));
        }
    }
    candidates.push(workspace.join("apps/native/A2swe.Production/bin/Release/net10.0-windows/win-x64/publish/A2swe.Production.exe"));
    let worker=candidates.into_iter().find(|p|p.is_file()).ok_or("native_production_worker_unavailable: install the Windows production payload or publish apps/native/A2swe.Production")?;
    let mut command = std::process::Command::new(&worker);
    command
        .args(["--workspace"])
        .arg(workspace)
        .arg("--project")
        .arg(id)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(err)?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let out_thread = std::thread::spawn(move || {
        let mut text = String::new();
        let result = stdout.take(8 * 1024 * 1024).read_to_string(&mut text);
        (result, text)
    });
    let err_thread = std::thread::spawn(move || {
        let mut text = String::new();
        let result = stderr.take(8 * 1024 * 1024).read_to_string(&mut text);
        (result, text)
    });
    let began = std::time::Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(err)? {
            break s;
        }
        if began.elapsed() > std::time::Duration::from_secs(1800) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(
                "native_production_timeout: retained partial package for inspection".into(),
            );
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    };
    let (out_result, out) = out_thread
        .join()
        .map_err(|_| "native_worker_output_thread")?;
    out_result.map_err(err)?;
    let (_, errors) = err_thread
        .join()
        .map_err(|_| "native_worker_error_thread")?;
    if !status.success() {
        return Err(format!("native_production_failed: {errors}"));
    }
    let result: Value = serde_json::from_str(out.trim())
        .map_err(|e| format!("native_invalid_worker_receipt: {e}"))?;
    if result["projectId"] != id
        || result["promoted"] != false
        || result["files"]
            .as_array()
            .map(|a| a.is_empty())
            .unwrap_or(true)
    {
        return Err("native_invalid_production_binding".into());
    }
    Ok(result)
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn string<'a>(v: &'a Value, name: &str) -> Result<&'a str, String> {
    v.get(name)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("native_missing_{name}"))
}
fn safe_relative(value: &str) -> bool {
    !value.is_empty()
        && !value.contains(['\\', ':'])
        && !value.chars().any(|c| c.is_control())
        && value.split('/').all(|p| {
            !p.is_empty()
                && !p.starts_with('.')
                && !p.ends_with([' ', '.'])
                && !p.contains(['<', '>', '"', '|', '?', '*'])
                && !matches!(
                    p.split('.')
                        .next()
                        .unwrap_or("")
                        .to_ascii_lowercase()
                        .as_str(),
                    "con"
                        | "prn"
                        | "aux"
                        | "nul"
                        | "com1"
                        | "com2"
                        | "com3"
                        | "com4"
                        | "com5"
                        | "com6"
                        | "com7"
                        | "com8"
                        | "com9"
                        | "lpt1"
                        | "lpt2"
                        | "lpt3"
                        | "lpt4"
                        | "lpt5"
                        | "lpt6"
                        | "lpt7"
                        | "lpt8"
                        | "lpt9"
                )
        })
        && Path::new(value)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}
fn scoped_existing(root: &Path, relative: &str) -> Result<PathBuf, String> {
    if !safe_relative(relative) {
        return Err("native_invalid_relative_path".into());
    }
    let root = root.canonicalize().map_err(err)?;
    let path = root.join(relative).canonicalize().map_err(err)?;
    if !path.starts_with(&root) {
        return Err("native_path_escape".into());
    }
    Ok(path)
}
fn is_project(path: &Path) -> bool {
    MARKERS.iter().any(|p| path.join(p).is_file())
}
fn resolve_project(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !safe_relative(id) {
        return Err("native_invalid_project_id".into());
    }
    let path = scoped_existing(root, &format!("projects/{id}"))?;
    let projects = root.join("projects").canonicalize().map_err(err)?;
    if !projects.starts_with(root) || !path.starts_with(&projects) || !is_project(&path) {
        return Err("native_project_not_found".into());
    }
    Ok(path)
}
fn read_json(path: &Path) -> Result<Value, String> {
    if fs::metadata(path).map_err(err)?.len() > 16 * 1024 * 1024 {
        return Err("native_json_too_large".into());
    }
    let bytes = fs::read(path).map_err(err)?;
    let bytes = bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes);
    serde_json::from_slice(bytes).map_err(|e| format!("{}: {e}", path.display()))
}
fn optional_json(root: &Path, relative: &str) -> Value {
    scoped_existing(root, relative)
        .and_then(|p| read_json(&p))
        .unwrap_or(Value::Null)
}
fn discover(root: &Path) -> Result<Value, String> {
    fn visit(
        root: &Path,
        dir: &Path,
        depth: usize,
        found: &mut Vec<Value>,
        issues: &mut Vec<Value>,
    ) {
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) => {
                if dir.exists() {
                    issues.push(json!({"path":dir,"issue":e.to_string()}));
                }
                return;
            }
        };
        let mut paths: Vec<_> = entries.filter_map(Result::ok).map(|e| e.path()).collect();
        paths.sort();
        for path in paths {
            if !path.is_dir() {
                continue;
            }
            let resolved = match path.canonicalize() {
                Ok(p) if p.starts_with(root) => p,
                _ => {
                    issues.push(json!({"path":path,"issue":"native_path_escape"}));
                    continue;
                }
            };
            // Never traverse directory aliases/cycles. Normal Windows short-name root aliases are canonicalized once at entry.
            if fs::symlink_metadata(&path)
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(true)
            {
                continue;
            }
            if is_project(&resolved) {
                let relative = path
                    .strip_prefix(root.join("projects"))
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                let domain = optional_json(&resolved, "canonical/domain-pack.json");
                let request = optional_json(&resolved, "canonical/generation-request.json");
                let name = request["name"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| {
                        domain["canonicalName"]
                            .as_str()
                            .filter(|s| !s.trim().is_empty())
                    })
                    .unwrap_or_else(|| path.file_name().unwrap().to_str().unwrap_or("Project"))
                    .trim();
                let mut item = json!({"id":relative,"name":name,"path":format!("projects/{relative}"),"hasCanonical":resolved.join(MARKERS[0]).is_file(),"hasQc":resolved.join("qc/index.json").is_file(),"hasRelease":resolved.join(MARKERS[2]).is_file()});
                if let Some((group, _)) = relative.rsplit_once('/') {
                    item["group"] = json!(group);
                }
                found.push(item);
            } else if depth < 3
                && !["node_modules", "qc", "renders", "release"]
                    .contains(&path.file_name().unwrap().to_str().unwrap_or(""))
            {
                visit(root, &path, depth + 1, found, issues);
            }
        }
    }
    let mut projects = vec![];
    let mut issues = vec![];
    visit(root, &root.join("projects"), 1, &mut projects, &mut issues);
    projects.sort_by(|a, b| {
        a["group"]
            .as_str()
            .unwrap_or("")
            .cmp(b["group"].as_str().unwrap_or(""))
            .then_with(|| a["name"].as_str().cmp(&b["name"].as_str()))
    });
    Ok(json!({"projects":projects,"issues":issues}))
}
fn file_hash(path: &Path) -> Result<String, String> {
    let mut f = fs::File::open(path).map_err(err)?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let n = f.read(&mut buffer).map_err(err)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
fn text_hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
// The canonical inputs use finite JSON and sorted object keys, matching core canonical.ts.
fn canonical(value: &Value) -> Result<String, String> {
    match value {
        Value::Object(map) => {
            let sorted: BTreeMap<_, _> = map.iter().collect();
            let mut entries = vec![];
            for (k, v) in sorted {
                entries.push(format!(
                    "{}:{}",
                    serde_json::to_string(k).map_err(err)?,
                    canonical(v)?
                ));
            }
            Ok(format!("{{{}}}", entries.join(",")))
        }
        Value::Array(items) => Ok(format!(
            "[{}]",
            items
                .iter()
                .map(canonical)
                .collect::<Result<Vec<_>, _>>()?
                .join(",")
        )),
        Value::Number(n) if n.is_f64() => {
            let f = n.as_f64().unwrap();
            if f == 0.0 {
                return Ok("0".into());
            }
            if f.fract() == 0.0 && f.abs() < 1e21 {
                return Ok(format!("{f:.0}"));
            }
            let s = n.to_string();
            if s.contains('e') {
                return Err(
                    "native_unsupported_canonical_exponent: core verification required".into(),
                );
            }
            Ok(s)
        }
        _ => serde_json::to_string(value).map_err(err),
    }
}
fn inspect(project: &Path, id: &str) -> Result<Value, String> {
    let mut files = vec![];
    for name in [
        "canonical/domain-pack.json",
        "canonical/content-ir.json",
        "canonical/render-spec.json",
        "canonical/approval-manifest.json",
        "canonical/generation-request.json",
        "agent/runbook.json",
        "release/parity-manifest.json",
    ] {
        if !project.join(name).exists() {
            continue;
        }
        match scoped_existing(project,name).and_then(|p|Ok(json!({"path":name,"sha256":file_hash(&p)?,"bytes":fs::metadata(&p).map_err(err)?.len(),"value":read_json(&p)?}))) {
            Ok(v)=>files.push(v),Err(e)=>files.push(json!({"path":name,"issue":e})),
        }
    }
    Ok(json!({"projectId":id,"runtime":"rust","files":files}))
}
fn verify(project: &Path, id: &str) -> Result<Value, String> {
    let mut issues = Vec::<String>::new();
    let mut docs = BTreeMap::new();
    let mut digests = BTreeMap::new();
    for (key, path) in [
        ("domain", "canonical/domain-pack.json"),
        ("content", "canonical/content-ir.json"),
        ("render", "canonical/render-spec.json"),
    ] {
        match scoped_existing(project, path)
            .and_then(|p| read_json(&p))
            .and_then(|v| {
                if !v.is_object() {
                    return Err("expected JSON object".into());
                }
                let digest = text_hash(canonical(&v)?.as_bytes());
                Ok((v, digest))
            }) {
            Ok((v, d)) => {
                docs.insert(key, v);
                digests.insert(key, d);
            }
            Err(e) => issues.push(format!("{key}: {e}")),
        }
    }
    if let (Some(domain), Some(content)) = (docs.get("domain"), docs.get("content")) {
        if content["domainDigest"].as_str() != digests.get("domain").map(String::as_str) {
            issues.push("content.domainDigest does not bind canonical domain".into());
        }
        let sources: BTreeMap<_, _> = array(domain, "sources")
            .iter()
            .filter_map(|s| Some((s["sourceId"].as_str()?, s)))
            .collect();
        let evidence: BTreeMap<_, _> = array(domain, "evidence")
            .iter()
            .filter_map(|e| Some((e["evidenceId"].as_str()?, e)))
            .collect();
        for e in array(domain, "evidence") {
            let label = e["evidenceId"].as_str().unwrap_or("missing-id");
            match e["sourceId"].as_str().and_then(|s| sources.get(s)) {
                Some(source) => {
                    if e["sourceDigest"] != source["contentHash"] {
                        issues.push(format!("evidence {label}: source digest mismatch"));
                    }
                }
                None => issues.push(format!("evidence {label}: missing source")),
            }
            if let Some(q) = e["quote"].as_str() {
                if e["quoteDigest"].as_str() != Some(text_hash(q.as_bytes()).as_str()) {
                    issues.push(format!("evidence {label}: quote digest mismatch"));
                }
            }
        }
        let claims: BTreeMap<_, _> = array(content, "claims")
            .iter()
            .filter_map(|c| Some((c["claimId"].as_str()?, c)))
            .collect();
        for claim in array(content, "claims") {
            let refs = array(claim, "evidenceIds");
            if refs.is_empty() {
                issues.push(format!("claim {}: no evidence", claim["claimId"]));
            }
            for reference in refs {
                if !reference
                    .as_str()
                    .map(|s| evidence.contains_key(s))
                    .unwrap_or(false)
                {
                    issues.push(format!(
                        "claim {}: unknown evidence {reference}",
                        claim["claimId"]
                    ));
                }
            }
        }
        if array(content, "sections").is_empty() {
            issues.push("content has no sections".into());
        }
        for section in array(content, "sections") {
            for c in array(section, "claimIds") {
                if !c.as_str().map(|s| claims.contains_key(s)).unwrap_or(false) {
                    issues.push(format!(
                        "section {}: unknown claim {c}",
                        section["sectionId"]
                    ));
                }
            }
        }
    }
    if let Some(render) = docs.get("render") {
        if render["contentDigest"].as_str() != digests.get("content").map(String::as_str) {
            issues.push("render.contentDigest does not bind canonical content".into());
        }
    }
    let mut assets = vec![];
    if let Some(content) = docs.get("content") {
        for a in array(content, "assets") {
            let path = a["path"].as_str().or_else(|| a["localPath"].as_str());
            if let Some(path) = path {
                match scoped_existing(project, path).and_then(|p| file_hash(&p)) {
                    Ok(actual) => {
                        let expected = a["sha256"].as_str().or_else(|| a["digest"].as_str());
                        if expected.is_some_and(|s| s != actual) {
                            issues.push(format!("asset {path}: digest mismatch"));
                        }
                        assets.push(json!({"assetId":a["assetId"],"path":path,"sha256":actual,"expected":expected}));
                    }
                    Err(e) => issues.push(format!("asset {path}: {e}")),
                }
            } else {
                match verify_asset_bundle(project, a) {
                    Ok(receipt) => assets.push(receipt),
                    Err(e) => issues.push(format!("asset {}: {e}", a["assetId"])),
                }
            }
        }
    }
    Ok(
        json!({"projectId":id,"runtime":"rust","ok":issues.is_empty(),"scope":"canonical-bindings-evidence-and-local-assets","fullSchemaValidation":false,"digests":digests,"assets":assets,"issues":issues}),
    )
}
fn verify_asset_bundle(project: &Path, asset: &Value) -> Result<Value, String> {
    let id = string(asset, "assetId")?;
    if !safe_relative(id) || id.contains('/') {
        return Err("invalid asset ID".into());
    }
    let relative = format!("canonical/assets/{id}");
    let bundle = scoped_existing(project, &relative)?;
    let manifest = read_json(&scoped_existing(&bundle, "manifest.json")?)?;
    if manifest["assetId"] != asset["assetId"] || manifest["artifactDigest"] != asset["digest"] {
        return Err("asset manifest binding mismatch".into());
    }
    let mut files = vec![];
    let mut artifact_found = false;
    for entry in array(&manifest, "files") {
        let path = string(entry, "path")?;
        let file = scoped_existing(&bundle, path)?;
        let actual = file_hash(&file)?;
        let size = fs::metadata(&file).map_err(err)?.len();
        if entry["digest"].as_str() != Some(actual.as_str())
            || entry["byteSize"].as_u64() != Some(size)
        {
            return Err(format!("{path}: actual file digest/size mismatch"));
        }
        if asset["digest"].as_str() == Some(actual.as_str()) {
            artifact_found = true;
        }
        files.push(json!({"path":format!("{relative}/{path}"),"sha256":actual,"bytes":size}));
    }
    if !artifact_found {
        return Err("asset artifact bytes absent from bundle".into());
    }
    Ok(
        json!({"assetId":id,"sha256":asset["digest"],"manifestSha256":file_hash(&bundle.join("manifest.json"))?,"files":files}),
    )
}
fn array<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn review(project: &Path, id: &str) -> Result<Value, String> {
    let content = optional_json(project, "canonical/content-ir.json");
    let domain = optional_json(project, "canonical/domain-pack.json");
    Ok(
        json!({"projectId":id,"verification":verify(project,id)?,"title":content["title"],"summary":content["summary"],"sections":array(&content,"sections"),"claims":array(&content,"claims"),"sources":array(&domain,"sources"),"evidence":array(&domain,"evidence"),"approval":optional_json(project,"canonical/approval-manifest.json")}),
    )
}
fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn export(project: &Path, id: &str) -> Result<Value, String> {
    let review = review(project, id)?;
    if review["verification"]["ok"] != true {
        return Err(format!(
            "native_review_export_verification_failed: {}",
            review["verification"]["issues"]
        ));
    }
    let bytes = serde_json::to_vec_pretty(&review).map_err(err)?;
    let digest = text_hash(&bytes);
    let rel = format!("qc/native-review/{}", &digest[..16]);
    let destination = project.join(&rel);
    // Resolve each existing ancestor before creating directories; a junction must never redirect export outside this project.
    let mut ancestor = destination.as_path();
    while !ancestor.exists() {
        ancestor = ancestor.parent().ok_or("native_no_output_parent")?;
    }
    if !ancestor.canonicalize().map_err(err)?.starts_with(project) {
        return Err("native_output_escape".into());
    }
    fs::create_dir_all(&destination).map_err(err)?;
    if !destination
        .canonicalize()
        .map_err(err)?
        .starts_with(project)
    {
        return Err("native_output_escape".into());
    }
    let title = review["title"].as_str().unwrap_or(id);
    let mut md=format!("# {title}\n\nNative editable review · canonical bindings verified · editorial approval still required.\n\n{}\n",review["summary"].as_str().unwrap_or(""));
    let mut html=format!("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><title>{}</title><style>body{{font:18px system-ui;max-width:72ch;margin:3rem auto;line-height:1.6;padding:1rem}}pre{{white-space:pre-wrap}}article{{border-top:1px solid #ccc}}</style><h1>{}</h1><p>Native editable review. Canonical bindings verified; editorial approval still required.</p><p>{}</p>",escape(title),escape(title),escape(review["summary"].as_str().unwrap_or("")));
    for section in array(&review, "sections") {
        let heading = section["title"].as_str().unwrap_or("Section");
        let body = section["body"].as_str().unwrap_or("");
        let notes = section["speakerNotes"].as_str().unwrap_or("");
        md.push_str(&format!(
            "\n## {heading}\n\n{body}\n\nNotes: {notes}\n\nClaim references: {}\n",
            section["claimIds"]
        ));
        html.push_str(&format!("<article><h2>{}</h2><p>{}</p><details><summary>Editable notes and claim references</summary><pre>{}\n{}</pre></details></article>",escape(heading),escape(body),escape(notes),escape(&section["claimIds"].to_string())));
    }
    md.push_str("\n## Sources\n");
    html.push_str("<h2>Sources</h2><ul>");
    for source in array(&review, "sources") {
        let title = source["title"].as_str().unwrap_or("Source");
        let url = source["canonicalUrl"].as_str().unwrap_or("");
        md.push_str(&format!("\n- {title}: {url}\n"));
        if url.starts_with("https://") || url.starts_with("http://") {
            html.push_str(&format!(
                "<li><a href=\"{}\" rel=\"noreferrer\">{}</a></li>",
                escape(url),
                escape(title)
            ));
        } else {
            html.push_str(&format!("<li>{}</li>", escape(title)));
        }
    }
    html.push_str("</ul></html>");
    let mut files = vec![];
    for (name, data) in [
        ("review.json", bytes.as_slice()),
        ("review.md", md.as_bytes()),
        ("index.html", html.as_bytes()),
    ] {
        let target = destination.join(name);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut f) => {
                use std::io::Write;
                f.write_all(data).map_err(err)?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                let checked = scoped_existing(project, &format!("{rel}/{name}"))?;
                if file_hash(&checked)? != text_hash(data) {
                    return Err("native_export_conflict".into());
                }
            }
            Err(e) => return Err(err(e)),
        }
        files.push(
            json!({"path":format!("{rel}/{name}"),"sha256":text_hash(data),"bytes":data.len()}),
        );
    }
    Ok(
        json!({"projectId":id,"runtime":"rust","kind":"editable-review","certifiedRelease":false,"files":files}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!(
                "a2swe-native-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(&p).unwrap();
            Self(p)
        }
        fn project(&self, id: &str) -> PathBuf {
            let p = self.0.join("projects").join(id);
            fs::create_dir_all(p.join("canonical")).unwrap();
            let domain = json!({"canonicalName":"Research name","sources":[],"evidence":[]});
            let content = json!({"title":"Authored <title>","domainDigest":text_hash(canonical(&domain).unwrap().as_bytes()),"claims":[],"assets":[],"sections":[{"title":"One","body":"Original prose & safe <markup>","claimIds":[],"speakerNotes":"Editable notes"}]});
            for (name, v) in [
                ("domain-pack.json", domain),
                ("content-ir.json", content.clone()),
                (
                    "render-spec.json",
                    json!({"contentDigest":text_hash(canonical(&content).unwrap().as_bytes())}),
                ),
                ("generation-request.json", json!({"name":"Authored name"})),
            ] {
                fs::write(
                    p.join("canonical").join(name),
                    serde_json::to_vec(&v).unwrap(),
                )
                .unwrap();
            }
            p
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            assert!(self.0.starts_with(std::env::temp_dir()));
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn discovery_matches_nested_markers_and_does_not_recurse_into_projects() {
        let f = Fixture::new();
        let p = f.project("Customers/Acme");
        fs::create_dir_all(p.join("renders/fake/canonical")).unwrap();
        fs::write(p.join("renders/fake/canonical/domain-pack.json"), "{}").unwrap();
        f.project("one/two/three/four");
        let v = dispatch(&f.0, "projects", &json!({})).unwrap().unwrap();
        assert_eq!(v["projects"].as_array().unwrap().len(), 1);
        assert_eq!(v["projects"][0]["id"], "Customers/Acme");
        assert_eq!(v["projects"][0]["name"], "Authored name");
    }
    #[test]
    fn native_verifies_real_bindings_and_exports_readable_original_content_without_node() {
        let f = Fixture::new();
        let p = f.project("sample");
        let args = json!({"projectId":"sample"});
        assert_eq!(
            dispatch(&f.0, "native.project.verify", &args)
                .unwrap()
                .unwrap()["ok"],
            true
        );
        let export = dispatch(&f.0, "native.project.export", &args)
            .unwrap()
            .unwrap();
        let file = export["files"][2]["path"].as_str().unwrap();
        let html = fs::read_to_string(p.join(file)).unwrap();
        assert!(html.contains("Original prose &amp; safe &lt;markup&gt;"));
        assert!(html.contains("Editable notes"));
        assert_eq!(
            dispatch(&f.0, "native.project.export", &args)
                .unwrap()
                .unwrap(),
            export
        );
        fs::write(p.join("canonical/domain-pack.json"), "{}").unwrap();
        assert_eq!(
            dispatch(&f.0, "native.project.verify", &args)
                .unwrap()
                .unwrap()["ok"],
            false
        );
        assert!(dispatch(&f.0, "native.project.export", &args)
            .unwrap()
            .is_err());
    }
    #[test]
    fn digest_streams_actual_file_and_blocks_traversal() {
        let f = Fixture::new();
        let p = f.project("sample");
        fs::write(p.join("asset.bin"), b"abc").unwrap();
        let v = dispatch(
            &f.0,
            "native.asset.digest",
            &json!({"projectId":"sample","path":"asset.bin"}),
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            v["sha256"],
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        for path in ["../secret", "/absolute", "C:/secret", "a\\b"] {
            assert!(dispatch(
                &f.0,
                "native.asset.digest",
                &json!({"projectId":"sample","path":path})
            )
            .unwrap()
            .is_err());
        }
        assert!(dispatch(
            &f.0,
            "native.project.inspect",
            &json!({"projectId":"../sample"})
        )
        .unwrap()
        .is_err());
        assert!(dispatch(&f.0, "unowned.method", &json!({})).is_none());
    }
    #[test]
    fn one_malformed_project_does_not_break_enumeration() {
        let f = Fixture::new();
        f.project("healthy");
        let p = f.project("broken");
        fs::write(p.join("canonical/domain-pack.json"), "not json").unwrap();
        assert_eq!(
            dispatch(&f.0, "projects", &json!({})).unwrap().unwrap()["projects"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            dispatch(
                &f.0,
                "native.project.verify",
                &json!({"projectId":"broken"})
            )
            .unwrap()
            .unwrap()["ok"],
            false
        );
    }
    #[test]
    fn existing_content_asset_contract_binds_every_original_bundle_file() {
        let f = Fixture::new();
        let p = f.project("sample");
        let bundle = p.join("canonical/assets/original");
        fs::create_dir_all(&bundle).unwrap();
        fs::write(
            bundle.join("asset.svg"),
            b"<svg>Original authored art</svg>",
        )
        .unwrap();
        let hash = file_hash(&bundle.join("asset.svg")).unwrap();
        let asset = json!({"assetId":"original","digest":hash,"mediaType":"image/svg+xml","alt":"Original art","role":"illustration"});
        let manifest = json!({"assetId":"original","artifactDigest":hash,"files":[{"path":"asset.svg","digest":hash,"byteSize":fs::metadata(bundle.join("asset.svg")).unwrap().len()}]});
        fs::write(
            bundle.join("manifest.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();
        assert_eq!(
            verify_asset_bundle(&p, &asset).unwrap()["files"][0]["sha256"],
            hash
        );
        fs::write(bundle.join("asset.svg"), b"changed authored artwork").unwrap();
        assert!(verify_asset_bundle(&p, &asset).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn junction_input_and_nonexistent_output_parent_cannot_escape() {
        use std::process::Command;
        let f = Fixture::new();
        let outside = Fixture::new();
        let p = f.project("sample");
        fs::write(outside.0.join("secret.bin"), b"secret").unwrap();
        let link = p.join("outside");
        let status = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside.0)
            .output()
            .unwrap();
        assert!(status.status.success());
        assert!(dispatch(
            &f.0,
            "native.asset.digest",
            &json!({"projectId":"sample","path":"outside/secret.bin"})
        )
        .unwrap()
        .is_err());
        fs::remove_dir(&link).unwrap();
        let qc = p.join("qc");
        assert!(Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&qc)
            .arg(&outside.0)
            .output()
            .unwrap()
            .status
            .success());
        assert!(dispatch(
            &f.0,
            "native.project.export",
            &json!({"projectId":"sample"})
        )
        .unwrap()
        .is_err());
        assert!(!outside.0.join("native-review").exists());
        fs::remove_dir(qc).unwrap();
    }
}
