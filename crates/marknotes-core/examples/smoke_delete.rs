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
    let base = env::temp_dir().join(format!("marknotes-smoke-delete-{}", ulid::Ulid::generate()));
    let vault_dir = base.join("Vault");
    let vault = Vault::open(&vault_dir)?;

    fs::create_dir_all(vault_dir.join("Scratch").join("Nested").join("Empty"))?;
    fs::create_dir_all(vault_dir.join("Keep"))?;
    fs::write(vault_dir.join("Scratch").join("Draft.md"), "# Draft\n")?;
    fs::write(vault_dir.join("Scratch/Nested/Notes.md"), "# Notes\n")?;
    fs::write(vault_dir.join("Keep/Home.md"), "# Home\n")?;
    vault.set_folder_color("Scratch", Some("#b5544c"))?;
    vault.set_folder_color("Scratch/Nested", Some("#3f6b8a"))?;
    vault.set_folder_color("Keep", Some("#4f6f52"))?;

    println!("=== BEFORE ===");
    for line in tree(&vault_dir) {
        println!("{line}");
    }

    assert!(vault.delete_folder("").is_err());
    assert!(vault.delete_folder("Marknotes Backups").is_err());
    vault.delete_folder("Scratch")?;

    println!("=== AFTER ===");
    for line in tree(&vault_dir) {
        println!("{line}");
    }

    assert!(!vault_dir.join("Scratch").exists());
    assert!(vault_dir.join("Keep/Home.md").is_file());
    let folders = vault.list_folders()?;
    assert_eq!(folders.len(), 1);
    assert_eq!(folders[0].path, "Keep");
    assert_eq!(folders[0].color.as_deref(), Some("#4f6f52"));
    let notes = vault.list_notes(None)?;
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].path, "Keep/Home.md");

    println!("=== SMOKE TEST PASSED ===");
    fs::remove_dir_all(base)?;
    Ok(())
}
