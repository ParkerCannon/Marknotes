import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from 'react';
import AssistantView from './AssistantView';
import BackupView from './BackupView';
import CanvasView from './CanvasView';
import GraphView from './GraphView';
import NoteTab from './NoteTab';
import QueryView from './QueryView';
import { isNoteColor, normalizeNoteColor } from './noteColors';
import type { SelectionItem } from './selection';
import type { Theme } from './theme';
import type {
  NoteMeta,
  VaultInfo,
  WorkspacePane,
  WorkspaceState,
  WorkspaceTab,
} from './types';
import {
  closeOtherTabs,
  closeTab,
  moveTab,
  openBlankTab,
  openNoteTab,
  setActiveTab,
  splitActivePane,
} from './workspaceOps';

const TAB_MIME = 'application/x-marknotes-tab';
const TAB_TEXT = 'marknotes-tab:';

interface DragTab {
  id: string;
  fromPaneId: string;
}

interface TabDrop {
  paneId: string;
  targetId: string | null;
  side: 'before' | 'after';
}

interface TabWorkspaceProps {
  vaultPath: string;
  workspace: WorkspaceState;
  onWorkspaceChange: (next: WorkspaceState) => void;
  allNotes: NoteMeta[];
  theme: Theme;
  graphRevision: number;
  focusToken: number;
  activeNotePath: string | null;
  selection: readonly SelectionItem[];
  onSelect: (items: SelectionItem[]) => void;
  onContextMenu: (x: number, y: number, item: SelectionItem) => void;
  graphFocusRequest?: { path: string; token: number } | null;
  onNoteMetaUpdated: (meta: NoteMeta) => void;
  onRenameNote: (path: string) => void;
  onDeleteNote: (path: string) => void;
  onAutoBackup: () => void;
  onVaultOpened: (info: VaultInfo) => void;
  onStatus: (status: string) => void;
}

function startTabDrag(event: DragEvent, item: DragTab) {
  const raw = JSON.stringify(item);
  event.dataTransfer.setData(TAB_MIME, raw);
  event.dataTransfer.setData('text/plain', `${TAB_TEXT}${raw}`);
  event.dataTransfer.effectAllowed = 'move';
}

function readTabDrag(event: DragEvent): DragTab | null {
  const raw = event.dataTransfer.getData(TAB_MIME)
    || event.dataTransfer.getData('text/plain').replace(new RegExp(`^${TAB_TEXT}`), '');
  if (!raw.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw) as DragTab;
    return typeof parsed.id === 'string' && typeof parsed.fromPaneId === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function tabColorFor(tab: WorkspaceTab, allNotes: NoteMeta[]): string | null {
  const raw = tab.kind === 'note' ? allNotes.find((note) => note.path === tab.path)?.color ?? null : null;
  return isNoteColor(raw) ? normalizeNoteColor(raw) : null;
}

function tabLabel(tab: WorkspaceTab, allNotes: NoteMeta[]): string {
  if (tab.kind === 'note') {
    return allNotes.find((note) => note.path === tab.path)?.title
      ?? tab.path?.split('/').pop()?.replace(/\.md$/i, '')
      ?? 'Note';
  }
  if (tab.kind === 'blank') return 'New tab';
  return tab.kind.charAt(0).toUpperCase() + tab.kind.slice(1);
}

export default function TabWorkspace({
  vaultPath,
  workspace,
  onWorkspaceChange,
  allNotes,
  theme,
  graphRevision,
  focusToken,
  activeNotePath,
  selection,
  onSelect,
  onContextMenu,
  graphFocusRequest,
  onNoteMetaUpdated,
  onRenameNote,
  onDeleteNote,
  onAutoBackup,
  onVaultOpened,
  onStatus,
}: TabWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [paneDropTarget, setPaneDropTarget] = useState<string | null>(null);
  const [tabDrop, setTabDrop] = useState<TabDrop | null>(null);
  const [draggingTab, setDraggingTab] = useState<DragTab | null>(null);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; paneId: string; tabId: string } | null>(null);

  useEffect(() => {
    if (!tabMenu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (event.target instanceof Element && event.target.closest('.tab-menu')) return;
      setTabMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [tabMenu]);

  const hasTabDrag = (event: DragEvent) => {
    const types = Array.from(event.dataTransfer.types);
    if (types.includes(TAB_MIME)) return true;
    if (draggingTab) return true;
    return types.includes('text/plain')
      && event.dataTransfer.getData('text/plain').startsWith(TAB_TEXT);
  };

  const startDividerDrag = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const vertical = window.innerWidth <= 760;

    const onMove = (move: globalThis.PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const ratio = vertical
        ? (move.clientY - rect.top) / Math.max(1, rect.height)
        : (move.clientX - rect.left) / Math.max(1, rect.width);
      onWorkspaceChange({
        ...workspace,
        splitRatio: Math.min(0.75, Math.max(0.25, ratio)),
      });
    };
    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const dropTab = (event: DragEvent, pane: WorkspacePane) => {
    event.preventDefault();
    event.stopPropagation();
    setPaneDropTarget(null);
    setTabDrop(null);
    setDraggingTab(null);
    const dragged = readTabDrag(event) ?? draggingTab;
    if (!dragged) return;
    const remaining = pane.tabs.filter((item) => item.id !== dragged.id);
    const firstMovable = remaining.findIndex((item) => !item.pinned);
    const floor = firstMovable < 0 ? remaining.length : firstMovable;
    let insertAt = remaining.length;
    if (tabDrop?.paneId === pane.id && tabDrop.targetId) {
      const targetIndex = remaining.findIndex((item) => item.id === tabDrop.targetId);
      if (targetIndex >= 0) {
        insertAt = targetIndex + (tabDrop.side === 'after' ? 1 : 0);
      }
    }
    insertAt = Math.max(floor, Math.min(insertAt, remaining.length));
    onWorkspaceChange(moveTab(workspace, dragged.id, dragged.fromPaneId, pane.id, insertAt));
  };

  const clearDrag = () => {
    setDraggingTab(null);
    setTabDrop(null);
    setPaneDropTarget(null);
  };

  const renderPaneBody = (pane: WorkspacePane) => {
    const openNote = (path: string) =>
      onWorkspaceChange(openNoteTab({ ...workspace, activePaneId: pane.id }, path));
    const tab = pane.tabs.find((item) => item.id === pane.activeTabId) ?? null;
    if (!tab) {
      return (
        <div className="pane-empty">
          <p>Open a note or view in this pane.</p>
        </div>
      );
    }
    if (tab.kind === 'blank') {
      return (
        <div className="pane-empty">
          <p>Choose a note to open it in this tab.</p>
        </div>
      );
    }
    if (tab.kind === 'note' && tab.path) {
      return (
        <NoteTab
          vaultPath={vaultPath}
          path={tab.path}
          allNotes={allNotes}
          focusToken={focusToken}
          onNoteMetaUpdated={onNoteMetaUpdated}
          onOpenNote={(path, heading) => {
            openNote(path);
            if (heading) onStatus(`Opened ${path}#${heading}`);
          }}
          onRename={onRenameNote}
          onDelete={onDeleteNote}
          onAutoBackup={onAutoBackup}
          onStatus={onStatus}
        />
      );
    }
    if (tab.kind === 'graph') {
      return (
        <GraphView
          root={vaultPath}
          focus={activeNotePath}
          theme={theme}
          revision={graphRevision}
          selection={selection}
          onSelect={onSelect}
          onContextMenu={onContextMenu}
          focusRequest={graphFocusRequest}
          onOpenNote={openNote}
          onStatus={onStatus}
        />
      );
    }
    if (tab.kind === 'canvas') {
      return <CanvasView root={vaultPath} notes={allNotes} onOpenNote={openNote} onStatus={onStatus} />;
    }
    if (tab.kind === 'query') {
      return <QueryView root={vaultPath} onOpenNote={openNote} onStatus={onStatus} />;
    }
    if (tab.kind === 'backup') {
      return (
        <BackupView
          root={vaultPath}
          onStatus={onStatus}
          onVaultOpened={onVaultOpened}
        />
      );
    }
    return <AssistantView noteTitle={null} noteContent={null} onStatus={onStatus} />;
  };

  const renderPane = (pane: WorkspacePane) => (
    <section
      key={pane.id}
      className={`workspace-pane ${paneDropTarget === pane.id ? 'is-drop-target' : ''}`}
      onPointerDownCapture={() => {
        if (workspace.activePaneId !== pane.id) onWorkspaceChange({ ...workspace, activePaneId: pane.id });
      }}
      onDragOver={(event) => {
        if (!hasTabDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setPaneDropTarget(pane.id);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPaneDropTarget((current) => (current === pane.id ? null : current));
        }
      }}
      onDrop={(event) => dropTab(event, pane)}
    >
      <div
        className="pane-tabs"
        role="tablist"
        aria-label="Open tabs"
        onDragOver={(event) => {
          if (!hasTabDrag(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (!(event.target as HTMLElement).closest('.pane-tab')) {
            setTabDrop({ paneId: pane.id, targetId: null, side: 'after' });
            setPaneDropTarget(pane.id);
          }
        }}
      >
        {pane.tabs.map((tab) => {
          const color = tabColorFor(tab, allNotes);
          const active = pane.activeTabId === tab.id;
          const indicator = tabDrop?.paneId === pane.id && tabDrop.targetId === tab.id ? tabDrop.side : null;
          return (
            <div
              key={tab.id}
              className={`pane-tab ${active ? 'is-active' : ''} ${draggingTab?.id === tab.id ? 'is-dragging' : ''}`}
              draggable
              onDragStart={(event) => {
                const item: DragTab = { id: tab.id, fromPaneId: pane.id };
                startTabDrag(event, item);
                setDraggingTab(item);
              }}
              onDragEnd={clearDrag}
              onDragOver={(event) => {
                if (!hasTabDrag(event)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                const rect = event.currentTarget.getBoundingClientRect();
                const side = event.clientX - rect.left > rect.width / 2 ? 'after' : 'before';
                setTabDrop({ paneId: pane.id, targetId: tab.id, side });
                setPaneDropTarget(pane.id);
              }}
              onDrop={(event) => dropTab(event, pane)}
              onContextMenu={(event) => {
                event.preventDefault();
                setTabMenu({ x: event.clientX, y: event.clientY, paneId: pane.id, tabId: tab.id });
              }}
            >
              {indicator === 'before' && <span className="pane-tab-drop-indicator is-before" aria-hidden="true" />}
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="pane-tab-main"
                title={tab.path ?? tabLabel(tab, allNotes)}
                onClick={() => onWorkspaceChange(setActiveTab(workspace, pane.id, tab.id))}
              >
                {color && <span className="pane-tab-dot" style={{ backgroundColor: color }} aria-hidden="true" />}
                {tab.pinned && <span className="pane-tab-pin" aria-hidden="true">●</span>}
                <span className="pane-tab-label">{tabLabel(tab, allNotes)}</span>
              </button>
              <button
                type="button"
                className="pane-tab-close"
                aria-label={`Close ${tabLabel(tab, allNotes)}`}
                title="Close tab"
                onClick={() => onWorkspaceChange(closeTab(workspace, pane.id, tab.id))}
              >
                ×
              </button>
              {indicator === 'after' && <span className="pane-tab-drop-indicator is-after" aria-hidden="true" />}
            </div>
          );
        })}
        {tabDrop?.paneId === pane.id && tabDrop.targetId === null && (
          <span className="pane-tab-drop-indicator is-end" aria-hidden="true" />
        )}
        <button
          type="button"
          className="pane-new-tab"
          aria-label="New tab"
          title="New tab"
          onClick={() => onWorkspaceChange(openBlankTab(workspace, pane.id))}
        >
          +
        </button>
        <button
          type="button"
          className="pane-split-button"
          aria-label={workspace.panes.length === 2 ? 'Merge panes' : 'Split view'}
          title={workspace.panes.length === 2 ? 'Merge panes' : 'Split view'}
          onClick={() => onWorkspaceChange(splitActivePane(workspace))}
        >
          {workspace.panes.length === 2 ? '⊞' : '◫'}
        </button>
      </div>
      <div className="pane-content">{renderPaneBody(pane)}</div>
    </section>
  );

  return (
    <div
      className={`tab-workspace ${workspace.panes.length === 2 ? 'is-split' : ''}`}
      style={{ '--split-left': `${Math.round(workspace.splitRatio * 100)}%` } as CSSProperties}
      ref={containerRef}
    >
      {renderPane(workspace.panes[0])}
      {workspace.panes.length === 2 && (
        <div
          className="pane-divider"
          role="separator"
          aria-orientation={window.innerWidth <= 760 ? 'horizontal' : 'vertical'}
          aria-label="Resize panes"
          onPointerDown={startDividerDrag}
        />
      )}
      {workspace.panes.length === 2 && renderPane(workspace.panes[1])}
      {tabMenu && (
        <div
          className="graph-canvas-menu tab-menu"
          role="menu"
          aria-label="Tab options"
          style={{ top: tabMenu.y + 4, left: Math.min(tabMenu.x, Math.max(8, window.innerWidth - 180)) }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onWorkspaceChange(closeTab(workspace, tabMenu.paneId, tabMenu.tabId));
              setTabMenu(null);
            }}
          >
            Close tab
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onWorkspaceChange(closeOtherTabs(workspace, tabMenu.paneId, tabMenu.tabId));
              setTabMenu(null);
            }}
          >
            Close other tabs
          </button>
        </div>
      )}
    </div>
  );
}
