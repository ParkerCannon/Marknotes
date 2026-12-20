# Marknotes

A local-first Markdown thinking space with notes, graph, and canvas views.

> Status: early development. The Windows app includes plain notes, a link graph, and JSON Canvas boards. Android, structured queries, encrypted backups, and local AI are planned.

## Why Marknotes

- Plain `.md` files in a folder you own.
- Notes, wikilink graph, and note-backed canvas cards.
- Built-in properties, queries, and structured views.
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

## License

MIT. See [LICENSE](./LICENSE).
