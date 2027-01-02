import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import ColorPicker from './ColorPicker';
import Editor from './Editor';
import Preview from './Preview';
import { isNoteColor, normalizeNoteColor } from './noteColors';
import { noteKey, registerOpenNote, trackSave, waitForSave } from './noteSaves';
import type { NoteMeta } from './types';

const SAVE_DELAY_MS = 650;

interface NoteTabProps {
  vaultPath: string;
  path: string;
  allNotes: NoteMeta[];
  focusToken?: number;
  onNoteMetaUpdated: (meta: NoteMeta) => void;
  onOpenNote: (path: string, heading?: string | null) => void;
  onRename: (path: string) => void;
  onDelete: (path: string) => void;
  onAutoBackup: () => void;
  onStatus: (status: string) => void;
}

interface NoteSession {
  /** Hash of the file version the text is based on; null until loaded. */
  base: string | null;
  text: string;
  /** Edited text that is not on disk yet. */
  unsaved: string | null;
  timer: number;
  queue: Promise<void>;
  closed: boolean;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One open note. Each note gets its own instance, so text never crosses files. */
export default function NoteTab(props: NoteTabProps) {
  return <OpenNote key={noteKey(props.vaultPath, props.path)} {...props} />;
}

function OpenNote({
  vaultPath,
  path,
  allNotes,
  focusToken = 0,
  onNoteMetaUpdated,
  onOpenNote,
  onRename,
  onDelete,
  onAutoBackup,
  onStatus,
}: NoteTabProps) {
  const [meta, setMeta] = useState<NoteMeta | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [preview, setPreview] = useState(false);
  const [colorMenuOpen, setColorMenuOpen] = useState(false);
  const [colorBusy, setColorBusy] = useState(false);
  const colorControlRef = useRef<HTMLDivElement | null>(null);
  const session = useRef<NoteSession>({
    base: null,
    text: '',
    unsaved: null,
    timer: 0,
    queue: Promise.resolve(),
    closed: false,
  });
  const callbacks = useRef({ onNoteMetaUpdated, onAutoBackup, onStatus });
  callbacks.current = { onNoteMetaUpdated, onAutoBackup, onStatus };

  const save = useCallback((): Promise<void> => {
    const current = session.current;
    window.clearTimeout(current.timer);
    const run = async () => {
      const text = current.unsaved;
      if (text === null || current.base === null) return;
      callbacks.current.onStatus('Saving…');
      try {
        const saved = await api.writeNote(vaultPath, path, text, current.base);
        current.base = saved.hash;
        if (current.unsaved === text) current.unsaved = null;
        setMeta(saved);
        setSaveError(null);
        callbacks.current.onNoteMetaUpdated(saved);
        callbacks.current.onStatus(
          `Saved ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date())}`,
        );
        callbacks.current.onAutoBackup();
      } catch (error) {
        setSaveError(message(error));
        callbacks.current.onStatus(`Save failed: ${message(error)}`);
        throw error;
      }
    };
    if (current.unsaved === null) return current.queue.catch(() => undefined);
    const next = current.queue.then(run, run);
    current.queue = next;
    trackSave(noteKey(vaultPath, path), next);
    return next;
  }, [path, vaultPath]);

  const reload = useCallback(
    async (discardEdits = false) => {
      const current = session.current;
      await current.queue.catch(() => undefined);
      if (current.unsaved !== null && !discardEdits) return;
      const loaded = await api.readNote(vaultPath, path);
      if (current.closed || (current.unsaved !== null && !discardEdits)) return;
      if (loaded.meta.hash === current.base && current.unsaved === null) return;
      window.clearTimeout(current.timer);
      current.base = loaded.meta.hash;
      current.text = loaded.content;
      current.unsaved = null;
      setMeta(loaded.meta);
      setSaveError(null);
      setEditorVersion((value) => value + 1);
      callbacks.current.onNoteMetaUpdated(loaded.meta);
    },
    [path, vaultPath],
  );

  useEffect(() => {
    const current = session.current;
    current.closed = false;
    void (async () => {
      // A save from a tab that just closed must land before the note is read.
      await waitForSave(noteKey(vaultPath, path));
      try {
        const loaded = await api.readNote(vaultPath, path);
        if (current.closed) return;
        current.base = loaded.meta.hash;
        current.text = loaded.content;
        setMeta(loaded.meta);
        callbacks.current.onNoteMetaUpdated(loaded.meta);
      } catch (error) {
        if (current.closed) return;
        setLoadError(message(error));
        callbacks.current.onStatus(`Could not open note: ${message(error)}`);
      }
    })();
    const unregister = registerOpenNote(save);
    return () => {
      current.closed = true;
      unregister();
      if (current.unsaved === null) return;
      save().catch(async () => {
        if (current.unsaved === null) return;
        try {
          const copy = await api.saveNoteCopy(vaultPath, path, current.unsaved);
          callbacks.current.onStatus(`Your edits were saved separately as ${copy.path}`);
        } catch (error) {
          callbacks.current.onStatus(`Could not save your edits to ${path}: ${message(error)}`);
        }
      });
    };
  }, [path, save, vaultPath]);

  const listedHash = allNotes.find((note) => note.path === path)?.hash;
  useEffect(() => {
    if (session.current.base === null || !listedHash || listedHash === session.current.base) return;
    reload().catch(() => undefined);
  }, [listedHash, reload]);

  useEffect(() => {
    // Picks up edits made in another window or app while this one was inactive.
    const onFocus = () => {
      if (session.current.base !== null) reload().catch(() => undefined);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reload]);

  const handleChange = useCallback(
    (text: string) => {
      const current = session.current;
      current.text = text;
      current.unsaved = text;
      window.clearTimeout(current.timer);
      current.timer = window.setTimeout(() => void save().catch(() => undefined), SAVE_DELAY_MS);
    },
    [save],
  );

  const applyColor = useCallback(
    async (color: string | null) => {
      setColorBusy(true);
      try {
        await save();
        await api.setNoteColor(vaultPath, path, color);
        await reload();
        setColorMenuOpen(false);
        onStatus(color ? `Note color set to ${color}` : 'Note color cleared');
        onAutoBackup();
      } catch (error) {
        onStatus(`Could not set note color: ${message(error)}`);
      } finally {
        setColorBusy(false);
      }
    },
    [onAutoBackup, onStatus, path, reload, save, vaultPath],
  );

  const keepMineAsCopy = async () => {
    const text = session.current.unsaved;
    if (text === null) return;
    try {
      const copy = await api.saveNoteCopy(vaultPath, path, text);
      session.current.unsaved = null;
      setSaveError(null);
      onStatus(`Your edits were saved separately as ${copy.path}`);
      onOpenNote(copy.path);
    } catch (error) {
      onStatus(`Could not save a copy: ${message(error)}`);
    }
  };

  useEffect(() => {
    if (!colorMenuOpen) return;
    const onDown = (event: PointerEvent) => {
      if (!colorControlRef.current?.contains(event.target as Node | null)) {
        setColorMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setColorMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [colorMenuOpen]);

  const currentColor = isNoteColor(meta?.color) ? normalizeNoteColor(meta.color) : null;

  return (
    <>
      <div className="note-header">
        <div className="note-heading">
          <h1>{meta?.title ?? path.split('/').pop()?.replace(/\.md$/i, '') ?? 'Note'}</h1>
          <span className="note-path">{path}</span>
        </div>
        <div className="note-actions">
          <button
            type="button"
            className="button subtle"
            onClick={() => setPreview((value) => !value)}
          >
            {preview ? 'Source' : 'Preview'}
          </button>
          <div className="note-color-control" ref={colorControlRef}>
            <button
              type="button"
              className="icon-button color-picker-button"
              onClick={() => setColorMenuOpen((open) => !open)}
              disabled={colorBusy || !meta}
              aria-label="Note color"
              aria-expanded={colorMenuOpen}
              aria-haspopup="menu"
              title="Note color"
            >
              <span
                className="color-swatch-current"
                style={{ backgroundColor: currentColor ?? 'var(--muted)' }}
              />
            </button>
            {colorMenuOpen && (
              <ColorPicker
                current={currentColor}
                title="Note color"
                onChoose={(next) => void applyColor(next)}
              />
            )}
          </div>
          <button type="button" className="button subtle" onClick={() => onRename(path)}>
            Rename
          </button>
          <button type="button" className="button danger" onClick={() => onDelete(path)}>
            Delete
          </button>
        </div>
      </div>
      {saveError && (
        <div className="save-error" role="alert">
          <span>
            {saveError.startsWith('Note changed on disk')
              ? 'This note changed outside this tab, so your latest edits are not saved yet.'
              : `Your latest edits are not saved yet: ${saveError}`}
          </span>
          <button type="button" className="button subtle" onClick={() => void keepMineAsCopy()}>
            Save mine as a copy
          </button>
          <button
            type="button"
            className="button subtle"
            onClick={() => reload(true).catch((error) => onStatus(`Could not reload note: ${message(error)}`))}
          >
            Discard mine and reload
          </button>
        </div>
      )}
      {meta && meta.tags.length > 0 && (
        <div className="tag-row">
          {meta.tags.map((tag) => (
            <span key={tag} className="tag-chip">#{tag}</span>
          ))}
        </div>
      )}
      {meta && preview ? (
        <Preview
          root={vaultPath}
          path={path}
          content={session.current.text}
          notes={allNotes}
          heading={null}
          onOpenNote={(target, heading) => onOpenNote(target, heading)}
          onStatus={onStatus}
        />
      ) : meta ? (
        <Editor
          key={editorVersion}
          content={session.current.text}
          focusToken={focusToken}
          onChange={handleChange}
        />
      ) : (
        <div className="empty-state">
          <p>{loadError ? `Could not open note: ${loadError}` : 'Loading note…'}</p>
        </div>
      )}
    </>
  );
}
