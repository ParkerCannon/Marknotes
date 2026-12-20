# Architecture

Marknotes is a Tauri 2 app with a shared Rust core and a responsive React UI.

- `crates/marknotes-core` owns vault operations, parsing, indexing, query execution, and mutation logic.
- `src-tauri` exposes narrow commands to the UI. The UI never reads or writes vault files directly.
- `src/` is the React/CodeMirror UI. It has adaptive desktop and phone layouts but shares one codebase.
- SQLite indexes live in app data and are disposable. The vault folder remains the source of truth.

Design constraints:

- Local-first and offline-first.
- Plain `.md` files as the source of truth.
- Mobile parity from the beginning (Windows + Android initially).
- No plugin system in v1; structured views are built in.
- Extensions to Markdown are documented and degrade gracefully.

Current milestone: M1 — plain notes on desktop and phone.
