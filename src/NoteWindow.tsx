import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { getCurrentWindow } from '@tauri-apps/api/window';
import NoteTab from './NoteTab';
import { flushOpenNotes } from './noteSaves';
import { applyTheme, preferredTheme, type Theme } from './theme';
import type { NoteMeta } from './types';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface NoteWindowProps {
  vaultPath: string;
  initialPath: string;
}

export default function NoteWindow({ vaultPath, initialPath }: NoteWindowProps) {
  const [path, setPath] = useState(initialPath);
  const [title, setTitle] = useState(initialPath.split('/').pop()?.replace(/\.md$/i, '') ?? 'Note');
  const [status, setStatus] = useState('Ready');
  const [allNotes, setAllNotes] = useState<NoteMeta[]>([]);
  const [ready, setReady] = useState(false);
  const [theme] = useState<Theme>(() => preferredTheme());

  useEffect(() => {
    void api.listNotes(vaultPath, '').then(setAllNotes).catch(() => {});
  }, [vaultPath]);

  useEffect(() => {
    applyTheme(theme);
    void getCurrentWindow().setTitle(`${title} — Marknotes`);
  }, [theme, title]);

  useEffect(() => {
    let cancelled = false;
    api.readNote(vaultPath, path)
      .then((note) => {
        if (!cancelled) {
          setTitle(note.meta.title);
          setReady(true);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setStatus(`Could not open note: ${message(error)}`);
          setReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [vaultPath, path]);

  const autoBackup = useCallback(() => {
    void (async () => {
      try {
        const settings = await api.backupSettings();
        if (settings.enabled && settings.mode === 'continuous') {
          await api.backupNow(vaultPath, 'continuous');
        }
      } catch {
        // Auto backup is best-effort in standalone windows.
      }
    })();
  }, [vaultPath]);

  const rename = useCallback(
    async (from: string) => {
      const next = window.prompt('New note path (relative to vault)', from);
      if (next === null || next === from) return;
      try {
        await flushOpenNotes();
        await api.renameNote(vaultPath, from, next);
        setPath(next);
        setTitle(next.split('/').pop()?.replace(/\.md$/i, '') ?? 'Note');
        setStatus('Note renamed');
        autoBackup();
      } catch (error) {
        setStatus(`Rename failed: ${message(error)}`);
      }
    },
    [autoBackup, vaultPath],
  );

  const deleteNote = useCallback(
    async (target: string) => {
      if (!window.confirm(`Delete ${target}? This cannot be undone in Marknotes.`)) return;
      try {
        await flushOpenNotes().catch(() => undefined);
        await api.deleteNote(vaultPath, target);
        autoBackup();
        await getCurrentWindow().close();
      } catch (error) {
        setStatus(`Delete failed: ${message(error)}`);
      }
    },
    [autoBackup, vaultPath],
  );

  const handleMeta = useCallback((meta: NoteMeta) => {
    setTitle(meta.title);
  }, []);

  return (
    <div className="app-shell standalone-window">
      <header className="topbar standalone-topbar">
        <div className="brand">
          <span className="brand-mark">M</span>
          <div>
            <strong>{title}</strong>
            <small>{vaultPath.split(/[\\/]/).pop() || vaultPath}</small>
          </div>
        </div>
        <button
          type="button"
          className="button subtle"
          onClick={() => void getCurrentWindow().close()}
        >
          Close window
        </button>
      </header>
      <main className="editor-pane">
        {ready ? (
          <NoteTab
            vaultPath={vaultPath}
            path={path}
            allNotes={allNotes}
            onNoteMetaUpdated={handleMeta}
            onOpenNote={(next, heading) => {
              setPath(next);
              if (heading) setStatus(`Opened ${next}#${heading}`);
            }}
            onRename={(target) => void rename(target)}
            onDelete={(target) => void deleteNote(target)}
            onAutoBackup={autoBackup}
            onStatus={setStatus}
          />
        ) : (
          <div className="empty-state"><p>Loading note…</p></div>
        )}
      </main>
      <footer className="statusbar">
        <span className="status-message">{status}</span>
      </footer>
    </div>
  );
}

/** Entry point for `index.html?noteWindow=1&vault=...&note=...`. */
export function StandaloneNoteWindow() {
  const params = new URLSearchParams(window.location.search);
  const requestedVault = params.get('vault');
  const initialPath = params.get('note') ?? '';
  const [vaultPath, setVaultPath] = useState<string | null>(requestedVault);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (requestedVault) {
      void api.openVault(requestedVault).then((info) => setVaultPath(info.path)).catch((err: unknown) => {
        setError(message(err));
      });
      return;
    }
    void api.startupVault().then((info) => {
      if (info) setVaultPath(info.path);
      else setError('No vault is open in Marknotes.');
    }).catch((err: unknown) => setError(message(err)));
  }, [requestedVault]);

  if (error) {
    return (
      <div className="app-shell standalone-window">
        <div className="empty-state"><p>{error}</p></div>
      </div>
    );
  }
  if (!vaultPath) {
    return (
      <div className="app-shell standalone-window">
        <div className="empty-state"><p>Opening note…</p></div>
      </div>
    );
  }
  return <NoteWindow vaultPath={vaultPath} initialPath={initialPath} />;
}
