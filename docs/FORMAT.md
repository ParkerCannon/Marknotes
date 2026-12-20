# Marknotes format (v0 draft)

A Marknotes vault is a folder of plain files. The Markdown file is the source of truth; indexes, caches, and backup metadata are derived and can be rebuilt.

## Notes

- Notes are UTF-8 `.md` files.
- YAML frontmatter holds properties. Unknown keys must be preserved.
- The only system property is `id`, a ULID used for stable note identity. It is hidden in the property UI by default.
- `title` is optional. If absent, the first H1 is used; if that is absent, the filename is used.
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

Backups are stored outside the vault. Daily snapshots are encrypted archives (`tar.zst.age`). Continuous backups, when enabled, append encrypted incremental batches that are replayed over the latest full snapshot.
