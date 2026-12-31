# Architecture

Marknotes is a Tauri 2 app with a shared Rust core and a responsive React UI.

- `crates/marknotes-core` owns vault operations, parsing, link extraction, query execution, encrypted backups, local assistant protocol handling, and mutation logic.
- `src-tauri` exposes narrow commands to the UI. The UI never reads or writes vault files directly.
- `src/` is the React/CodeMirror UI. It has adaptive desktop and phone layouts but shares one codebase.
- SQLite indexes live in app data and are disposable. The vault folder remains the source of truth.

Design constraints:

- Local-first and offline-first.
- Plain `.md` files as the source of truth.
- Mobile parity from the beginning (Windows + Android initially).
- No plugin system in v1; structured views are built in.
- Extensions to Markdown are documented and degrade gracefully.

Current milestone: M6 — plain notes, graph, canvas, queries, encrypted folder backups, an optional local assistant, and signed GitHub Releases updates on desktop.

The Tauri updater and process plugins live in `src-tauri`; the top-bar update control is `src/UpdateButton.tsx` backed by `src/useUpdater.ts`, while `src/UpdateStatus.tsx` mirrors update state read-only in the status bar. Release builds are produced by `.github/workflows/release.yml` using `tauri-action` with a signing key supplied through GitHub secrets, and `latest.json` is published as a release asset so installed apps can check `releases/latest/download/latest.json`. See `docs/UPDATES.md`.

`Vault::list_folders` returns every visible vault folder, including empty and nested folders, using the same hidden-folder and backup-folder ignore rules as notes. `src/FolderTree.tsx` builds the collapsible sidebar tree from those folders plus the note list, and supports dragging folders/notes into other folders or the vault root plus a **Move to…** menu. `Vault::move_folder` remaps folder color keys in vault-root `marknotes.json`; `Vault::consolidate_sources` copies multiple external folders into named subfolders of the main vault. `open_vault` normalizes Windows Explorer `search-ms:` links to the vault's filesystem folder before opening it. `Vault::graph` produces note and folder nodes with `link`, `contains`, and `sibling` edges; optional `color` frontmatter on a note and `marknotes.json` folder colors set `NoteMeta.color`, `FolderMeta.color`, and graph node fills.

`src/TabWorkspace.tsx` and `src/NoteTab.tsx` manage panes, pinned Graph tab, note tabs (each owning its own debounced save state), split resizing, and drag-and-drop tabs. `Marknotes/workspaces.json` persists open tabs and pane layout per vault; `Marknotes/vaults.json` persists the last and recent vault paths. Backups default to a readable plain mirror (`backupKind: "plain"`); encrypted age archives remain optional under advanced settings.

Backup settings and the age identity live in app data, not in the vault. Backup archives are written to a user-chosen folder outside the vault; the folder can be synced by an unrelated cloud client, but Marknotes never requires that client. Passphrases are held only in memory (`BackupPassphrase` state in `src-tauri`) for automatic backups and are never serialized. `Vault::export_to` copies visible files and folders (including empty folders) into an empty destination for a plain portable vault, and `Marknotes/vaults.json` persists the last and recent vault paths.

The local assistant is a desktop-side bridge to user-installed Ollama (`/api/tags`, `/api/generate`) or llama.cpp (`/v1/models`, `/v1/chat/completions`) runtimes. It never downloads or bundles models, refuses non-loopback endpoints, and is gated on at least 8 GB RAM and 4 CPU cores. Assistant settings live in `Marknotes/local-ai.json` in app data; note text is only included in a request when the user attaches the current note. Android builds and a real-runtime test on the target device are still pending.
