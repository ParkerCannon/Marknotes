# Architecture

Marknotes is a Tauri 2 app with a shared Rust core and a responsive React UI.

- `crates/marknotes-core` owns vault operations, parsing, link extraction, query execution, encrypted backups, and mutation logic.
- `src-tauri` exposes narrow commands to the UI. The UI never reads or writes vault files directly.
- `src/` is the React/CodeMirror UI. It has adaptive desktop and phone layouts but shares one codebase.
- SQLite indexes live in app data and are disposable. The vault folder remains the source of truth.

Design constraints:

- Local-first and offline-first.
- Plain `.md` files as the source of truth.
- Mobile parity from the beginning (Windows + Android initially).
- No plugin system in v1; structured views are built in.
- Extensions to Markdown are documented and degrade gracefully.

Current milestone: M4 — plain notes, graph, canvas, queries, and encrypted folder backups on desktop.

Backup settings and the age identity live in app data, not in the vault. Backup archives are written to a user-chosen folder outside the vault; the folder can be synced by an unrelated cloud client, but Marknotes never requires that client.
