import { useEffect, useRef } from 'react';
import ColorPicker from './ColorPicker';
import { selectionKey, validMoveDestinations, type SelectionItem } from './selection';
import type { FolderMeta } from './types';

interface ItemContextMenuProps {
  x: number;
  y: number;
  selection: SelectionItem[];
  folders: FolderMeta[];
  colors: ReadonlyMap<string, string | null>;
  onClose: () => void;
  onOpenNote: (path: string) => void;
  onOpenInNewTabs: (paths: string[]) => void;
  onOpenInNewWindow: (paths: string[]) => void;
  onOpenExternally: (paths: string[]) => void;
  onSetColor: (selection: SelectionItem[], color: string | null) => void;
  onMove: (selection: SelectionItem[], toParent: string | null) => void;
  onDelete: (selection: SelectionItem[]) => void;
  onFocusFolder?: (folder: string) => void;
}

function labelFor(item: SelectionItem): string {
  const name = item.path.split('/').pop() ?? item.path;
  return item.kind === 'note' ? name.replace(/\.md$/i, '') : name;
}

export default function ItemContextMenu({
  x,
  y,
  selection,
  folders,
  colors,
  onClose,
  onOpenNote,
  onOpenInNewTabs,
  onOpenInNewWindow,
  onOpenExternally,
  onSetColor,
  onMove,
  onDelete,
  onFocusFolder,
}: ItemContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node | null)) onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [onClose]);

  const notes = selection.filter((item) => item.kind === 'note').map((item) => item.path);
  const single = selection.length === 1 ? selection[0] : null;
  const currentColor = single ? colors.get(selectionKey(single)) ?? null : null;
  const destinations = validMoveDestinations(selection, folders);
  const top = Math.min(y + 4, Math.max(8, window.innerHeight - 410));
  const left = Math.min(x, Math.max(8, window.innerWidth - 244));

  return (
    <div
      ref={menuRef}
      className="item-context-menu"
      role="menu"
      aria-label={single ? `${labelFor(single)} options` : `${selection.length} items options`}
      style={{ top, left }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="graph-context-head">
        <strong>{single ? labelFor(single) : `${selection.length} items selected`}</strong>
        <small>{single ? single.kind : 'mixed'}</small>
      </div>

      {notes.length > 0 && (
        <div className="context-menu-section">
          {notes.length === 1 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { onOpenNote(notes[0]); onClose(); }}
            >
              Open note
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => { onOpenInNewTabs(notes); onClose(); }}
          >
            {notes.length === 1 ? 'Open in new tab' : `Open ${notes.length} notes in new tabs`}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { onOpenInNewWindow(notes); onClose(); }}
          >
            Open in new Marknotes window{notes.length > 1 ? 's' : ''}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { onOpenExternally(notes); onClose(); }}
          >
            Open in external app
          </button>
          {single?.kind === 'folder' && onFocusFolder && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { onFocusFolder(single.path); onClose(); }}
            >
              Focus folder in graph
            </button>
          )}
        </div>
      )}
      {single?.kind === 'folder' && onFocusFolder && notes.length === 0 && (
        <div className="context-menu-section">
          <button
            type="button"
            role="menuitem"
            onClick={() => { onFocusFolder(single.path); onClose(); }}
          >
            Focus folder in graph
          </button>
        </div>
      )}

      <ColorPicker
        current={currentColor}
        title="Color"
        onChoose={(color) => { onSetColor(selection, color); onClose(); }}
      />

      <span className="folder-menu-title">Move to…</span>
      <div className="graph-context-destinations">
        <button
          type="button"
          role="menuitem"
          onClick={() => { onMove(selection, null); onClose(); }}
        >
          Vault root
        </button>
        {destinations.map((folder) => (
          <button
            key={folder.path}
            type="button"
            role="menuitem"
            title={folder.path}
            onClick={() => { onMove(selection, folder.path); onClose(); }}
          >
            {folder.name}
          </button>
        ))}
      </div>

      <div className="context-menu-section is-danger">
        <button
          type="button"
          role="menuitem"
          onClick={() => { onDelete(selection); onClose(); }}
        >
          {single ? `Delete ${single.kind}` : `Delete ${selection.length} items`}
        </button>
      </div>
    </div>
  );
}
