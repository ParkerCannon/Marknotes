# Marknotes

A local-first Markdown thinking space with notes, graph, and canvas views.

> Status: early development. The Windows app includes plain notes, a link graph, JSON Canvas boards, MQL queries, and encrypted folder backups. Android and local AI are planned.

## Why Marknotes

- Plain `.md` files in a folder you own.
- Notes, wikilink graph, and note-backed canvas cards.
- Built-in MQL queries saved as ordinary Markdown notes.
- Designed for desktop and phone from the start.
- No accounts, telemetry, or required cloud service.
- Optional encrypted backups to a cloud-synced folder.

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

## License

MIT. See [LICENSE](./LICENSE).
