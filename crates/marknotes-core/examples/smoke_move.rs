use marknotes_core::Vault;
use std::{env, fs, path::PathBuf};

fn tree(root: &PathBuf) -> Vec<String> {
    let mut lines = Vec::new();
    fn walk(dir: &PathBuf, base: &PathBuf, lines: &mut Vec<String>) {
        let mut entries: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|entry| entry.path())
            .collect();
        entries.sort();
        for path in entries {
            let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                lines.push(format!("[dir]  {rel}/"));
                walk(&path, base, lines);
            } else {
                lines.push(format!("[file] {rel}"));
            }
        }
    }
    walk(root, root, &mut lines);
    lines
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let base = env::temp_dir().join(format!("marknotes-smoke-move-{}", ulid::Ulid::generate()));
    let vault_dir = base.join("Vault");
    let vault = Vault::open(&vault_dir)?;

    fs::create_dir_all(vault_dir.join("Work").join("2026").join("Empty Child"))?;
    fs::create_dir_all(vault_dir.join("Archive"))?;
    fs::write(vault_dir.join("Work").join("Plan.md"), "# Plan\n")?;
    fs::write(vault_dir.join("Work").join("2026").join("Notes.md"), "# Notes\n")?;
    vault.set_folder_color("Work", Some("#4f6f52"))?;
    vault.set_folder_color("Work/2026", Some("#3f6b8a"))?;

    println!("=== BEFORE ===");
    for line in tree(&vault_dir) {
        println!("{line}");
    }

    let result = vault.move_folder("Work", Some("Archive"))?;
    println!("=== MOVE RESULT ===");
    println!("from={} to={} notes={}", result.from, result.to, result.moved_notes);

    println!("=== AFTER ===");
    for line in tree(&vault_dir) {
        println!("{line}");
    }

    assert_eq!(result.to, "Archive/Work");
    assert_eq!(result.moved_notes, 2);
    let folders: Vec<String> = vault.list_folders()?.into_iter().map(|f| f.path).collect();
    let notes: Vec<String> = vault.list_notes(None)?.into_iter().map(|n| n.path).collect();
    assert!(folders.contains(&"Archive/Work".to_string()));
    assert!(folders.contains(&"Archive/Work/2026/Empty Child".to_string()));
    assert!(notes.contains(&"Archive/Work/Plan.md".to_string()));
    assert!(notes.contains(&"Archive/Work/2026/Notes.md".to_string()));
    let work_color = vault.list_folders()?.into_iter().find(|f| f.path == "Archive/Work").and_then(|f| f.color);
    assert_eq!(work_color.as_deref(), Some("#4f6f52"));
    assert!(vault.move_folder("Archive/Work", Some("Archive/Work/2026")).is_err());

    println!("=== SMOKE TEST PASSED ===");
    fs::remove_dir_all(base)?;
    Ok(())
}
