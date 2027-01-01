import { useId, useMemo, useState, type DragEvent } from 'react';
import { NOTE_COLORS, isNoteColor, normalizeNoteColor } from './noteColors';
import type { FolderMeta, NoteMeta } from './types';

interface FolderNode extends FolderMeta {
  folders: FolderNode[];
  notes: NoteMeta[];
  noteCount: number;
}

interface FileTree {
  folders: FolderNode[];
  notes: NoteMeta[];
  folderCount: number;
}

interface FolderTreeProps {
  folders: FolderMeta[];
  notes: NoteMeta[];
  activePath: string | null;
  collapsedFolders: ReadonlySet<string>;
  onToggleFolder: (path: string) => void;
  onOpenNote: (path: string) => void;
  onMoveFolder: (from: string, toParent: string | null) => void;
  onMoveNote: (from: string, toFolder: string | null) => void;
  onSetFolderColor: (folder: string, color: string | null) => void;
}

type DragItem = { kind: 'folder' | 'note'; path: string };

function compareText(a: string, b: string): number {
  const insensitive = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  if (insensitive !== 0) return insensitive;
  return a < b ? -1 : a > b ? 1 : 0;
}

function parentPath(path: string): string | null {
  const slash = path.lastIndexOf('/');
  return slash > 0 ? path.slice(0, slash) : null;
}

function buildFileTree(folders: FolderMeta[], notes: NoteMeta[]): FileTree {
  const nodes = new Map<string, FolderNode>();
  for (const folder of folders) {
    if (!folder.path) continue;
    nodes.set(folder.path, {
      ...folder,
      parent: parentPath(folder.path),
      folders: [],
      notes: [],
      noteCount: 0,
    });
  }

  const rootFolders: FolderNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent ? nodes.get(node.parent) : undefined;
    if (parent) parent.folders.push(node);
    else rootFolders.push(node);
  }

  const rootNotes: NoteMeta[] = [];
  for (const note of notes) {
    const parent = parentPath(note.path);
    const folder = parent ? nodes.get(parent) : undefined;
    if (folder) folder.notes.push(note);
    else rootNotes.push(note);
  }

  const sortFolder = (folder: FolderNode): number => {
    folder.folders.sort((a, b) => compareText(a.name, b.name) || compareText(a.path, b.path));
    folder.notes.sort((a, b) => compareText(a.title, b.title) || compareText(a.path, b.path));
    let total = folder.notes.length;
    for (const child of folder.folders) total += sortFolder(child);
    folder.noteCount = total;
    return total;
  };

  rootFolders.sort((a, b) => compareText(a.name, b.name) || compareText(a.path, b.path));
  for (const folder of rootFolders) sortFolder(folder);
  rootNotes.sort((a, b) => compareText(a.title, b.title) || compareText(a.path, b.path));

  return { folders: rootFolders, notes: rootNotes, folderCount: nodes.size };
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function FolderIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open ? (
        <>
          <path d="M3.5 8V7.5A2.5 2.5 0 0 1 6 5h3.2l2 2h6.3A2.5 2.5 0 0 1 20 9.5V11" />
          <path d="M4.1 18.2 6.1 11h15.3l-2.2 7.2a1.5 1.5 0 0 1-1.4 1.1H5.5a1.5 1.5 0 0 1-1.4-1.1z" />
        </>
      ) : (
        <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.2l2 2H18a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5z" />
      )}
    </svg>
  );
}

function NoteIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 3.5h6.8l4.7 4.7V19A1.5 1.5 0 0 1 17 20.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z" />
      <path d="M13.5 3.5v4.7h5" />
      <path d="M8.8 12.2h6.4M8.8 15.7h6.4" />
    </svg>
  );
}

const FOLDER_MIME = 'application/x-marknotes-folder';
const NOTE_MIME = 'application/x-marknotes-note';
const FOLDER_TEXT = 'marknotes-folder:';
const NOTE_TEXT = 'marknotes-note:';

function startDrag(event: DragEvent, item: DragItem) {
  const text = `${item.kind === 'folder' ? FOLDER_TEXT : NOTE_TEXT}${item.path}`;
  event.dataTransfer.setData(item.kind === 'folder' ? FOLDER_MIME : NOTE_MIME, item.path);
  // WebView2/Chromium reliably preserves text/plain across dragover/drop.
  event.dataTransfer.setData('text/plain', text);
  event.dataTransfer.effectAllowed = 'move';
}

function readDrag(event: DragEvent): DragItem | null {
  const folder = event.dataTransfer.getData(FOLDER_MIME);
  if (folder) return { kind: 'folder', path: folder };
  const note = event.dataTransfer.getData(NOTE_MIME);
  if (note) return { kind: 'note', path: note };
  const plain = event.dataTransfer.getData('text/plain');
  if (plain.startsWith(FOLDER_TEXT)) return { kind: 'folder', path: plain.slice(FOLDER_TEXT.length) };
  if (plain.startsWith(NOTE_TEXT)) return { kind: 'note', path: plain.slice(NOTE_TEXT.length) };
  return null;
}

function hasDragType(event: DragEvent): boolean {
  const types = Array.from(event.dataTransfer.types);
  return (
    types.includes(FOLDER_MIME)
    || types.includes(NOTE_MIME)
    || types.includes('text/plain')
  );
}

function canDrop(drag: DragItem | null, target: string): boolean {
  if (!drag) return false;
  if (drag.kind === 'folder') {
    return drag.path !== target && !target.startsWith(`${drag.path}/`);
  }
  return parentPath(drag.path) !== target;
}

interface FolderBranchProps {
  node: FolderNode;
  allFolders: FolderMeta[];
  activePath: string | null;
  collapsedFolders: ReadonlySet<string>;
  drag: DragItem | null;
  dropTarget: string | null;
  setDropTarget: (path: string | null) => void;
  onBeginDrag: (item: DragItem | null) => void;
  onToggleFolder: (path: string) => void;
  onOpenNote: (path: string) => void;
  onMoveFolder: (from: string, toParent: string | null) => void;
  onMoveNote: (from: string, toFolder: string | null) => void;
  onSetFolderColor: (folder: string, color: string | null) => void;
}

function TreeNote({
  note,
  activePath,
  onBeginDrag,
  onOpenNote,
}: {
  note: NoteMeta;
  activePath: string | null;
  onBeginDrag: (item: DragItem | null) => void;
  onOpenNote: (path: string) => void;
}) {
  const active = note.path === activePath;
  return (
    <li
      className="tree-note"
      draggable
      onDragStart={(event) => {
        const item = { kind: 'note' as const, path: note.path };
        startDrag(event, item);
        onBeginDrag(item);
      }}
      onDragEnd={() => onBeginDrag(null)}
    >
      <button
        type="button"
        className={`tree-note-row ${active ? 'is-active' : ''}`}
        onClick={() => onOpenNote(note.path)}
        aria-current={active ? 'page' : undefined}
        title={`${note.title} · ${note.path}`}
      >
        <span className="tree-note-icon" aria-hidden="true">
          {isNoteColor(note.color) ? (
            <span className="tree-note-dot" style={{ backgroundColor: normalizeNoteColor(note.color) }} />
          ) : (
            <NoteIcon />
          )}
        </span>
        <span className="tree-note-title">{note.title}</span>
      </button>
    </li>
  );
}

function ColorSwatches({
  current,
  onChoose,
}: {
  current: string | null;
  onChoose: (color: string | null) => void;
}) {
  return (
    <div className="folder-color-swatches">
      {NOTE_COLORS.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`color-swatch ${current === option.value ? 'is-selected' : ''}`}
          style={{ backgroundColor: option.value }}
          title={option.label}
          aria-label={`${option.label} (${option.value})`}
          onClick={() => onChoose(option.value)}
        />
      ))}
      <button type="button" className="link-button folder-color-clear" onClick={() => onChoose(null)}>
        None
      </button>
    </div>
  );
}

function FolderBranch({
  node,
  allFolders,
  activePath,
  collapsedFolders,
  drag,
  dropTarget,
  setDropTarget,
  onBeginDrag,
  onToggleFolder,
  onOpenNote,
  onMoveFolder,
  onMoveNote,
  onSetFolderColor,
}: FolderBranchProps) {
  const rawId = useId();
  const childrenId = `folder-children-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const menuOpen = menuPosition !== null;
  const expanded = !collapsedFolders.has(node.path);
  const countLabel = `${node.noteCount} ${node.noteCount === 1 ? 'note' : 'notes'}`;
  const empty = node.folders.length === 0 && node.notes.length === 0;
  const color = isNoteColor(node.color) ? normalizeNoteColor(node.color) : null;
  const validDrop = canDrop(drag, node.path);
  const isDrop = dropTarget === node.path && validDrop;
  const destinations = allFolders.filter(
    (folder) => folder.path !== node.path && !folder.path.startsWith(`${node.path}/`),
  );

  const openMenu = (clientX: number, clientY: number) => {
    if (menuOpen) {
      setMenuPosition(null);
      return;
    }
    setMenuPosition({
      top: Math.min(clientY + 4, Math.max(8, window.innerHeight - 320)),
      left: Math.min(clientX - 180, Math.max(8, window.innerWidth - 228)),
    });
  };

  const handleDragOver = (event: DragEvent) => {
    if (!hasDragType(event) && !drag) return;
    event.preventDefault();
    const allowed = canDrop(drag, node.path);
    event.dataTransfer.dropEffect = allowed ? 'move' : 'none';
    if (allowed) setDropTarget(node.path);
    else if (dropTarget === node.path) setDropTarget(null);
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    onBeginDrag(null);
    const item = readDrag(event) ?? drag;
    if (!item || !canDrop(item, node.path)) return;
    if (item.kind === 'folder') onMoveFolder(item.path, node.path);
    else onMoveNote(item.path, node.path);
  };

  return (
    <li className="folder-node">
      <div
        className={`folder-line ${isDrop ? 'is-drop-target' : ''}`}
        draggable
        onDragStart={(event) => {
          if ((event.target as HTMLElement).closest('.folder-more, .folder-menu')) {
            event.preventDefault();
            return;
          }
          const item = { kind: 'folder' as const, path: node.path };
          startDrag(event, item);
          onBeginDrag(item);
        }}
        onDragEnd={() => {
          onBeginDrag(null);
          setDropTarget(null);
        }}
        onDragOver={handleDragOver}
        onDragLeave={() => {
          if (dropTarget === node.path) setDropTarget(null);
        }}
        onDrop={handleDrop}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu(event.clientX, event.clientY);
        }}
      >
        <button
          type="button"
          className="folder-row"
          aria-expanded={expanded}
          aria-controls={childrenId}
          aria-label={`${node.name}, ${countLabel}`}
          onClick={() => onToggleFolder(node.path)}
          title={`${node.path} · ${countLabel}`}
        >
          <span className="folder-chevron" aria-hidden="true">
            <ChevronIcon />
          </span>
          <span className="folder-icon" style={color ? { color } : undefined} aria-hidden="true">
            <FolderIcon open={expanded} />
          </span>
          <span className="folder-name">{node.name}</span>
          <span className="folder-count" aria-hidden="true">
            {node.noteCount}
          </span>
        </button>
        <button
          type="button"
          className="folder-more"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            openMenu(rect.right, rect.bottom);
          }}
          aria-label={`Options for ${node.name}`}
          aria-expanded={menuOpen}
          title="Move or color folder"
        >
          ⋯
        </button>
        {menuOpen && (
          <div
            className="folder-menu"
            role="menu"
            aria-label={`${node.name} options`}
            style={{ top: menuPosition.top, left: menuPosition.left }}
          >
            <span className="folder-menu-title">Move to…</span>
            <div className="folder-menu-destinations">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuPosition(null);
                  onMoveFolder(node.path, null);
                }}
              >
                Vault root
              </button>
              {destinations.map((dest) => (
                <button
                  key={dest.path}
                  type="button"
                  role="menuitem"
                  title={dest.path}
                  onClick={() => {
                    setMenuPosition(null);
                    onMoveFolder(node.path, dest.path);
                  }}
                >
                  {dest.name}
                </button>
              ))}
            </div>
            <span className="folder-menu-title">Folder color</span>
            <ColorSwatches
              current={color}
              onChoose={(next) => {
                setMenuPosition(null);
                onSetFolderColor(node.path, next);
              }}
            />
          </div>
        )}
      </div>
      <ul id={childrenId} className="folder-children" hidden={!expanded}>
        {node.folders.map((child) => (
          <FolderBranch
            key={child.path}
            node={child}
            allFolders={allFolders}
            activePath={activePath}
            collapsedFolders={collapsedFolders}
            drag={drag}
            dropTarget={dropTarget}
            setDropTarget={setDropTarget}
            onBeginDrag={onBeginDrag}
            onToggleFolder={onToggleFolder}
            onOpenNote={onOpenNote}
            onMoveFolder={onMoveFolder}
            onMoveNote={onMoveNote}
            onSetFolderColor={onSetFolderColor}
          />
        ))}
        {node.notes.map((note) => (
          <TreeNote key={note.path} note={note} activePath={activePath} onBeginDrag={onBeginDrag} onOpenNote={onOpenNote} />
        ))}
        {empty && <li className="folder-empty">Empty folder</li>}
      </ul>
    </li>
  );
}

export default function FolderTree({
  folders,
  notes,
  activePath,
  collapsedFolders,
  onToggleFolder,
  onOpenNote,
  onMoveFolder,
  onMoveNote,
  onSetFolderColor,
}: FolderTreeProps) {
  const tree = useMemo(() => buildFileTree(folders, notes), [folders, notes]);
  const [drag, setDrag] = useState<DragItem | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const handleRootDrop = (event: DragEvent) => {
    event.preventDefault();
    setDropTarget(null);
    const item = readDrag(event) ?? drag;
    setDrag(null);
    if (!item) return;
    if (item.kind === 'folder') onMoveFolder(item.path, null);
    else onMoveNote(item.path, null);
  };

  if (tree.folderCount === 0 && tree.notes.length === 0) {
    return <p className="empty-list">No notes or folders yet. Create one to get started.</p>;
  }

  return (
    <ul
      className={`file-tree ${drag ? 'is-dragging' : ''}`}
      aria-label="Vault folders and notes"
      onDragOver={(event) => {
        if (drag || hasDragType(event)) event.preventDefault();
      }}
      onDrop={handleRootDrop}
    >
      {tree.folders.map((folder) => (
        <FolderBranch
          key={folder.path}
          node={folder}
          allFolders={folders}
          activePath={activePath}
          collapsedFolders={collapsedFolders}
          drag={drag}
          dropTarget={dropTarget}
          setDropTarget={setDropTarget}
          onBeginDrag={setDrag}
          onToggleFolder={onToggleFolder}
          onOpenNote={onOpenNote}
          onMoveFolder={onMoveFolder}
          onMoveNote={onMoveNote}
          onSetFolderColor={onSetFolderColor}
        />
      ))}
      {tree.notes.map((note) => (
        <TreeNote key={note.path} note={note} activePath={activePath} onBeginDrag={setDrag} onOpenNote={onOpenNote} />
      ))}
      {drag && (drag.kind === 'folder' ? drag.path.includes('/') : parentPath(drag.path) !== null) && (
        <li
          className={`root-drop-zone ${dropTarget === '' ? 'is-drop-target' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            setDropTarget('');
          }}
          onDragLeave={() => {
            if (dropTarget === '') setDropTarget(null);
          }}
          onDrop={(event) => {
            event.stopPropagation();
            handleRootDrop(event);
          }}
        >
          Move to vault root
        </li>
      )}
    </ul>
  );
}
