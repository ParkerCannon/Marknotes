import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import ColorPicker from './ColorPicker';
import Editor from './Editor';
import Preview from './Preview';
import { isNoteColor, normalizeNoteColor } from './noteColors';
import type { Note, NoteMeta } from './types';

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

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function NoteTab({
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
  const [note, setNote] = useState<Note | null>(null);
  const [preview, setPreview] = useState(false);
  const [colorMenuOpen, setColorMenuOpen] = useState(false);
  const [colorBusy, setColorBusy] = useState(false);
  const colorControlRef = useRef<HTMLDivElement | null>(null);
  const timers = useRef<Record<string, number>>({});
  const pending = useRef<Record<string, string>>({});
  const callbacks = useRef({ onNoteMetaUpdated, onStatus });
  callbacks.current = { onNoteMetaUpdated, onStatus };

  useEffect(() => {
    let cancelled = false;
    setNote(null);
    api
      .readNote(vaultPath, path)
      .then((loaded) => {
        if (!cancelled) {
          setNote(loaded);
          callbacks.current.onNoteMetaUpdated(loaded.meta);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) callbacks.current.onStatus(`Could not open note: ${message(error)}`);
      });
    return () => {
      cancelled = true;
      for (const timer of Object.values(timers.current)) window.clearTimeout(timer);
      timers.current = {};
    };
  }, [vaultPath, path]);

  const save = useCallback(
    async (notePath: string, content: string) => {
      if (timers.current[notePath]) {
        window.clearTimeout(timers.current[notePath]);
        delete timers.current[notePath];
      }
      delete pending.current[notePath];
      try {
        setStatusSaving();
        const meta = await api.writeNote(vaultPath, notePath, content);
        setNote((current) =>
          current && current.meta.path === notePath ? { ...current, meta, content } : current,
        );
        onNoteMetaUpdated(meta);
        onStatus(
          `Saved ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date())}`,
        );
        onAutoBackup();
      } catch (error) {
        onStatus(`Save failed: ${message(error)}`);
      }
    },
    [onAutoBackup, onNoteMetaUpdated, onStatus, vaultPath],
  );

  const setStatusSaving = () => onStatus('Saving…');

  const flush = useCallback(
    (notePath: string, content: string) => {
      void save(notePath, content);
    },
    [save],
  );

  const queueSave = useCallback(
    (notePath: string, content: string) => {
      pending.current[notePath] = content;
      if (timers.current[notePath]) window.clearTimeout(timers.current[notePath]);
      timers.current[notePath] = window.setTimeout(() => {
        const value = pending.current[notePath];
        delete pending.current[notePath];
        delete timers.current[notePath];
        if (value !== undefined) void save(notePath, value);
      }, SAVE_DELAY_MS);
    },
    [save],
  );

  const applyColor = useCallback(
    async (color: string | null) => {
      setColorBusy(true);
      try {
        if (pending.current[path] !== undefined) await save(path, pending.current[path]);
        await api.setNoteColor(vaultPath, path, color);
        const updated = await api.readNote(vaultPath, path);
        setNote(updated);
        onNoteMetaUpdated(updated.meta);
        setColorMenuOpen(false);
        onStatus(color ? `Note color set to ${color}` : 'Note color cleared');
        onAutoBackup();
      } catch (error) {
        onStatus(`Could not set note color: ${message(error)}`);
      } finally {
        setColorBusy(false);
      }
    },
    [onAutoBackup, onNoteMetaUpdated, onStatus, path, save, vaultPath],
  );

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

  const currentColor = isNoteColor(note?.meta.color) ? normalizeNoteColor(note.meta.color) : null;

  return (
    <>
      <div className="note-header">
        <div className="note-heading">
          <h1>{note?.meta.title ?? path.split('/').pop()?.replace(/\.md$/i, '') ?? 'Note'}</h1>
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
              disabled={colorBusy}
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
      {note && note.meta.tags.length > 0 && (
        <div className="tag-row">
          {note.meta.tags.map((tag) => (
            <span key={tag} className="tag-chip">#{tag}</span>
          ))}
        </div>
      )}
      {note && preview ? (
        <Preview
          root={vaultPath}
          path={path}
          content={note.content}
          notes={allNotes}
          heading={null}
          onOpenNote={(target, heading) => onOpenNote(target, heading)}
          onStatus={onStatus}
        />
      ) : note ? (
        <Editor
          key={path}
          path={path}
          content={note.content}
          focusToken={focusToken}
          onChange={queueSave}
          onFlush={flush}
        />
      ) : (
        <div className="empty-state">
          <p>Loading note…</p>
        </div>
      )}
    </>
  );
}
