use crate::{error::Result, settings};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};
use walkdir::WalkDir;

const MAX_DEPTH: usize = 4;
const MAX_RESULTS: usize = 25;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultCandidate {
    pub path: String,
    pub name: String,
    pub note_count: usize,
    pub folder_count: usize,
    pub has_obsidian: bool,
}

struct ScanEntry {
    direct_notes: usize,
    has_obsidian: bool,
    subfolders: usize,
}

fn is_system_dir(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "windows"
            | "program files"
            | "program files (x86)"
            | "appdata"
            | "node_modules"
            | "marknotes backups"
            | "$recycle.bin"
            | "system volume information"
            | "recovery"
            | "perflogs"
    )
}

fn candidate_roots() -> Vec<(PathBuf, usize)> {
    let mut roots = Vec::new();
    let mut push = |path: PathBuf| {
        if path.is_dir() && !roots.iter().any(|(existing, _)| existing == &path) {
            roots.push((path, MAX_DEPTH));
        }
    };

    for dir in [
        dirs::document_dir(),
        dirs::desktop_dir(),
        dirs::download_dir(),
        dirs::home_dir(),
    ]
    .into_iter()
    .flatten()
    {
        push(dir);
    }

    if let Some(home) = dirs::home_dir() {
        if let Ok(entries) = fs::read_dir(&home) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.to_ascii_lowercase().starts_with("onedrive") && entry.path().is_dir() {
                    push(entry.path());
                }
            }
        }
    }

    // Windows root-level folders such as `C:\Obsidian Vault`.
    #[cfg(windows)]
    {
        for root in [
            std::env::var_os("SYSTEMDRIVE")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(r"C:\")),
            PathBuf::from(r"D:\"),
            PathBuf::from(r"E:\"),
        ] {
            if root.is_dir() && !roots.iter().any(|(existing, _)| existing == &root) {
                roots.push((root, 2));
            }
        }
    }

    // Android / Linux common storage locations.
    #[cfg(not(windows))]
    for candidate in ["/sdcard/Documents", "/sdcard/Download", "/storage/emulated/0/Documents"] {
        push(PathBuf::from(candidate));
    }

    roots
}

fn scan_root(root: &Path, max_depth: usize, entries: &mut HashMap<PathBuf, ScanEntry>) {
    for item in WalkDir::new(root)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if !entry.file_type().is_dir() {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            !name.starts_with('.') && !is_system_dir(&name)
        })
        .flatten()
    {
        let path = item.path();
        let record = entries.entry(path.to_path_buf()).or_insert(ScanEntry {
            direct_notes: 0,
            has_obsidian: false,
            subfolders: 0,
        });
        if item.file_type().is_dir() {
            if path.join(".obsidian").is_dir() {
                record.has_obsidian = true;
            }
            if item.depth() < max_depth {
                if let Ok(children) = fs::read_dir(path) {
                    record.subfolders += children
                        .flatten()
                        .filter(|child| child.path().is_dir())
                        .count();
                }
            }
        } else if item.file_type().is_file() {
            if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("canvas"))
            {
                record.direct_notes += 1;
            }
        }
    }
}

fn is_ancestor(ancestor: &Path, path: &Path) -> bool {
    path.starts_with(ancestor) && path != ancestor
}

/// Finds folders on this device that look like Markdown vaults.
pub fn find_vaults() -> Result<Vec<VaultCandidate>> {
    let mut entries = HashMap::<PathBuf, ScanEntry>::new();
    for (root, max_depth) in candidate_roots() {
        scan_root(&root, max_depth, &mut entries);
    }
    let remembered: HashSet<String> = settings::load()?.recent.into_iter().collect();

    let mut candidates: Vec<VaultCandidate> = entries
        .iter()
        .filter(|(_, entry)| entry.direct_notes > 0 || entry.has_obsidian)
        .map(|(path, entry)| {
            let mut note_count = entry.direct_notes;
            let mut folder_count = entry.subfolders;
            for (other_path, other) in &entries {
                if is_ancestor(path, other_path) {
                    note_count += other.direct_notes;
                    folder_count += other.subfolders;
                }
            }
            VaultCandidate {
                path: path.to_string_lossy().to_string(),
                name: path
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_else(|| path.to_string_lossy().to_string()),
                note_count,
                folder_count,
                has_obsidian: entry.has_obsidian,
            }
        })
        .collect();

    // Keep the top vault of each branch so a folder isn't listed alongside all its subfolders.
    candidates.retain(|candidate| {
        let path = Path::new(&candidate.path);
        !entries.keys().any(|other| {
            is_ancestor(other, path)
                && entries.get(other).is_some_and(|ancestor| {
                    ancestor.has_obsidian
                        || remembered.contains(&other.to_string_lossy().to_string())
                        || ancestor.direct_notes >= candidate.note_count
                })
        })
    });

    candidates.sort_by(|a, b| {
        b.has_obsidian
            .cmp(&a.has_obsidian)
            .then_with(|| b.note_count.cmp(&a.note_count))
            .then_with(|| a.path.cmp(&b.path))
    });
    candidates.truncate(MAX_RESULTS);
    Ok(candidates)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ulid::Ulid;

    #[test]
    fn ignores_system_dirs_and_counts_notes() {
        let base = std::env::temp_dir().join(format!("marknotes-discover-{}", Ulid::generate()));
        fs::create_dir_all(base.join("Vault").join("Projects").join("2026")).unwrap();
        fs::create_dir_all(base.join("Vault").join(".obsidian")).unwrap();
        fs::write(base.join("Vault").join("Home.md"), "# Home\n").unwrap();
        fs::write(base.join("Vault").join("Projects").join("2026").join("Plan.md"), "# Plan\n").unwrap();

        let mut entries = HashMap::new();
        scan_root(&base, MAX_DEPTH, &mut entries);
        let vault = base.join("Vault");
        assert!(entries.get(&vault).is_some_and(|entry| entry.has_obsidian));
        assert!(entries.contains_key(&vault.join("Projects").join("2026")));
        assert!(!entries.contains_key(&base.join("Vault").join(".obsidian")));

        fs::remove_dir_all(base).unwrap();
    }
}
