# Marknotes

A local-first Markdown thinking space with notes, graph, and canvas views.

> Status: early development. The Windows app includes plain notes, a link graph, JSON Canvas boards, MQL queries, encrypted folder backups, and an optional local assistant. Android is planned.

## Why Marknotes

- Plain `.md` files in a folder you own.
- Notes, wikilink graph, and note-backed canvas cards.
- Built-in MQL queries saved as ordinary Markdown notes.
- Designed for desktop and phone from the start.
- No accounts, telemetry, or required cloud service.
- Optional encrypted backups to a cloud-synced folder.
- Optional local assistant that talks only to loopback (`localhost`) Ollama or llama.cpp runtimes.

## Development

Prerequisites:

- Node.js 20+
- Rust 1.92+
- Tauri 2 prerequisites for your platform (<https://v2.tauri.app/start/prerequisites/>)

Run the desktop app:

```bash
npm install
npm run tauri:dev
```

Build:

```bash
npm run tauri:build
```

Check both UI and Rust:

```bash
npm run check
```

A default vault is created at `Documents\Marknotes` on Windows. You can open any other folder from the app.

Open the **Backup** tab to choose an external folder and enable encrypted backups. A daily snapshot is created on startup; continuous mode also writes small encrypted batches after note changes. Keep the recovery key somewhere safe if you want to restore on another device.

Open the **Assistant** tab to use an optional local model. Marknotes does not bundle or download models: install Ollama or a llama.cpp server separately and select one of its models. The assistant stays unavailable on devices with less than 8 GB RAM or fewer than 4 CPU cores, accepts only loopback endpoints (`http://localhost`, `http://127.0.0.1`, or `http://[::1]`), and never sends note text to a remote host. Settings are stored in `Marknotes/local-ai.json` under the OS app-data directory.

## License

MIT. See [LICENSE](./LICENSE).
