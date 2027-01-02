import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api } from './api';
import FindVaultDialog from './FindVaultDialog';
import FolderTree from './FolderTree';
import ItemContextMenu from './ItemContextMenu';
import TabWorkspace from './TabWorkspace';
import UpdateButton from './UpdateButton';
import UpdateStatus from './UpdateStatus';
import { useUpdater } from './useUpdater';
import { isNoteColor, normalizeNoteColor } from './noteColors';
import { menuSelection, normalizeSelection, selectionKey, type SelectionItem } from './selection';
import { flushOpenNotes } from './noteSaves';
import { openNoteWindow } from './windows';
import { applyTheme, preferredTheme, rememberTheme, type Theme } from './theme';
import type {
  FolderMeta,
  NoteMeta,
  TabKind,
  VaultInfo,
  WorkspaceState,
} from './types';
import {
  defaultWorkspace,
  openNoteInNewTab,
  openNoteTab,
  openViewTab,
  pruneWorkspace,
  remapWorkspacePaths,
} from './workspaceOps';

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5 8.5 8.5 0 1 0 20.5 14.5z" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
  const [graphRevision, setGraphRevision] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('Starting…');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const [theme, setTheme] = useState<Theme>(() => preferredTheme());
  const [selection, setSelection] = useState<SelectionItem[]>([]);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; selection: SelectionItem[] } | null>(null);
  const [graphFocusRequest, setGraphFocusRequest] = useState<{ path: string; token: number } | null>(null);
  const updater = useUpdater();

  const vaultRef = useRef<VaultInfo | null>(null);
  const workspaceRef = useRef<WorkspaceState | null>(null);
  const selectionRef = useRef<SelectionItem[]>([]);
  const backupQueue = useRef<Promise<void>>(Promise.resolve());

  const updateSelection = useCallback((items: SelectionItem[]) => {
    selectionRef.current = items;
    setSelection(items);
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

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

  const loadRecentVaults = useCallback(async () => {
    try {
      setRecentVaults(await api.recentVaults());
    } catch {
      // Recent vaults are a convenience; ignore read failures.
    }
  }, []);

  const handleWorkspaceChange = useCallback((next: WorkspaceState) => {
    workspaceRef.current = next;
    setWorkspace(next);
  }, []);

  const activateVault = useCallback(
    async (info: VaultInfo) => {
      setFirstRun(false);
      vaultRef.current = info;
      setVault(info);
      setQuery('');
      setFolders([]);
      setAllNotes([]);
      setNotes([]);
      setCollapsedFolders(new Set());
      updateSelection([]);
      setContextMenu(null);
      const items = await refreshNotes(info.path, '');
      setVault({ ...info, noteCount: items.length });
      const saved = await api.loadWorkspace(info.path).catch(() => null);
      const existing = new Set(items.map((item) => item.path));
      const nextWorkspace = saved
        ? pruneWorkspace({ ...saved, vaultPath: info.path }, existing)
        : defaultWorkspace(info.path, items[0]?.path ?? null);
      handleWorkspaceChange(nextWorkspace);
      setStatus(`Opened ${info.name}`);
      void loadRecentVaults();
      autoBackup('daily');
    },
    [autoBackup, handleWorkspaceChange, loadRecentVaults, refreshNotes, updateSelection],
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
    if (!workspace) return;
    const timer = window.setTimeout(() => {
      void api.saveWorkspace(workspace).catch(() => {
        // Workspace persistence is a convenience; ignore write failures.
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [workspace]);

  useEffect(() => {
    if (!vaultMenuOpen) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      // The toggle button handles its own click; clicking anywhere else closes the menu.
      if (target?.closest('.vault-menu, .sidebar-vault-menu')) return;
      setVaultMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setVaultMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [vaultMenuOpen]);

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

  const activePane = workspace?.panes.find((pane) => pane.id === workspace.activePaneId);
  const activeTab = activePane?.tabs.find((tab) => tab.id === activePane.activeTabId);
  const activeNotePath = activeTab?.kind === 'note' ? activeTab.path : null;

  useEffect(() => {
    const path = activeNotePath;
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
  }, [activeNotePath]);

  const toggleFolder = useCallback((path: string) => {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const expandAncestors = useCallback((path: string) => {
    const parts = path.split('/');
    parts.pop();
    if (parts.length === 0) return;
    setCollapsedFolders((current) => {
      const next = new Set(current);
      let prefix = '';
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part;
        next.delete(prefix);
      }
      return next;
    });
  }, []);

  const refreshVault = useCallback(async () => {
    const root = vaultRef.current?.path;
    if (!root) return;
    try {
      setRefreshing(true);
      await refreshNotes(root, query);
      setGraphRevision((value) => value + 1);
      setStatus('Folders refreshed');
    } catch (error) {
      setStatus(`Refresh failed: ${message(error)}`);
    } finally {
      setRefreshing(false);
    }
  }, [query, refreshNotes]);

  const openNote = useCallback(
    (path: string) => {
      const current = workspaceRef.current ?? defaultWorkspace(vaultRef.current?.path ?? '');
      handleWorkspaceChange(openNoteTab(current, path));
      setSidebarOpen(false);
      expandAncestors(path);
    },
    [expandAncestors, handleWorkspaceChange],
  );

  const openNotesInNewTabs = useCallback(
    (paths: string[]) => {
      let next = workspaceRef.current ?? defaultWorkspace(vaultRef.current?.path ?? '');
      for (const path of paths) next = openNoteInNewTab(next, path);
      handleWorkspaceChange(next);
      setSidebarOpen(false);
    },
    [handleWorkspaceChange],
  );

  const openView = useCallback(
    (kind: TabKind) => {
      const current = workspaceRef.current ?? defaultWorkspace(vaultRef.current?.path ?? '');
      handleWorkspaceChange(openViewTab(current, kind));
    },
    [handleWorkspaceChange],
  );

  const openFolder = useCallback(async () => {
    try {
      const selected = await open({ directory: true, multiple: false, title: 'Open Marknotes vault' });
      if (typeof selected !== 'string') return;
      const info = await api.openVault(selected);
      await activateVault(info);
    } catch (error) {
      setStatus(`Could not open folder: ${message(error)}`);
    }
  }, [activateVault]);

  const switchVault = useCallback(
    async (path: string) => {
      try {
        const info = await api.openVault(path);
        setVaultMenuOpen(false);
        await activateVault(info);
      } catch (error) {
        setStatus(`Could not open vault: ${message(error)}`);
      }
    },
    [activateVault],
  );

  const useDefaultVault = useCallback(async () => {
    try {
      const fallback = await api.ensureDefaultVault();
      const info = await api.openVault(fallback.path);
      await activateVault(info);
    } catch (error) {
      setStatus(`Could not open default vault: ${message(error)}`);
    }
  }, [activateVault]);

  const selectVaultPath = useCallback(
    async (path: string) => {
      const info = await api.openVault(path);
      await activateVault(info);
    },
    [activateVault],
  );

  const consolidateSources = useCallback(
    async (sources: string[]) => {
      const main = await api.ensureDefaultVault();
      const result = await api.consolidateFolders(main.path, sources);
      const info = await api.openVault(result.mainVault);
      await activateVault(info);
      setStatus(
        `Consolidated ${result.sources.length} folders (${result.movedNotes} notes) into ${info.name}`,
      );
    },
    [activateVault],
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
      openNote(created.meta.path);
      setFocusToken((token) => token + 1);
      setStatus('Note created');
      autoBackup('continuous');
    } catch (error) {
      setStatus(`Could not create note: ${message(error)}`);
    }
  }, [autoBackup, openNote, query, refreshNotes]);

  const renameCurrent = useCallback(
    async (path: string) => {
      const root = vaultRef.current?.path;
      if (!root) return;
      const next = window.prompt('New note path (relative to vault)', path);
      if (next === null || next === path) return;
      try {
        await flushOpenNotes();
        await api.renameNote(root, path, next);
        await refreshNotes(root, query);
        const current = workspaceRef.current;
        if (current) handleWorkspaceChange(remapWorkspacePaths(current, path, next));
        setGraphRevision((value) => value + 1);
        setStatus('Note renamed');
        autoBackup('continuous');
      } catch (error) {
        setStatus(`Rename failed: ${message(error)}`);
      }
    },
    [autoBackup, handleWorkspaceChange, query, refreshNotes],
  );

  const deleteCurrent = useCallback(
    async (path: string) => {
      const root = vaultRef.current?.path;
      if (!root) return;
      if (!window.confirm(`Delete ${path}? This cannot be undone in Marknotes.`)) return;
      try {
        await flushOpenNotes().catch(() => undefined);
        await api.deleteNote(root, path);
        await refreshNotes(root, query);
        const current = workspaceRef.current;
        if (current) {
          const remaining = new Set(allNotes.filter((note) => note.path !== path).map((note) => note.path));
          handleWorkspaceChange(pruneWorkspace(current, remaining));
        }
        setGraphRevision((value) => value + 1);
        setStatus('Note deleted');
        autoBackup('continuous');
      } catch (error) {
        setStatus(`Delete failed: ${message(error)}`);
      }
    },
    [allNotes, autoBackup, handleWorkspaceChange, query, refreshNotes],
  );

  const moveFolder = useCallback(
    async (from: string, toParent: string | null) => {
      const root = vaultRef.current?.path;
      if (!root) return;
      try {
        await flushOpenNotes();
        const result = await api.moveFolder(root, from, toParent);
        await refreshNotes(root, query);
        const current = workspaceRef.current;
        if (current) handleWorkspaceChange(remapWorkspacePaths(current, result.from, result.to));
        expandAncestors(result.to);
        setGraphRevision((value) => value + 1);
        autoBackup('continuous');
        setStatus(
          `Moved ${from.split('/').pop()} (${result.movedNotes} ${result.movedNotes === 1 ? 'note' : 'notes'}) into ${toParent ?? 'vault root'}`,
        );
      } catch (error) {
        setStatus(`Folder move failed: ${message(error)}`);
      }
    },
    [autoBackup, expandAncestors, handleWorkspaceChange, query, refreshNotes],
  );

  const moveNote = useCallback(
    async (from: string, toFolder: string | null) => {
      const root = vaultRef.current?.path;
      if (!root) return;
      const name = from.split('/').pop() ?? from;
      const to = toFolder ? `${toFolder}/${name}` : name;
      if (to === from) return;
      try {
        await flushOpenNotes();
        await api.renameNote(root, from, to);
        await refreshNotes(root, query);
        const current = workspaceRef.current;
        if (current) handleWorkspaceChange(remapWorkspacePaths(current, from, to));
        expandAncestors(to);
        setGraphRevision((value) => value + 1);
        autoBackup('continuous');
        setStatus(`Moved ${name} into ${toFolder ?? 'vault root'}`);
      } catch (error) {
        setStatus(`Note move failed: ${message(error)}`);
      }
    },
    [autoBackup, expandAncestors, handleWorkspaceChange, query, refreshNotes],
  );

  const handleNoteMetaUpdated = useCallback((meta: NoteMeta) => {
    setAllNotes((current) => {
      const previous = current.find((item) => item.path === meta.path);
      if (previous?.color !== meta.color) setGraphRevision((value) => value + 1);
      return current.map((item) => (item.path === meta.path ? meta : item));
    });
    setNotes((current) => current.map((item) => (item.path === meta.path ? meta : item)));
  }, []);

  const colorMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const note of allNotes) map.set(selectionKey({ kind: 'note', path: note.path }), note.color);
    for (const folder of folders) map.set(selectionKey({ kind: 'folder', path: folder.path }), folder.color);
    return map;
  }, [allNotes, folders]);

  const openContextMenu = useCallback((x: number, y: number, target: SelectionItem) => {
    const items = menuSelection(selectionRef.current, target);
    updateSelection(items);
    setContextMenu({ x, y, selection: items });
  }, [updateSelection]);

  const saveEditsFirst = useCallback(async () => {
    try {
      await flushOpenNotes();
      return true;
    } catch (error) {
      setStatus(`Stopped because an open note could not be saved: ${message(error)}`);
      return false;
    }
  }, []);

  const setSelectionColor = useCallback(
    async (items: SelectionItem[], color: string | null) => {
      const root = vaultRef.current?.path;
      if (!root || !(await saveEditsFirst())) return;
      let done = 0;
      let failed = 0;
      for (const item of normalizeSelection(items)) {
        try {
          if (item.kind === 'note') {
            const meta = await api.setNoteColor(root, item.path, color);
            handleNoteMetaUpdated(meta);
          } else {
            await api.setFolderColor(root, item.path, color);
          }
          done += 1;
        } catch {
          failed += 1;
        }
      }
      if (done > 0) {
        await refreshNotes(root, query).catch(() => {});
        setGraphRevision((value) => value + 1);
        autoBackup('continuous');
      }
      setStatus(
        failed > 0
          ? `Colored ${done} ${done === 1 ? 'item' : 'items'} (${failed} failed)`
          : `Colored ${done} ${done === 1 ? 'item' : 'items'}`,
      );
    },
    [autoBackup, handleNoteMetaUpdated, query, refreshNotes, saveEditsFirst],
  );

  const moveSelection = useCallback(
    async (items: SelectionItem[], toParent: string | null) => {
      const root = vaultRef.current?.path;
      if (!root || !(await saveEditsFirst())) return;
      let done = 0;
      let failed = 0;
      let workspace = workspaceRef.current;
      for (const item of normalizeSelection(items)) {
        try {
          if (item.kind === 'folder') {
            const result = await api.moveFolder(root, item.path, toParent);
            if (workspace) workspace = remapWorkspacePaths(workspace, result.from, result.to);
          } else {
            const name = item.path.split('/').pop() ?? item.path;
            const to = toParent ? `${toParent}/${name}` : name;
            if (to !== item.path) {
              await api.renameNote(root, item.path, to);
              if (workspace) workspace = remapWorkspacePaths(workspace, item.path, to);
            }
          }
          done += 1;
        } catch {
          failed += 1;
        }
      }
      if (done > 0) {
        if (workspace) handleWorkspaceChange(workspace);
        await refreshNotes(root, query).catch(() => {});
        if (toParent) expandAncestors(toParent);
        setGraphRevision((value) => value + 1);
        autoBackup('continuous');
      }
      updateSelection([]);
      setStatus(
        failed > 0
          ? `Moved ${done} ${done === 1 ? 'item' : 'items'} (${failed} skipped)`
          : `Moved ${done} ${done === 1 ? 'item' : 'items'} into ${toParent ?? 'vault root'}`,
      );
    },
    [autoBackup, expandAncestors, handleWorkspaceChange, query, refreshNotes, saveEditsFirst, updateSelection],
  );

  const deleteSelection = useCallback(
    async (items: SelectionItem[]) => {
      const root = vaultRef.current?.path;
      if (!root) return;
      const targets = normalizeSelection(items);
      if (targets.length === 0) return;
      const label = targets.length === 1 ? `${targets[0].kind} ${targets[0].path}` : `${targets.length} items`;
      if (!window.confirm(`Delete ${label}? This cannot be undone in Marknotes.`)) return;
      await flushOpenNotes().catch(() => undefined);
      let done = 0;
      let failed = 0;
      for (const item of targets) {
        try {
          if (item.kind === 'note') await api.deleteNote(root, item.path);
          else await api.deleteFolder(root, item.path);
          done += 1;
        } catch {
          failed += 1;
        }
      }
      if (done > 0) {
        const remaining = await api.listNotes(root, '');
        await refreshNotes(root, query).catch(() => {});
        const current = workspaceRef.current;
        if (current) {
          handleWorkspaceChange(pruneWorkspace(current, new Set(remaining.map((note) => note.path))));
        }
        setGraphRevision((value) => value + 1);
        autoBackup('continuous');
      }
      updateSelection([]);
      setStatus(
        failed > 0
          ? `Deleted ${done} ${done === 1 ? 'item' : 'items'} (${failed} failed)`
          : `Deleted ${done} ${done === 1 ? 'item' : 'items'}`,
      );
    },
    [autoBackup, handleWorkspaceChange, query, refreshNotes, updateSelection],
  );

  const openNotesInWindows = useCallback((paths: string[]) => {
    const root = vaultRef.current?.path;
    if (!root) return;
    const capped = paths.slice(0, 6);
    let opened = 0;
    for (const path of capped) {
      if (openNoteWindow(root, path)) opened += 1;
    }
    const skipped = paths.length - capped.length;
    setStatus(
      opened > 0
        ? `Opened ${opened} ${opened === 1 ? 'note' : 'notes'} in new window${opened === 1 ? '' : 's'}${skipped > 0 ? ` (${skipped} skipped)` : ''}`
        : 'Could not open note window',
    );
  }, []);

  const openNotesExternally = useCallback(async (paths: string[]) => {
    const root = vaultRef.current?.path;
    if (!root) return;
    let done = 0;
    let failed = 0;
    for (const path of paths) {
      try {
        await api.openNoteExternally(root, path);
        done += 1;
      } catch {
        failed += 1;
      }
    }
    setStatus(
      failed > 0
        ? `Opened ${done} notes externally (${failed} failed)`
        : `Opened ${done} ${done === 1 ? 'note' : 'notes'} in external app`,
    );
  }, []);

  const forgetVaultPath = useCallback(
    async (path: string) => {
      try {
        await api.forgetVaultPath(path);
        await loadRecentVaults();
        setStatus('Forgot vault path');
      } catch (error) {
        setStatus(`Could not forget path: ${message(error)}`);
      }
    },
    [loadRecentVaults],
  );

  const forgetAllVaultPaths = useCallback(async () => {
    if (!window.confirm('Forget all remembered vault paths? Your notes will not be deleted.')) return;
    try {
      await api.forgetAllVaultPaths();
      setRecentVaults([]);
      setStatus('Forgot all vault paths');
    } catch (error) {
      setStatus(`Could not forget paths: ${message(error)}`);
    }
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        void flushOpenNotes()
          .then(() => setStatus('All changes saved'))
          .catch((error: unknown) => setStatus(`Save failed: ${message(error)}`));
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
  }, [newNote, openFolder]);

  const toggleTheme = useCallback(() => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    rememberTheme(next);
    setTheme(next);
  }, [theme]);

  const searching = query.trim().length > 0;
  const activeView = workspace?.panes
    .find((pane) => pane.id === workspace.activePaneId)
    ?.tabs.find((tab) => tab.id === workspace.panes.find((pane) => pane.id === workspace.activePaneId)?.activeTabId)?.kind ?? 'notes';

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="icon-button mobile-only" onClick={() => setSidebarOpen((open) => !open)} aria-label="Toggle note list">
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
            aria-selected={activeView === 'notes'}
            className={activeView === 'notes' ? 'is-active' : ''}
            onClick={() => {
              const firstNote = workspaceRef.current?.panes.flatMap((pane) => pane.tabs).find((tab) => tab.kind === 'note');
              if (firstNote?.path) {
                openNote(firstNote.path);
              } else {
                void newNote();
              }
            }}
          >
            Notes
          </button>
          <button
            role="tab"
            aria-selected={activeView === 'graph'}
            className={activeView === 'graph' ? 'is-active' : ''}
            onClick={() => openView('graph')}
          >
            Graph
          </button>
          <button
            role="tab"
            aria-selected={activeView === 'canvas'}
            className={activeView === 'canvas' ? 'is-active' : ''}
            onClick={() => openView('canvas')}
          >
            Canvas
          </button>
          <button
            role="tab"
            aria-selected={activeView === 'query'}
            className={activeView === 'query' ? 'is-active' : ''}
            onClick={() => openView('query')}
          >
            Query
          </button>
          <button
            role="tab"
            aria-selected={activeView === 'backup'}
            className={activeView === 'backup' ? 'is-active' : ''}
            onClick={() => openView('backup')}
          >
            Backup
          </button>
          <button
            role="tab"
            aria-selected={activeView === 'assistant'}
            className={activeView === 'assistant' ? 'is-active' : ''}
            onClick={() => openView('assistant')}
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
                    className={`note-row ${item.path === activeNotePath ? 'is-active' : ''}`}
                    onClick={() => openNote(item.path)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      openContextMenu(event.clientX, event.clientY, { kind: 'note', path: item.path });
                    }}
                  >
                    <span className="note-row-title-line">
                      {isNoteColor(item.color) && (
                        <span className="note-row-dot" style={{ backgroundColor: normalizeNoteColor(item.color) }} aria-hidden="true" />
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
                activePath={activeNotePath}
                collapsedFolders={collapsedFolders}
                selection={selection}
                onSelect={updateSelection}
                onContextMenu={openContextMenu}
                onToggleFolder={toggleFolder}
                onOpenNote={openNote}
                onMoveFolder={(from, toParent) => void moveFolder(from, toParent)}
                onMoveNote={(from, toFolder) => void moveNote(from, toFolder)}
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
                    <div key={path} className="vault-menu-entry">
                      <button
                        type="button"
                        role="menuitem"
                        className={`vault-menu-item ${path === vault?.path ? 'is-current' : ''}`}
                        onClick={() => void switchVault(path)}
                        title={path}
                      >
                        <strong>{path.split(/[\\/]/).pop() || path}</strong>
                        <small>{path}</small>
                      </button>
                      <button
                        type="button"
                        className="vault-menu-forget"
                        aria-label={`Forget ${path}`}
                        title="Forget this vault path (keeps files)"
                        onClick={() => void forgetVaultPath(path)}
                      >
                        ×
                      </button>
                    </div>
                  ))
                )}
                {recentVaults.length > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    className="vault-menu-action"
                    onClick={() => {
                      setVaultMenuOpen(false);
                      void forgetAllVaultPaths();
                    }}
                  >
                    Forget all vault paths…
                  </button>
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
                  Find / consolidate notes…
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
                  folder, find notes on this device, or consolidate several folders into one vault.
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
          ) : workspace ? (
            <TabWorkspace
              vaultPath={workspace.vaultPath}
              workspace={workspace}
              onWorkspaceChange={handleWorkspaceChange}
              allNotes={allNotes}
              theme={theme}
              graphRevision={graphRevision}
              focusToken={focusToken}
              activeNotePath={activeNotePath}
              onNoteMetaUpdated={handleNoteMetaUpdated}
              onRenameNote={(path) => void renameCurrent(path)}
              onDeleteNote={(path) => void deleteCurrent(path)}
              selection={selection}
              onSelect={updateSelection}
              onContextMenu={openContextMenu}
              graphFocusRequest={graphFocusRequest}
              onAutoBackup={() => autoBackup('continuous')}
              onVaultOpened={(info) => void activateVault(info)}
              onStatus={setStatus}
            />
          ) : (
            <div className="empty-state">
              <p>Opening workspace…</p>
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
      {contextMenu && (
        <ItemContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          selection={contextMenu.selection}
          folders={folders}
          colors={colorMap}
          onClose={() => setContextMenu(null)}
          onOpenNote={openNote}
          onOpenInNewTabs={openNotesInNewTabs}
          onOpenInNewWindow={openNotesInWindows}
          onOpenExternally={(paths) => void openNotesExternally(paths)}
          onSetColor={(items, color) => void setSelectionColor(items, color)}
          onMove={(items, parent) => void moveSelection(items, parent)}
          onDelete={(items) => void deleteSelection(items)}
          onFocusFolder={(folder) =>
            setGraphFocusRequest({ path: folder, token: Date.now() })
          }
        />
      )}
      {findOpen && (
        <FindVaultDialog
          onClose={() => setFindOpen(false)}
          onSelect={selectVaultPath}
          onConsolidate={consolidateSources}
        />
      )}
    </div>
  );
}
