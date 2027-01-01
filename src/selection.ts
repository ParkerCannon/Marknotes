import type { FolderMeta } from './types';

export type SelectionKind = 'note' | 'folder';

export interface SelectionItem {
  kind: SelectionKind;
  path: string;
}

export function selectionKey(item: SelectionItem): string {
  return `${item.kind}:${item.path}`;
}

export function sameItem(a: SelectionItem, b: SelectionItem): boolean {
  return a.kind === b.kind && a.path === b.path;
}

export function isSelected(selection: readonly SelectionItem[], item: SelectionItem): boolean {
  return selection.some((entry) => sameItem(entry, item));
}

/** Dedupes selection and drops descendants covered by a selected folder. */
export function normalizeSelection(items: readonly SelectionItem[]): SelectionItem[] {
  const unique = new Map<string, SelectionItem>();
  for (const item of items) {
    if (item.path) unique.set(selectionKey(item), item);
  }
  const folders = [...unique.values()]
    .filter((item) => item.kind === 'folder')
    .map((item) => item.path)
    .sort((a, b) => a.length - b.length);
  return [...unique.values()].filter((item) =>
    !folders.some((folder) => item.path.startsWith(`${folder}/`)),
  );
}

export function toggleSelection(selection: readonly SelectionItem[], item: SelectionItem): SelectionItem[] {
  return isSelected(selection, item)
    ? selection.filter((entry) => !sameItem(entry, item))
    : normalizeSelection([...selection, item]);
}

export function parentOfPath(path: string): string | null {
  const slash = path.lastIndexOf('/');
  return slash > 0 ? path.slice(0, slash) : null;
}

/** Folders that are valid destinations for every item in the selection. */
export function validMoveDestinations(
  selection: readonly SelectionItem[],
  folders: readonly FolderMeta[],
): FolderMeta[] {
  const items = normalizeSelection(selection);
  if (items.length === 0) return [];
  return folders.filter((folder) =>
    items.every((item) =>
      item.kind === 'folder'
        ? folder.path !== item.path && !folder.path.startsWith(`${item.path}/`)
        : parentOfPath(item.path) !== folder.path,
    ),
  );
}

/** Turns a right-click target into the selection the context menu should act on. */
export function menuSelection(
  selection: readonly SelectionItem[],
  target: SelectionItem,
): SelectionItem[] {
  const normalized = normalizeSelection(selection);
  return isSelected(normalized, target) ? normalized : normalizeSelection([target]);
}
