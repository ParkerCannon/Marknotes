import type { TabKind, WorkspacePane, WorkspaceState, WorkspaceTab } from './types';

export function defaultWorkspace(vaultPath: string, firstNotePath?: string | null): WorkspaceState {
  const tabs: WorkspaceTab[] = [
    { id: 'graph', kind: 'graph', path: null, color: null, pinned: true },
  ];
  if (firstNotePath) {
    tabs.push({ id: firstNotePath, kind: 'note', path: firstNotePath, color: null, pinned: false });
  }
  return {
    vaultPath,
    panes: [{ id: 'pane-1', tabs, activeTabId: firstNotePath ?? 'graph' }],
    activePaneId: 'pane-1',
    splitRatio: 0.5,
  };
}

function updatePane(state: WorkspaceState, paneId: string, update: (pane: WorkspacePane) => WorkspacePane): WorkspaceState {
  return {
    ...state,
    panes: state.panes.map((pane) => (pane.id === paneId ? update(pane) : pane)),
  };
}

export function activeTabOf(state: WorkspaceState): WorkspaceTab | null {
  const pane = state.panes.find((item) => item.id === state.activePaneId) ?? state.panes[0];
  if (!pane) return null;
  return pane.tabs.find((tab) => tab.id === pane.activeTabId) ?? null;
}

export function activeNotePathOf(state: WorkspaceState): string | null {
  return activeTabOf(state)?.kind === 'note' ? activeTabOf(state)?.path ?? null : null;
}

function activateTab(state: WorkspaceState, paneId: string, tabId: string): WorkspaceState {
  return {
    ...updatePane(state, paneId, (pane) => ({ ...pane, activeTabId: tabId })),
    activePaneId: paneId,
  };
}

function activateOpenNote(state: WorkspaceState, path: string): WorkspaceState | null {
  const panes = [...state.panes].sort(
    (a, b) => Number(b.id === state.activePaneId) - Number(a.id === state.activePaneId),
  );
  const pane = panes.find((item) => item.tabs.some((tab) => tab.id === path));
  return pane ? activateTab(state, pane.id, path) : null;
}

/** Shows a note in the active pane's current note tab, adding a tab only if it has none. */
export function openNoteTab(state: WorkspaceState, path: string): WorkspaceState {
  const open = activateOpenNote(state, path);
  if (open) return open;
  const pane = state.panes.find((item) => item.id === state.activePaneId);
  const reusable = pane?.tabs.filter((tab) => tab.kind === 'note' || tab.kind === 'blank') ?? [];
  const target = reusable.find((tab) => tab.id === pane?.activeTabId) ?? reusable[reusable.length - 1];
  if (!pane || !target) return openNoteInNewTab(state, path);
  return activateTab(
    updatePane(state, pane.id, (item) => ({
      ...item,
      tabs: item.tabs.map((tab) => (tab.id === target.id ? noteTab(path) : tab)),
    })),
    pane.id,
    path,
  );
}

function noteTab(path: string): WorkspaceTab {
  return { id: path, kind: 'note', path, color: null, pinned: false };
}

export function openBlankTab(state: WorkspaceState, paneId: string): WorkspaceState {
  const pane = state.panes.find((item) => item.id === paneId);
  const blank = pane?.tabs.find((tab) => tab.kind === 'blank');
  if (blank) return activateTab(state, paneId, blank.id);
  const id = `blank-${Date.now()}`;
  const tab: WorkspaceTab = { id, kind: 'blank', path: null, color: null, pinned: false };
  return activateTab(
    updatePane(state, paneId, (item) => ({ ...item, tabs: [...item.tabs, tab] })),
    paneId,
    id,
  );
}

export function closeOtherTabs(state: WorkspaceState, paneId: string, tabId: string): WorkspaceState {
  return activateTab(
    updatePane(state, paneId, (pane) => ({
      ...pane,
      tabs: pane.tabs.filter((tab) => tab.pinned || tab.id === tabId),
    })),
    paneId,
    tabId,
  );
}

export function openNoteInNewTab(state: WorkspaceState, path: string): WorkspaceState {
  const open = activateOpenNote(state, path);
  if (open) return open;
  const paneId = state.activePaneId;
  const tab = noteTab(path);
  return activateTab(
    updatePane(state, paneId, (pane) => ({
      ...pane,
      tabs: [...pane.tabs, tab],
      activeTabId: path,
    })),
    paneId,
    path,
  );
}

export function openViewTab(state: WorkspaceState, kind: TabKind): WorkspaceState {
  for (const pane of state.panes) {
    if (pane.tabs.some((tab) => tab.kind === kind)) {
      return activateTab(state, pane.id, kind);
    }
  }
  const paneId = state.activePaneId;
  const tab: WorkspaceTab = {
    id: kind,
    kind,
    path: null,
    color: null,
    pinned: kind === 'graph',
  };
  return activateTab(
    updatePane(state, paneId, (pane) => ({
      ...pane,
      tabs: [...pane.tabs, tab],
      activeTabId: kind,
    })),
    paneId,
    kind,
  );
}

export function setActiveTab(state: WorkspaceState, paneId: string, tabId: string): WorkspaceState {
  return activateTab(state, paneId, tabId);
}

export function closeTab(state: WorkspaceState, paneId: string, tabId: string): WorkspaceState {
  const pane = state.panes.find((item) => item.id === paneId);
  if (!pane) return state;
  const index = pane.tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return state;
  const tabs = pane.tabs.filter((tab) => tab.id !== tabId);
  const nextActive = pane.activeTabId === tabId
    ? tabs[Math.min(index, tabs.length - 1)]?.id ?? null
    : pane.activeTabId;
  let panes = state.panes.map((item) =>
    item.id === paneId ? { ...item, tabs, activeTabId: nextActive } : item,
  );
  let activePaneId = state.activePaneId;
  if (panes.length === 2 && tabs.length === 0) {
    const remaining = panes.find((item) => item.id !== paneId)!;
    panes = [remaining];
    activePaneId = remaining.id;
  }
  return { ...state, panes, activePaneId };
}

export function splitActivePane(state: WorkspaceState): WorkspaceState {
  if (state.panes.length === 2) {
    const [first, second] = state.panes;
    return {
      ...state,
      panes: [{
        ...first,
        tabs: [...first.tabs, ...second.tabs.filter((tab) => !first.tabs.some((item) => item.id === tab.id))],
        activeTabId: second.activeTabId ?? first.activeTabId,
      }],
      activePaneId: first.id,
      splitRatio: 0.5,
    };
  }
  const pane = state.panes[0];
  if (pane.tabs.length === 0) return state;
  const active = pane.tabs.find((tab) => tab.id === pane.activeTabId) ?? pane.tabs[0];
  const second: WorkspacePane = {
    id: 'pane-2',
    tabs: [active],
    activeTabId: active.id,
  };
  return {
    ...state,
    panes: [pane, second],
    activePaneId: second.id,
    splitRatio: 0.5,
  };
}

export function moveTab(
  state: WorkspaceState,
  tabId: string,
  fromPaneId: string,
  toPaneId: string,
  toIndex?: number,
): WorkspaceState {
  const from = state.panes.find((pane) => pane.id === fromPaneId);
  const to = state.panes.find((pane) => pane.id === toPaneId);
  if (!from || !to) return state;
  const tab = from.tabs.find((item) => item.id === tabId);
  if (!tab || tab.pinned) return state;

  if (fromPaneId === toPaneId) {
    const remaining = from.tabs.filter((item) => item.id !== tabId);
    const firstMovable = remaining.findIndex((item) => !item.pinned);
    const floor = firstMovable < 0 ? remaining.length : firstMovable;
    const oldIndex = from.tabs.findIndex((item) => item.id === tabId);
    const insertAt = Math.max(floor, Math.min(toIndex ?? remaining.length, remaining.length));
    if (oldIndex === insertAt) return state;
    remaining.splice(insertAt, 0, tab);
    return updatePane(state, fromPaneId, (pane) => ({ ...pane, tabs: remaining }));
  }

  const sourceTabs = from.tabs.filter((item) => item.id !== tabId);
  const sourceActive = from.activeTabId === tabId
    ? sourceTabs[sourceTabs.length - 1]?.id ?? null
    : from.activeTabId;
  const targetTabs = to.tabs.filter((item) => item.id !== tabId);
  const firstMovable = targetTabs.findIndex((item) => !item.pinned);
  const floor = firstMovable < 0 ? targetTabs.length : firstMovable;
  const insertAt = Math.max(floor, Math.min(toIndex ?? targetTabs.length, targetTabs.length));
  targetTabs.splice(insertAt, 0, tab);

  let panes = state.panes.map((pane) => {
    if (pane.id === fromPaneId) return { ...pane, tabs: sourceTabs, activeTabId: sourceActive };
    if (pane.id === toPaneId) return { ...pane, tabs: targetTabs, activeTabId: tabId };
    return pane;
  });
  if (panes.length === 2 && sourceTabs.length === 0) {
    panes = [panes.find((pane) => pane.id === toPaneId)!];
  }
  return { ...state, panes, activePaneId: toPaneId };
}

export function setTabColor(
  state: WorkspaceState,
  paneId: string,
  tabId: string,
  color: string | null,
): WorkspaceState {
  return updatePane(state, paneId, (pane) => ({
    ...pane,
    tabs: pane.tabs.map((tab) => (tab.id === tabId ? { ...tab, color } : tab)),
  }));
}

export function remapWorkspacePaths(state: WorkspaceState, from: string, to: string): WorkspaceState {
  const prefix = `${from}/`;
  const remap = (path: string) =>
    path === from ? to : path.startsWith(prefix) ? `${to}/${path.slice(prefix.length)}` : path;
  return {
    ...state,
    panes: state.panes.map((pane) => ({
      ...pane,
      tabs: pane.tabs.map((tab) =>
        tab.path ? { ...tab, id: remap(tab.path), path: remap(tab.path) } : tab,
      ),
      activeTabId: pane.activeTabId ? remap(pane.activeTabId) : pane.activeTabId,
    })),
  };
}

export function pruneWorkspace(state: WorkspaceState, existingNotePaths: Set<string>): WorkspaceState {
  const panes = state.panes
    .map((pane) => {
      const tabs = pane.tabs.filter((tab) => tab.kind !== 'note' || (tab.path !== null && existingNotePaths.has(tab.path)));
      const activeTabId = tabs.some((tab) => tab.id === pane.activeTabId)
        ? pane.activeTabId
        : tabs[tabs.length - 1]?.id ?? null;
      return { ...pane, tabs, activeTabId };
    })
    .filter((pane) => pane.tabs.length > 0 || state.panes.length === 1);
  if (panes.length === 0) {
    return defaultWorkspace(state.vaultPath);
  }
  return {
    ...state,
    panes,
    activePaneId: panes.some((pane) => pane.id === state.activePaneId) ? state.activePaneId : panes[0].id,
  };
}
