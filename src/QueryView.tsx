import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { QueryResult, SavedQuery } from './types';

interface QueryViewProps {
  root: string;
  onOpenNote: (path: string) => void;
  onStatus: (status: string) => void;
}

const STARTER_QUERY = `{
  "version": 1,
  "name": "Active notes",
  "where": { "status": "active" },
  "sort": [{ "field": "modified", "direction": "desc" }],
  "columns": ["title", "status", "tags", "modified"],
  "limit": 50
}`;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function QueryView({ root, onOpenNote, onStatus }: QueryViewProps) {
  const [saved, setSaved] = useState<SavedQuery[]>([]);
  const [activePath, setActivePath] = useState('');
  const [text, setText] = useState(STARTER_QUERY);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const requestId = useRef(0);

  const execute = useCallback(
    async (source: string) => {
      const id = requestId.current + 1;
      requestId.current = id;
      setRunning(true);
      setError(null);
      try {
        const data = await api.runQuery(root, source);
        if (id !== requestId.current) return;
        setResult(data);
        onStatus(`${data.total} ${data.total === 1 ? 'result' : 'results'}`);
      } catch (cause) {
        if (id !== requestId.current) return;
        const text = message(cause);
        setError(text);
        setResult(null);
        onStatus(`Query failed: ${text}`);
      } finally {
        if (id === requestId.current) setRunning(false);
      }
    },
    [onStatus, root],
  );

  const refreshSaved = useCallback(async () => {
    const items = await api.savedQueries(root);
    setSaved(items);
    return items;
  }, [root]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const items = await refreshSaved();
        if (cancelled) return;
        if (items[0]) {
          const source = JSON.stringify(items[0].query, null, 2);
          setActivePath(items[0].path);
          setText(source);
          await execute(source);
        } else {
          await execute(STARTER_QUERY);
        }
      } catch (cause) {
        if (!cancelled) onStatus(`Could not load queries: ${message(cause)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [execute, onStatus, refreshSaved]);

  const selectSaved = (path: string) => {
    const item = saved.find((query) => query.path === path);
    if (!item) return;
    const source = JSON.stringify(item.query, null, 2);
    setActivePath(path);
    setText(source);
    void execute(source);
  };

  const saveQuery = async () => {
    let parsed: Record<string, unknown>;
    try {
      const value = JSON.parse(text) as Record<string, unknown>;
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Query must be a JSON object');
      }
      parsed = value;
    } catch (cause) {
      const text = message(cause);
      setError(text);
      onStatus(`Could not save query: ${text}`);
      return;
    }

    const name = window.prompt('Query name', typeof parsed.name === 'string' ? parsed.name : 'Saved query');
    if (name === null) return;
    const source = JSON.stringify({ ...parsed, name }, null, 2);
    const content = `# ${name}\n\n` + '```marknotes-query\n' + source + '\n```\n';
    try {
      const note = await api.createNote(root, null, name);
      await api.writeNote(root, note.meta.path, content, note.meta.hash);
      const items = await refreshSaved();
      const created = items.find((item) => item.path === note.meta.path);
      if (created) {
        setActivePath(created.path);
        setText(JSON.stringify(created.query, null, 2));
      } else {
        setText(source);
      }
      setStatus(`Query saved as ${note.meta.path}`);
    } catch (cause) {
      onStatus(`Could not save query: ${message(cause)}`);
    }
  };

  const setStatus = (status: string) => onStatus(status);

  return (
    <div className="query-view">
      <div className="view-toolbar">
        <select
          className="query-select"
          value={activePath}
          onChange={(event) => selectSaved(event.target.value)}
          aria-label="Saved query"
        >
          <option value="">New query</option>
          {saved.map((query) => (
            <option key={query.path} value={query.path}>
              {query.name}
            </option>
          ))}
        </select>
        <button className="button primary" onClick={() => void execute(text)} disabled={running}>
          {running ? 'Running…' : 'Run'}
        </button>
        <button className="button subtle" onClick={() => void refreshSaved().catch((cause) => setStatus(`Could not refresh queries: ${message(cause)}`))}>
          Refresh
        </button>
        <button className="button subtle" onClick={() => void saveQuery()}>
          Save query
        </button>
        <span className="toolbar-note">MQL v1 · filter with fields and $operators</span>
      </div>

      <div className="query-body">
        <section className="query-editor">
          <div className="query-section-head">
            <strong>Query</strong>
            <span>JSON · MQL v1</span>
          </div>
          <textarea
            className="mql-editor"
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            aria-label="Marknotes query JSON"
          />
          {error && <div className="query-error">{error}</div>}
          <div className="query-help">
            Available fields: <code>title</code>, <code>path</code>, <code>tags</code>,
            <code>modified</code>, <code>links</code>, <code>content</code>, and any frontmatter key.
            Operators: <code>$contains</code>, <code>$eq</code>, <code>$in</code>,
            <code>$exists</code>, and comparison operators.
          </div>
        </section>

        <section className="query-results">
          <div className="query-section-head">
            <strong>Results</strong>
            <span>
              {result
                ? `${result.rows.length} shown${result.truncated ? ` of ${result.total}` : ''}`
                : 'Not run yet'}
            </span>
          </div>
          {result && result.rows.length > 0 ? (
            <div className="query-table-wrap">
              <table className="query-table">
                <thead>
                  <tr>
                    {result.columns.map((column) => (
                      <th key={column}>{column}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row) => (
                    <tr key={row.path} onClick={() => onOpenNote(row.path)} title={`Open ${row.path}`}>
                      {row.cells.map((cell, index) => (
                        <td key={`${cell.field}-${index}`}>{cell.value}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="query-placeholder">
              {result ? 'No notes match this query.' : 'Run a query to see matching notes.'}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
