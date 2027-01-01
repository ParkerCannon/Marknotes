import { useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from 'react';
import AssistantView from './AssistantView';
import BackupView from './BackupView';
import CanvasView from './CanvasView';
import ColorPicker from './ColorPicker';
import GraphView from './GraphView';
import NoteTab from './NoteTab';
import QueryView from './QueryView';
import { isNoteColor, normalizeNoteColor } from './noteColors';
import type { Theme } from './theme';
import type {
  FolderMeta,
  NoteMeta,
  VaultInfo,
  WorkspacePane,
  WorkspaceState,
  WorkspaceTab,
} from './types';
import {
  closeTab,
  moveTab,
  openNoteTab,
  setActiveTab,
  setTabColor,
  splitActivePane,
} from './workspaceOps';

const TAB_MIME = 'application/x-marknotes-tab';

interface TabWorkspaceProps {
  vaultPath: string;
  workspace: WorkspaceState;
  onWorkspaceChange: (next: WorkspaceState) => void;
  allNotes: NoteMeta[];
  folders: FolderMeta[];
  theme: Theme;
  graphRevision: number;
  focusToken: number;
  activeNotePath: string | null;
  onNoteMetaUpdated: (meta: NoteMeta) => void;
  onRenameNote: (path: string) => void;
  onDeleteNote: (path: string) => void;
  onMoveFolder: (from: string, toParent: string | null) => void;
  onMoveNote: (from: string, toFolder: string | null) => void;
  onSetNoteColor: (path: string, color: string | null) => void;
  onSetFolderColor: (folder: string, color: string | null) => void;
  onAutoBackup: () => void;
  onVaultOpened: (info: VaultInfo) => void;
  onStatus: (status: string) => void;
}

function tabColorFor(tab: WorkspaceTab, allNotes: NoteMeta[]): string | null {
  const raw = tab.color ?? (tab.kind === 'note' ? allNotes.find((note) => note.path === tab.path)?.color ?? null : null);
  return isNoteColor(raw) ? normalizeNoteColor(raw) : null;
}

function tabLabel(tab: WorkspaceTab, allNotes: NoteMeta[]): string {
  if (tab.kind === 'note') {
    return allNotes.find((note) => note.path === tab.path)?.title
      ?? tab.path?.split('/').pop()?.replace(/\.md$/i, '')
      ?? 'Note';
  }
  return tab.kind.charAt(0).toUpperCase() + tab.kind.slice(1);
}

export default function TabWorkspace({
  vaultPath,
  workspace,
  onWorkspaceChange,
  allNotes,
  folders,
  theme,
  graphRevision,
  focusToken,
  activeNotePath,
  onNoteMetaUpdated,
  onRenameNote,
  onDeleteNote,
  onMoveFolder,
  onMoveNote,
  onSetNoteColor,
  onSetFolderColor,
  onAutoBackup,
  onVaultOpened,
  onStatus,
}: TabWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [colorMenu, setColorMenu] = useState<{ paneId: string; tabId: string } | null>(null);
  const [draggingTab, setDraggingTab] = useState<{ id: string; fromPaneId: string } | null>(null);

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

  const dropTab = (event: DragEvent, paneId: string, toIndex?: number) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    setDraggingTab(null);
    let dragged = draggingTab;
    try {
      const raw = event.dataTransfer.getData(TAB_MIME);
      if (raw) dragged = JSON.parse(raw) as { id: string; fromPaneId: string };
    } catch {
      // Fall back to component state.
    }
    if (!dragged) return;
    onWorkspaceChange(moveTab(workspace, dragged.id, dragged.fromPaneId, paneId, toIndex));
  };

  const renderPaneBody = (pane: WorkspacePane) => {
    const tab = pane.tabs.find((item) => item.id === pane.activeTabId) ?? null;
    if (!tab) {
      return (
        <div className="pane-empty">
          <p>Open a note or view in this pane.</p>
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
            const existing = workspace.panes.some((p) => p.tabs.some((t) => t.id === path));
            onWorkspaceChange(
              existing ? moveTab(workspace, path, pane.id, pane.id) : openNoteTab(workspace, path),
            );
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
          folders={folders}
          onOpenNote={(path) => {
            const existing = workspace.panes.some((p) => p.tabs.some((t) => t.id === path));
            onWorkspaceChange(
              existing ? moveTab(workspace, path, pane.id, pane.id) : openNoteTab(workspace, path),
            );
          }}
          onMoveFolder={onMoveFolder}
          onMoveNote={onMoveNote}
          onSetNoteColor={onSetNoteColor}
          onSetFolderColor={onSetFolderColor}
          onStatus={onStatus}
        />
      );
    }
    if (tab.kind === 'canvas') {
      return <CanvasView root={vaultPath} notes={allNotes} onOpenNote={(path) => onWorkspaceChange(openNoteTab(workspace, path))} onStatus={onStatus} />;
    }
    if (tab.kind === 'query') {
      return <QueryView root={vaultPath} onOpenNote={(path) => onWorkspaceChange(openNoteTab(workspace, path))} onStatus={onStatus} />;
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
      className={`workspace-pane ${dropTarget === pane.id ? 'is-drop-target' : ''}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(TAB_MIME) && !draggingTab) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropTarget(pane.id);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropTarget((current) => (current === pane.id ? null : current));
        }
      }}
      onDrop={(event) => dropTab(event, pane.id)}
    >
      <div
        className="pane-tabs"
        role="tablist"
        aria-label="Open tabs"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(TAB_MIME) && !draggingTab) return;
          event.preventDefault();
        }}
      >
        {pane.tabs.map((tab, index) => {
          const color = tabColorFor(tab, allNotes);
          const active = pane.activeTabId === tab.id;
          const menuOpen = colorMenu?.paneId === pane.id && colorMenu.tabId === tab.id;
          return (
            <div
              key={tab.id}
              className={`pane-tab ${active ? 'is-active' : ''} ${draggingTab?.id === tab.id ? 'is-dragging' : ''}`}
              draggable
              onDragStart={(event) => {
                const item = { id: tab.id, fromPaneId: pane.id };
                event.dataTransfer.setData(TAB_MIME, JSON.stringify(item));
                event.dataTransfer.effectAllowed = 'move';
                setDraggingTab(item);
              }}
              onDragEnd={() => {
                setDraggingTab(null);
                setDropTarget(null);
              }}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes(TAB_MIME) && !draggingTab) return;
                event.preventDefault();
                event.stopPropagation();
                setDropTarget(pane.id);
              }}
              onDrop={(event) => dropTab(event, pane.id, index)}
              onContextMenu={(event) => {
                event.preventDefault();
                setColorMenu(menuOpen ? null : { paneId: pane.id, tabId: tab.id });
              }}
            >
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
                className="pane-tab-color"
                aria-label={`Color for ${tabLabel(tab, allNotes)}`}
                title="Tab color"
                onClick={() => setColorMenu(menuOpen ? null : { paneId: pane.id, tabId: tab.id })}
              >
                ◈
              </button>
              <button
                type="button"
                className="pane-tab-close"
                aria-label={`Close ${tabLabel(tab, allNotes)}`}
                title="Close tab"
                onClick={() => {
                  setColorMenu(null);
                  onWorkspaceChange(closeTab(workspace, pane.id, tab.id));
                }}
              >
                ×
              </button>
              {menuOpen && (
                <div className="tab-color-menu" role="menu" aria-label={`Color for ${tabLabel(tab, allNotes)}`}>
                  <ColorPicker
                    current={tab.color}
                    title="Tab color"
                    clearLabel="Use note color"
                    onChoose={(next) => {
                      onWorkspaceChange(setTabColor(workspace, pane.id, tab.id, next));
                      setColorMenu(null);
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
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
    </div>
  );
}
