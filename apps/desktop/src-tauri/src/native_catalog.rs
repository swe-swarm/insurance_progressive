use serde_json::{json, Value};
use std::sync::OnceLock;

pub fn catalog() -> Value {
    static CATALOG: OnceLock<Value> = OnceLock::new();
    CATALOG.get_or_init(||{
        let mut catalog:Value=serde_json::from_str(include_str!("tool-catalog.json")).expect("validated build-time tool catalog");
        let tools=catalog["tools"].as_array_mut().expect("tool schemas");
        for (name,description) in [
            ("native.workspace.status","Inspect the native runtime and workspace project inventory."),
            ("native.project.inspect","Read the selected project's canonical inputs and artifact state."),
            ("native.project.verify","Verify canonical digest bindings and local asset bytes."),
            ("native.project.review","Inspect deliverables available for the selected project."),
            ("native.project.export","Export a verified project review to Markdown, HTML and JSON."),
            ("native.project.produce","Build all eight presentation formats from the project's canonical inputs with the Windows production worker."),
            ("native.asset.digest","Hash a project-relative file and optionally compare it to an expected SHA-256.")
        ]{
            let mut schema=json!({"type":"object","additionalProperties":false,"properties":{},"required":[]});
            if name!="native.workspace.status" {
                schema["required"]=json!(["projectId"]);
                schema["properties"]["projectId"]=json!({"type":"string"});
            }
            if name=="native.asset.digest"{
                schema["required"]=json!(["projectId","path"]);
                schema["properties"]["path"]=json!({"type":"string"});
                schema["properties"]["sha256"]=json!({"type":"string","pattern":"^[a-f0-9]{64}$"});
            }
            tools.push(json!({"name":name,"description":description,"inputSchema":schema}));
        }
        catalog["source"]=json!("a2swe embedded desktop and native tool schemas");
        catalog
    }).clone()
}
