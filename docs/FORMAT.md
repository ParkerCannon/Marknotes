# Marknotes format (v0 draft)

A Marknotes vault is a folder of plain files. The Markdown file is the source of truth; indexes, caches, and backup metadata are derived and can be rebuilt.

## Vault folders

- Every non-hidden folder in the vault is listed, including empty folders and folders nested at any depth, and is shown in the sidebar as a collapsible folder.
- Hidden dot-folders (names starting with `.`, such as `.obsidian`, `.git`, and `.trash`) and `Marknotes Backups` are skipped for both notes and folders.
- Folder and note paths are vault-relative and use `/` separators.
- The `open_vault` command accepts normal folder paths as well as Windows Explorer `search-ms:` links; its `crumb=location:` value is percent-decoded and normalized to the underlying folder path (for example, `C:\Obsidian Vault`).
- A vault-root `marknotes.json` stores optional folder colors as `folderColors` keyed by vault-relative folder path (`{ "folderColors": { "Projects": "#4f6f52" } }`). It is a plain non-hidden file so it travels with plain vault copies and encrypted backups. Moving a folder remaps its color keys automatically.

## Notes

- Notes are UTF-8 `.md` files.
- YAML frontmatter holds properties. Unknown keys must be preserved.
- The only system property is `id`, a ULID used for stable note identity. It is hidden in the property UI by default.
- `title` is optional. If absent, the first H1 is used; if that is absent, the filename is used.
- `color` is optional. It stores a graph color as `#rrggbb` (3-digit hex is also accepted and normalized). Invalid values are ignored; unknown frontmatter keys are preserved.
- Tags may be declared in frontmatter (`tags: [idea, project]`) or inline (`#tag`). Nested tags use `/`.

## Markdown dialect (v0)

- CommonMark + GFM tables, task lists, autolinks, and strikethrough.
- Wikilinks: `[[Note]]`, `[[Note#Heading]]`, `[[Note|Alias]]`.
- Embeds: `![[Note]]`.
- Callouts: `> [!note]`.
- Query blocks: fenced code blocks tagged `marknotes-query`, containing MQL v1 JSON.

Every extension degrades to readable text or a code block in other editors.

## Queries (MQL v1)

A query is JSON inside a `marknotes-query` fenced block, or the same JSON entered directly in the Query view. Queries saved inside notes appear automatically in the Query view.

```markdown
```marknotes-query
{
  "version": 1,
  "name": "Active ideas",
  "where": {
    "tags": { "$contains": "idea" },
    "status": "active"
  },
  "sort": [{ "field": "modified", "direction": "desc" }],
  "columns": ["title", "status", "tags", "modified"],
  "limit": 50
}
```
```

Fields include `title`, `path`, `tags`, `modified`, `links`, `content`, and any frontmatter key. Frontmatter keys can also be addressed as `frontmatter.<key>`. Logical keys `$and`, `$or`, and `$not` combine conditions. Value operators include `$eq`, `$ne`, `$contains`, `$startsWith`, `$endsWith`, `$in`, `$exists`, `$gt`, `$gte`, `$lt`, and `$lte`.

## Canvas

Canvas files use JSON Canvas 1.0 (`.canvas`). New text cards are backed by `.md` note files referenced as `file` nodes; the canvas stores layout, groups, and edges. Unknown JSON fields are preserved.

## Backups

Backups are stored outside the vault in a folder chosen by the user. Settings live in app data at `Marknotes/backup.json` and include an age x25519 recipient and identity. The recipient encrypts identity-mode archives; the identity is required to decrypt them, so keep a copy in a separate secure place if another device must restore them. Passphrase-mode archives use age scrypt; the passphrase is never written to disk and must be entered on any device that restores them.

- The default backup kind is **plain**: a readable mirror of the vault under `<backup folder>/Marknotes Vault` with the full folder structure, including empty folders and `marknotes.json`, updated daily or continuously after edits. No key or passphrase is required. Replaced and removed files are kept under `<backup folder>/Marknotes History/<YYYY-MM-DD>`, for the 30 most recent days with changes; the first version replaced each day is the one kept.
- Encrypted **archives** are optional (`backupKind: "encrypted"`). Daily snapshots are named `marknotes-snapshot-*.tar.zst.age` and contain the full vault, including empty folders. At most one is created per local day.
- Continuous mode adds `marknotes-batch-*.tar.zst.age` files containing only files whose SHA-256 hash changed since the last backup, newly added or removed empty folders, and a `.marknotes-batch.json` deletion manifest.
- Archives are a tar stream compressed with zstd and encrypted with age (x25519 recipient or scrypt passphrase). They are opaque without the corresponding key.
- Restore requires an empty target folder, decrypts one archive, unpacks it, and applies any deletion manifest inside it. **Restore latest** finds the newest snapshot, replays all later batches by timestamp in order, and rebuilds the hash/folder baseline for the restored vault.
- Dotfiles and the backup folder itself are excluded from archives.

A plain portable copy of the vault (notes, `.canvas` files, and empty folders) can also be exported to an empty folder without encryption. `Marknotes/vaults.json` in app data remembers the last opened vault and a short list of recent vaults.

## Local assistant

Local assistant settings are stored in app data at `Marknotes/local-ai.json`, not in the vault. The file is JSON with `enabled`, `provider` (`ollama` or `llamaCpp`), `endpoint`, and `model`. Defaults are disabled, provider `ollama`, endpoint `http://127.0.0.1:11434`, and an empty model.

- Endpoints must be `http://localhost`, `http://127.0.0.1`, or `http://[::1]`, optionally with a port. Paths, query strings, fragments, credentials, HTTPS, and non-loopback hosts are rejected.
- On Windows, `localhost` may resolve to IPv6; prefer `127.0.0.1` if a runtime only listens on IPv4.
- Ollama is probed with `GET /api/tags` and completed with `POST /api/generate` (`stream: false`). llama.cpp server is probed with `GET /v1/models` and completed with `POST /v1/chat/completions` (`stream: false`).
- The assisted features require at least 8 GB RAM and 4 CPU cores. When a note is attached as context, the prompt is framed as `Note context:` followed by the note body and a `Request:` section.
- Responses are shown in the Assistant tab and are never written back into notes automatically.
