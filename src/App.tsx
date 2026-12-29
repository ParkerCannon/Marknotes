import { useCallback, useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api } from './api';
import AssistantView from './AssistantView';
import BackupView from './BackupView';
import CanvasView from './CanvasView';
import Editor from './Editor';
import FindVaultDialog from './FindVaultDialog';
import FolderTree from './FolderTree';
import GraphView from './GraphView';
import Preview from './Preview';
import QueryView from './QueryView';
import UpdateButton from './UpdateButton';
import UpdateStatus from './UpdateStatus';
import { useUpdater } from './useUpdater';
import { NOTE_COLORS, isNoteColor, normalizeNoteColor } from './noteColors';
import { applyTheme, preferredTheme, rememberTheme, storedTheme, type Theme } from './theme';
import type { FolderMeta, Note, NoteMeta, VaultInfo } from './types';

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

function RefreshIcon() {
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
      <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
      <path d="M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
      <path d="M20 20v-4h-4" />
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
  const [folders, setFolders] = useState<FolderMeta[]>([]);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [recentVaults, setRecentVaults] = useState<string[]>([]);
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const [firstRun, setFirstRun] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [colorMenuOpen, setColorMenuOpen] = useState(false);
  const [colorBusy, setColorBusy] = useState(false);
  const [graphRevision, setGraphRevision] = useState(0);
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
    const needle = search.trim();
    const [all, filtered, folderList] = await Promise.all([
      api.listNotes(root, ''),
      needle ? api.listNotes(root, needle) : Promise.resolve(null),
      api.listFolders(root),
    ]);
    const items = filtered ?? all;
    setAllNotes(all);
    setNotes(items);
    setFolders(folderList);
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
      setColorMenuOpen(false);
      setPendingHeading(heading ?? null);
      setView('notes');
      setSidebarOpen(false);
      setStatus('Ready');
    } catch (error) {
      setStatus(`Could not open note: ${message(error)}`);
    }
  }, []);

  const loadRecentVaults = useCallback(async () => {
    try {
      setRecentVaults(await api.recentVaults());
    } catch {
      // Recent vaults are a convenience; ignore read failures.
    }
  }, []);

  const activateVault = useCallback(
    async (info: VaultInfo) => {
      setFirstRun(false);
      vaultRef.current = info;
      setVault(info);
      setQuery('');
      setNote(null);
      activePathRef.current = null;
      setFolders([]);
      setAllNotes([]);
      setNotes([]);
      setCollapsedFolders(new Set());
      const items = await refreshNotes(info.path, '');
      setVault({ ...info, noteCount: items.length });
      if (items[0]) await loadNote(items[0].path, info.path);
      setStatus(`Opened ${info.name}`);
      void loadRecentVaults();
      autoBackup('daily');
    },
    [autoBackup, loadNote, loadRecentVaults, refreshNotes],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await api.startupVault();
        if (!cancelled) {
          if (info) await activateVault(info);
          else setFirstRun(true);
        }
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
      const search = query.trim();
      const request = search
        ? api.listNotes(root, search).then((items) => setNotes(items))
        : Promise.all([api.listNotes(root, ''), api.listFolders(root)]).then(([items, folderList]) => {
            setNotes(items);
            setAllNotes(items);
            setFolders(folderList);
            setVault((current) => (current ? { ...current, noteCount: items.length } : current));
          });
      void request.catch((error) => setStatus(`Search failed: ${message(error)}`));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const path = note?.meta.path;
    if (!path) return;
    const parts = path.split('/');
    parts.pop();
    if (parts.length === 0) return;

    setCollapsedFolders((current) => {
      let next: Set<string> | null = null;
      let prefix = '';
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part;
        if (current.has(prefix)) {
          if (!next) next = new Set(current);
          next.delete(prefix);
        }
      }
      return next ?? current;
    });
  }, [note?.meta.path]);

  const toggleFolder = useCallback((path: string) => {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const refreshVault = useCallback(async () => {
    const root = vaultRef.current?.path;
    if (!root) return;
    try {
      setRefreshing(true);
      await refreshNotes(root, query);
      setStatus('Folders refreshed');
    } catch (error) {
      setStatus(`Refresh failed: ${message(error)}`);
    } finally {
      setRefreshing(false);
    }
  }, [query, refreshNotes]);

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

  const switchVault = useCallback(
    async (path: string) => {
      try {
        flushAll();
        const info = await api.openVault(path);
        setVaultMenuOpen(false);
        await activateVault(info);
      } catch (error) {
        setStatus(`Could not open vault: ${message(error)}`);
      }
    },
    [activateVault, flushAll],
  );

  const useDefaultVault = useCallback(async () => {
    try {
      flushAll();
      const fallback = await api.ensureDefaultVault();
      const info = await api.openVault(fallback.path);
      await activateVault(info);
    } catch (error) {
      setStatus(`Could not open default vault: ${message(error)}`);
    }
  }, [activateVault, flushAll]);

  const selectVaultPath = useCallback(
    async (path: string) => {
      flushAll();
      const info = await api.openVault(path);
      await activateVault(info);
    },
    [activateVault, flushAll],
  );

  const copyVaultPath = useCallback(async () => {
    const path = vaultRef.current?.path;
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      setStatus('Vault path copied');
    } catch {
      window.prompt('Vault path:', path);
      setStatus('Vault path copied');
    }
  }, []);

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

  const applyNoteColor = useCallback(
    async (color: string | null) => {
      const root = vaultRef.current?.path;
      const path = activePathRef.current;
      if (!root || !path) return;
      setColorBusy(true);
      try {
        if (pending.current[path] !== undefined) await flush(path, pending.current[path]);
        await api.setNoteColor(root, path, color);
        const updated = await api.readNote(root, path);
        const meta = updated.meta;
        setNote((current) =>
          current && current.meta.path === path ? updated : current,
        );
        setNotes((current) => current.map((item) => (item.path === path ? meta : item)));
        setAllNotes((current) => current.map((item) => (item.path === path ? meta : item)));
        setGraphRevision((value) => value + 1);
        setColorMenuOpen(false);
        setStatus(color ? `Note color set to ${color}` : 'Note color cleared');
        autoBackup('continuous');
      } catch (error) {
        setStatus(`Could not set note color: ${message(error)}`);
      } finally {
        setColorBusy(false);
      }
    },
    [autoBackup, flush],
  );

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
  const searching = query.trim().length > 0;
  const noteColor =
    note && isNoteColor(note.meta.color) ? normalizeNoteColor(note.meta.color) : null;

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
            <div className="sidebar-search-row">
              <input
                className="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search notes…"
                aria-label="Search notes"
              />
              <button
                type="button"
                className={`icon-button sidebar-refresh ${refreshing ? 'is-spinning' : ''}`}
                onClick={() => void refreshVault()}
                disabled={refreshing || !vault}
                aria-label="Refresh folders and notes"
                title="Refresh folders and notes"
              >
                <RefreshIcon />
              </button>
            </div>
          </div>
          <div className="note-list">
            {searching ? (
              notes.length === 0 ? (
                <p className="empty-list">No notes match your search.</p>
              ) : (
                notes.map((item) => (
                  <button
                    key={item.path}
                    className={`note-row ${item.path === activePath ? 'is-active' : ''}`}
                    onClick={() => void loadNote(item.path)}
                  >
                    <span className="note-row-title-line">
                      {isNoteColor(item.color) && (
                        <span
                          className="note-row-dot"
                          style={{ backgroundColor: normalizeNoteColor(item.color) }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="note-row-title">{item.title}</span>
                    </span>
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
              )
            ) : (
              <FolderTree
                folders={folders}
                notes={allNotes}
                activePath={activePath}
                collapsedFolders={collapsedFolders}
                onToggleFolder={toggleFolder}
                onOpenNote={(path) => void loadNote(path)}
              />
            )}
          </div>
          <div className="sidebar-footer">
            <div className="sidebar-footer-row">
              <button
                type="button"
                className="sidebar-vault-path"
                onClick={() => void copyVaultPath()}
                title={`${vault?.path ?? 'No vault selected'} (click to copy)`}
              >
                {vault?.path ?? 'No vault selected'}
              </button>
              <button
                type="button"
                className="icon-button sidebar-vault-menu"
                onClick={() => setVaultMenuOpen((open) => !open)}
                aria-label="Recent vaults"
                aria-expanded={vaultMenuOpen}
                aria-haspopup="menu"
                title="Recent vaults"
              >
                ⋯
              </button>
            </div>
            {vaultMenuOpen && (
              <div className="vault-menu" role="menu" aria-label="Recent vaults">
                <span className="vault-menu-title">Recent vaults</span>
                {recentVaults.length === 0 ? (
                  <span className="vault-menu-empty">None yet</span>
                ) : (
                  recentVaults.map((path) => (
                    <button
                      key={path}
                      type="button"
                      role="menuitem"
                      className={`vault-menu-item ${path === vault?.path ? 'is-current' : ''}`}
                      onClick={() => void switchVault(path)}
                      title={path}
                    >
                      <strong>{path.split(/[\\/]/).pop() || path}</strong>
                      <small>{path}</small>
                    </button>
                  ))
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="vault-menu-action"
                  onClick={() => {
                    setVaultMenuOpen(false);
                    void openFolder();
                  }}
                >
                  Open folder…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="vault-menu-action"
                  onClick={() => {
                    setVaultMenuOpen(false);
                    setFindOpen(true);
                  }}
                >
                  Find notes…
                </button>
              </div>
            )}
          </div>
        </aside>

        {sidebarOpen && (
          <button className="sidebar-scrim" aria-label="Close note list" onClick={() => setSidebarOpen(false)} />
        )}

        <main className="editor-pane">
          {firstRun ? (
            <div className="first-run">
              <div className="first-run-card">
                <div className="empty-mark">M</div>
                <h1>Where are your notes?</h1>
                <p>
                  Marknotes keeps your plain <code>.md</code> files in a folder you own. Pick an existing
                  folder, or search this device for notes you already have.
                </p>
                <div className="first-run-actions">
                  <button className="button primary" onClick={() => setFindOpen(true)}>
                    Find notes on this device
                  </button>
                  <button className="button subtle" onClick={() => void openFolder()}>
                    Open folder…
                  </button>
                  <button className="button subtle" onClick={() => void useDefaultVault()}>
                    Use Documents\Marknotes
                  </button>
                </div>
              </div>
            </div>
          ) : view === 'graph' && vault ? (
            <GraphView
              root={vault.path}
              focus={activePath}
              theme={theme}
              revision={graphRevision}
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
            <BackupView
              root={vault.path}
              onStatus={setStatus}
              onVaultOpened={(info) => void activateVault(info)}
            />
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
                  <div className="note-color-control">
                    <button
                      type="button"
                      className="icon-button color-picker-button"
                      onClick={() => setColorMenuOpen((open) => !open)}
                      disabled={colorBusy}
                      aria-label="Note color"
                      aria-expanded={colorMenuOpen}
                      aria-haspopup="menu"
                      title="Note color"
                    >
                      <span
                        className="color-swatch-current"
                        style={{ backgroundColor: noteColor ?? 'var(--muted)' }}
                      />
                    </button>
                    {colorMenuOpen && (
                      <div className="color-popover" role="menu" aria-label="Note color">
                        <span className="color-popover-title">Color code note</span>
                        <div className="color-swatches">
                          {NOTE_COLORS.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              role="menuitemradio"
                              aria-checked={noteColor === option.value}
                              className={`color-swatch ${noteColor === option.value ? 'is-selected' : ''}`}
                              style={{ backgroundColor: option.value }}
                              title={option.label}
                              aria-label={`${option.label} (${option.value})`}
                              disabled={colorBusy}
                              onClick={() => void applyNoteColor(option.value)}
                            />
                          ))}
                        </div>
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={noteColor === null}
                          className="link-button color-clear"
                          disabled={colorBusy}
                          onClick={() => void applyNoteColor(null)}
                        >
                          None
                        </button>
                      </div>
                    )}
                  </div>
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
      {findOpen && (
        <FindVaultDialog
          onClose={() => setFindOpen(false)}
          onSelect={selectVaultPath}
        />
      )}
    </div>
  );
}
