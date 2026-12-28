import { useId, useMemo } from 'react';
import { isNoteColor, normalizeNoteColor } from './noteColors';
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
}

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
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function FolderIcon({ open }: { open: boolean }) {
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
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 3.5h6.8l4.7 4.7V19A1.5 1.5 0 0 1 17 20.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z" />
      <path d="M13.5 3.5v4.7h5" />
      <path d="M8.8 12.2h6.4M8.8 15.7h6.4" />
    </svg>
  );
}

interface FolderBranchProps {
  node: FolderNode;
  activePath: string | null;
  collapsedFolders: ReadonlySet<string>;
  onToggleFolder: (path: string) => void;
  onOpenNote: (path: string) => void;
}

function TreeNote({
  note,
  activePath,
  onOpenNote,
}: {
  note: NoteMeta;
  activePath: string | null;
  onOpenNote: (path: string) => void;
}) {
  const active = note.path === activePath;
  return (
    <li className="tree-note">
      <button
        type="button"
        className={`tree-note-row ${active ? 'is-active' : ''}`}
        onClick={() => onOpenNote(note.path)}
        aria-current={active ? 'page' : undefined}
        title={`${note.title} · ${note.path}`}
      >
        <span className="tree-note-icon" aria-hidden="true">
          {isNoteColor(note.color) ? (
            <span
              className="tree-note-dot"
              style={{ backgroundColor: normalizeNoteColor(note.color) }}
            />
          ) : (
            <NoteIcon />
          )}
        </span>
        <span className="tree-note-title">{note.title}</span>
      </button>
    </li>
  );
}

function FolderBranch({
  node,
  activePath,
  collapsedFolders,
  onToggleFolder,
  onOpenNote,
}: FolderBranchProps) {
  const rawId = useId();
  const childrenId = `folder-children-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const expanded = !collapsedFolders.has(node.path);
  const countLabel = `${node.noteCount} ${node.noteCount === 1 ? 'note' : 'notes'}`;
  const empty = node.folders.length === 0 && node.notes.length === 0;

  return (
    <li className="folder-node">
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
        <span className="folder-icon" aria-hidden="true">
          <FolderIcon open={expanded} />
        </span>
        <span className="folder-name">{node.name}</span>
        <span className="folder-count" aria-hidden="true">
          {node.noteCount}
        </span>
      </button>
      <ul id={childrenId} className="folder-children" hidden={!expanded}>
        {node.folders.map((child) => (
          <FolderBranch
            key={child.path}
            node={child}
            activePath={activePath}
            collapsedFolders={collapsedFolders}
            onToggleFolder={onToggleFolder}
            onOpenNote={onOpenNote}
          />
        ))}
        {node.notes.map((note) => (
          <TreeNote key={note.path} note={note} activePath={activePath} onOpenNote={onOpenNote} />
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
}: FolderTreeProps) {
  const tree = useMemo(() => buildFileTree(folders, notes), [folders, notes]);

  if (tree.folderCount === 0 && tree.notes.length === 0) {
    return <p className="empty-list">No notes or folders yet. Create one to get started.</p>;
  }

  return (
    <ul className="file-tree" aria-label="Vault folders and notes">
      {tree.folders.map((folder) => (
        <FolderBranch
          key={folder.path}
          node={folder}
          activePath={activePath}
          collapsedFolders={collapsedFolders}
          onToggleFolder={onToggleFolder}
          onOpenNote={onOpenNote}
        />
      ))}
      {tree.notes.map((note) => (
        <TreeNote key={note.path} note={note} activePath={activePath} onOpenNote={onOpenNote} />
      ))}
    </ul>
  );
}
