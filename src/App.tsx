import { useCallback, useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api } from './api';
import AssistantView from './AssistantView';
import BackupView from './BackupView';
import CanvasView from './CanvasView';
import Editor from './Editor';
import GraphView from './GraphView';
import Preview from './Preview';
import QueryView from './QueryView';
import UpdateButton from './UpdateButton';
import UpdateStatus from './UpdateStatus';
import { useUpdater } from './useUpdater';
import { applyTheme, preferredTheme, rememberTheme, storedTheme, type Theme } from './theme';
import type { Note, NoteMeta, VaultInfo } from './types';

const SAVE_DELAY_MS = 650;

function SunIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5 8.5 8.5 0 1 0 20.5 14.5z" />
    </svg>
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatModified(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export default function App() {
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [notes, setNotes] = useState<NoteMeta[]>([]);
  const [allNotes, setAllNotes] = useState<NoteMeta[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [pendingHeading, setPendingHeading] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('Starting…');
  const [preview, setPreview] = useState(false);
  const [view, setView] = useState<'notes' | 'graph' | 'canvas' | 'query' | 'backup' | 'assistant'>('notes');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const [theme, setTheme] = useState<Theme>(() => preferredTheme());
  const updater = useUpdater();

  const vaultRef = useRef<VaultInfo | null>(null);
  const activePathRef = useRef<string | null>(null);
  const pending = useRef<Record<string, string>>({});
  const timers = useRef<Record<string, number>>({});
  const backupQueue = useRef<Promise<void>>(Promise.resolve());

  const autoBackup = useCallback((kind: 'daily' | 'continuous') => {
    const run = async () => {
      const root = vaultRef.current?.path;
      if (!root) return;
      try {
        const settings = await api.backupSettings();
        if (!settings.enabled) return;
        if (kind === 'continuous' && settings.mode !== 'continuous') return;
        await api.backupNow(root, kind);
      } catch (error) {
        setStatus(`Auto backup failed: ${message(error)}`);
      }
    };
    backupQueue.current = backupQueue.current.then(run, run);
  }, []);

  const save = useCallback(async (path: string, content: string) => {
    const root = vaultRef.current?.path;
    if (!root) return;
    try {
      setStatus('Saving…');
      const meta = await api.writeNote(root, path, content);
      setNotes((current) => current.map((item) => (item.path === path ? meta : item)));
      setAllNotes((current) => current.map((item) => (item.path === path ? meta : item)));
      if (activePathRef.current === path) {
        setNote((current) => (current ? { ...current, meta, content } : current));
      }
      setStatus(`Saved ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date())}`);
      autoBackup('continuous');
    } catch (error) {
      setStatus(`Save failed: ${message(error)}`);
    }
  }, [autoBackup]);

  const flush = useCallback(
    (path: string, content: string) => {
      if (timers.current[path]) {
        window.clearTimeout(timers.current[path]);
        delete timers.current[path];
      }
      delete pending.current[path];
      return save(path, content);
    },
    [save],
  );

  const queueSave = useCallback(
    (path: string, content: string) => {
      pending.current[path] = content;
      if (timers.current[path]) window.clearTimeout(timers.current[path]);
      timers.current[path] = window.setTimeout(() => {
        const value = pending.current[path];
        delete pending.current[path];
        delete timers.current[path];
        if (value !== undefined) void save(path, value);
      }, SAVE_DELAY_MS);
    },
    [save],
  );

  const flushAll = useCallback(() => {
    for (const [path, content] of Object.entries(pending.current)) flush(path, content);
  }, [flush]);

  const refreshNotes = useCallback(async (root: string, search = '') => {
    const all = await api.listNotes(root, '');
    setAllNotes(all);
    const items = search ? await api.listNotes(root, search) : all;
    setNotes(items);
    setVault((current) => (current ? { ...current, noteCount: all.length } : current));
    return items;
  }, []);

  const loadNote = useCallback(async (path: string, root?: string, heading?: string | null) => {
    const vaultPath = root ?? vaultRef.current?.path;
    if (!vaultPath) return;
    try {
      const loaded = await api.readNote(vaultPath, path);
      activePathRef.current = path;
      setNote(loaded);
      setPendingHeading(heading ?? null);
      setView('notes');
      setSidebarOpen(false);
      setStatus('Ready');
    } catch (error) {
      setStatus(`Could not open note: ${message(error)}`);
    }
  }, []);

  const activateVault = useCallback(
    async (info: VaultInfo) => {
      vaultRef.current = info;
      setVault(info);
      setQuery('');
      setNote(null);
      activePathRef.current = null;
      const items = await refreshNotes(info.path, '');
      setVault({ ...info, noteCount: items.length });
      if (items[0]) await loadNote(items[0].path, info.path);
      setStatus(`Opened ${info.name}`);
      autoBackup('daily');
    },
    [autoBackup, loadNote, refreshNotes],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await api.ensureDefaultVault();
        if (!cancelled) await activateVault(info);
      } catch (error) {
        if (!cancelled) setStatus(`Startup failed: ${message(error)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activateVault]);

  useEffect(() => {
    const root = vaultRef.current?.path;
    if (!root) return;
    const timer = window.setTimeout(() => {
      const request = query
        ? api.listNotes(root, query).then((items) => setNotes(items))
        : api.listNotes(root, '').then((items) => {
            setNotes(items);
            setAllNotes(items);
            setVault((current) => (current ? { ...current, noteCount: items.length } : current));
          });
      void request.catch((error) => setStatus(`Search failed: ${message(error)}`));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    return () => {
      for (const timer of Object.values(timers.current)) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      if (!storedTheme()) setTheme(event.matches ? 'dark' : 'light');
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    rememberTheme(next);
    setTheme(next);
  }, [theme]);

  const openFolder = useCallback(async () => {
    try {
      flushAll();
      const selected = await open({ directory: true, multiple: false, title: 'Open Marknotes vault' });
      if (typeof selected !== 'string') return;
      const info = await api.openVault(selected);
      await activateVault(info);
    } catch (error) {
      setStatus(`Could not open folder: ${message(error)}`);
    }
  }, [activateVault, flushAll]);

  const newNote = useCallback(async () => {
    const root = vaultRef.current?.path;
    if (!root) return;
    const title = window.prompt('Note title', 'Untitled note');
    if (title === null) return;
    try {
      const created = await api.createNote(root, null, title);
      await refreshNotes(root, query);
      await loadNote(created.meta.path, root);
      setFocusToken((token) => token + 1);
      setStatus('Note created');
      autoBackup('continuous');
    } catch (error) {
      setStatus(`Could not create note: ${message(error)}`);
    }
  }, [autoBackup, loadNote, query, refreshNotes]);

  const renameCurrent = useCallback(async () => {
    const root = vaultRef.current?.path;
    const path = activePathRef.current;
    if (!root || !path) return;
    const next = window.prompt('New note path (relative to vault)', path);
    if (next === null || next === path) return;
    try {
      if (pending.current[path]) flush(path, pending.current[path]);
      const meta = await api.renameNote(root, path, next);
      activePathRef.current = next;
      setNote((current) => (current ? { ...current, meta } : current));
      await refreshNotes(root, query);
      setStatus(`Renamed to ${next}`);
      autoBackup('continuous');
    } catch (error) {
      setStatus(`Rename failed: ${message(error)}`);
    }
  }, [autoBackup, flush, query, refreshNotes]);

  const deleteCurrent = useCallback(async () => {
    const root = vaultRef.current?.path;
    const path = activePathRef.current;
    if (!root || !path) return;
    if (!window.confirm(`Delete ${path}? This cannot be undone in Marknotes.`)) return;
    try {
      if (pending.current[path]) await flush(path, pending.current[path]);
      await api.deleteNote(root, path);
      activePathRef.current = null;
      setNote(null);
      const items = await refreshNotes(root, query);
      if (items[0]) await loadNote(items[0].path, root);
      setStatus('Note deleted');
      autoBackup('continuous');
    } catch (error) {
      setStatus(`Delete failed: ${message(error)}`);
    }
  }, [autoBackup, flush, loadNote, query, refreshNotes]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        const path = activePathRef.current;
        if (path && pending.current[path] !== undefined) flush(path, pending.current[path]);
        else setStatus('All changes saved');
      } else if (key === 'n') {
        event.preventDefault();
        void newNote();
      } else if (key === 'o') {
        event.preventDefault();
        void openFolder();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [flush, newNote, openFolder]);

  const activePath = note?.meta.path ?? null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <button
          className="icon-button mobile-only"
          onClick={() => setSidebarOpen((open) => !open)}
          aria-label="Toggle note list"
        >
          ☰
        </button>
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <strong>Marknotes</strong>
            <small>{vault?.name ?? 'No vault'}</small>
          </div>
        </div>
        <div className="segmented view-switcher" role="tablist" aria-label="View">
          <button
            role="tab"
            aria-selected={view === 'notes'}
            className={view === 'notes' ? 'is-active' : ''}
            onClick={() => setView('notes')}
          >
            Notes
          </button>
          <button
            role="tab"
            aria-selected={view === 'graph'}
            className={view === 'graph' ? 'is-active' : ''}
            onClick={() => setView('graph')}
          >
            Graph
          </button>
          <button
            role="tab"
            aria-selected={view === 'canvas'}
            className={view === 'canvas' ? 'is-active' : ''}
            onClick={() => setView('canvas')}
          >
            Canvas
          </button>
          <button
            role="tab"
            aria-selected={view === 'query'}
            className={view === 'query' ? 'is-active' : ''}
            onClick={() => setView('query')}
          >
            Query
          </button>
          <button
            role="tab"
            aria-selected={view === 'backup'}
            className={view === 'backup' ? 'is-active' : ''}
            onClick={() => setView('backup')}
          >
            Backup
          </button>
          <button
            role="tab"
            aria-selected={view === 'assistant'}
            className={view === 'assistant' ? 'is-active' : ''}
            onClick={() => setView('assistant')}
          >
            Assistant
          </button>
        </div>
        <div className="top-actions">
          <UpdateButton
            version={updater.version}
            phase={updater.phase}
            onCheck={updater.checkNow}
            onInstall={updater.install}
            onRetry={updater.retry}
          />
          <button
            className="icon-button theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>
          <button className="button subtle" onClick={() => void openFolder()}>
            Open folder
          </button>
          {view === 'notes' && (
            <button className="button subtle" onClick={() => setPreview((value) => !value)}>
              {preview ? 'Source' : 'Preview'}
            </button>
          )}
          <button className="button primary" onClick={() => void newNote()}>
            New note
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className={`sidebar ${sidebarOpen ? 'is-open' : ''}`}>
          <div className="sidebar-head">
            <input
              className="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search notes…"
              aria-label="Search notes"
            />
          </div>
          <div className="note-list">
            {notes.length === 0 ? (
              <p className="empty-list">
                {query ? 'No notes match your search.' : 'No notes yet. Create one to get started.'}
              </p>
            ) : (
              notes.map((item) => (
                <button
                  key={item.path}
                  className={`note-row ${item.path === activePath ? 'is-active' : ''}`}
                  onClick={() => void loadNote(item.path)}
                >
                  <span className="note-row-title">{item.title}</span>
                  <span className="note-row-meta">
                    {item.path} · {formatModified(item.modified)}
                  </span>
                  {item.tags.length > 0 && (
                    <span className="note-row-tags">
                      {item.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="tag-chip">#{tag}</span>
                      ))}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
          <div className="sidebar-footer" title={vault?.path ?? ''}>
            {vault?.path ?? 'No vault selected'}
          </div>
        </aside>

        {sidebarOpen && (
          <button className="sidebar-scrim" aria-label="Close note list" onClick={() => setSidebarOpen(false)} />
        )}

        <main className="editor-pane">
          {view === 'graph' && vault ? (
            <GraphView
              root={vault.path}
              focus={activePath}
              theme={theme}
              onOpenNote={(path) => void loadNote(path)}
              onStatus={setStatus}
            />
          ) : view === 'canvas' && vault ? (
            <CanvasView
              root={vault.path}
              notes={notes}
              onOpenNote={(path) => void loadNote(path)}
              onStatus={setStatus}
            />
          ) : view === 'query' && vault ? (
            <QueryView
              root={vault.path}
              onOpenNote={(path) => void loadNote(path)}
              onStatus={setStatus}
            />
          ) : view === 'backup' && vault ? (
            <BackupView root={vault.path} onStatus={setStatus} />
          ) : view === 'assistant' ? (
            <AssistantView
              noteTitle={note?.meta.title ?? null}
              noteContent={note?.content ?? null}
              onStatus={setStatus}
            />
          ) : note ? (
            <>
              <div className="note-header">
                <div className="note-heading">
                  <h1>{note.meta.title}</h1>
                  <span className="note-path">{note.meta.path}</span>
                </div>
                <div className="note-actions">
                  <button className="button subtle" onClick={() => void renameCurrent()}>
                    Rename
                  </button>
                  <button className="button danger" onClick={() => void deleteCurrent()}>
                    Delete
                  </button>
                </div>
              </div>
              {note.meta.tags.length > 0 && (
                <div className="tag-row">
                  {note.meta.tags.map((tag) => (
                    <span key={tag} className="tag-chip">#{tag}</span>
                  ))}
                </div>
              )}
              {preview ? (
                <Preview
                  root={vault?.path ?? null}
                  path={note.meta.path}
                  content={note.content}
                  notes={allNotes}
                  heading={pendingHeading}
                  onOpenNote={(path, heading) => void loadNote(path, undefined, heading)}
                  onStatus={setStatus}
                />
              ) : (
                <Editor
                  key={note.meta.path}
                  path={note.meta.path}
                  content={note.content}
                  focusToken={focusToken}
                  onChange={queueSave}
                  onFlush={flush}
                />
              )}
            </>
          ) : (
            <div className="empty-state">
              <div className="empty-mark">M</div>
              <h2>A quiet place to think</h2>
              <p>Create a note, or open an existing folder of Markdown files.</p>
              <button className="button primary" onClick={() => void newNote()}>
                Create your first note
              </button>
            </div>
          )}
        </main>
      </div>

      <footer className="statusbar">
        <span className="status-message">{status}</span>
        <div className="statusbar-right">
          <UpdateStatus version={updater.version} phase={updater.phase} />
          <span className="status-count">{allNotes.length} {allNotes.length === 1 ? 'note' : 'notes'}</span>
        </div>
      </footer>

      <button className="fab mobile-only" onClick={() => void newNote()} aria-label="Quick capture">
        +
      </button>
    </div>
  );
}
