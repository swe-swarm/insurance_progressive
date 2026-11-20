use std::path::{Path, PathBuf};

pub const WORKSPACE_FILES: [&str; 8] = [
    "agent/account-context.md",
    "package.json",
    "packages/core/bin/a2swe.mjs",
    "packages/core/schemas/contracts.schema.json",
    "library/integrations/copilot/desktop.ts",
    "library/integrations/copilot/package.json",
    "apps/desktop/src-tauri/tauri.conf.json",
    "scripts/toolbox.ps1",
];

/// A checkout or extracted framework distribution has the same canonical layout.
/// Dependencies, private projects and Git metadata are not discovery requirements.
pub fn verified_workspace(candidate: &Path) -> Option<PathBuf> {
    let root = candidate.canonicalize().ok()?;
    (root.is_dir() && WORKSPACE_FILES.iter().all(|file| root.join(file).is_file())).then_some(root)
}

/// Search only explicitly registered roots and ancestors of known launch locations.
/// There is no filesystem-wide scan, download or build-machine fallback here.
pub fn discover_workspace(
    registered: Option<&Path>,
    launch_locations: &[PathBuf],
    developer_root: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(root) = registered.and_then(verified_workspace) {
        return Some(root);
    }
    for location in launch_locations {
        for ancestor in location.ancestors() {
            if let Some(root) = verified_workspace(ancestor) {
                return Some(root);
            }
        }
    }
    developer_root.and_then(verified_workspace)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::temp_dir()
                .join(format!("a2swe-workspace-{}-{stamp}", std::process::id()));
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }
        fn checkout(&self, name: &str) -> PathBuf {
            let root = self.0.join(name);
            for file in WORKSPACE_FILES {
                let target = root.join(file);
                fs::create_dir_all(target.parent().unwrap()).unwrap();
                fs::write(target, "fixture").unwrap();
            }
            root
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            assert!(self.0.starts_with(std::env::temp_dir()));
            assert!(self
                .0
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("a2swe-workspace-"));
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn registered_source_distribution_wins_without_build_machine_or_cwd() {
        let f = Fixture::new();
        let installed_source = f.checkout("Extracted Source With Spaces");
        let other = f.checkout("other");
        assert_eq!(
            discover_workspace(Some(&installed_source), &[other], None),
            installed_source.canonicalize().ok()
        );
    }

    #[test]
    fn a_relocated_checkout_is_found_from_its_launch_ancestor() {
        let f = Fixture::new();
        let old = f.checkout("old");
        let relocated = f.0.join("relocated");
        fs::rename(&old, &relocated).unwrap();
        let nested = relocated.join("projects/customer/review");
        fs::create_dir_all(&nested).unwrap();
        assert_eq!(
            discover_workspace(Some(&old), &[nested], None),
            relocated.canonicalize().ok()
        );
    }

    #[test]
    fn incomplete_and_unrelated_directories_are_never_selected() {
        let f = Fixture::new();
        let incomplete = f.0.join("not-a-workspace");
        fs::create_dir_all(incomplete.join("library/integrations/copilot")).unwrap();
        fs::write(
            incomplete.join("library/integrations/copilot/desktop.ts"),
            "fixture",
        )
        .unwrap();
        assert!(verified_workspace(&incomplete).is_none());
        assert!(discover_workspace(Some(&incomplete), &[incomplete.clone()], None).is_none());
    }
}
