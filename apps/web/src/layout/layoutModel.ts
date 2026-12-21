/**
 * Panes in columns, each pane with its own tabs. Functions stay pure and keep identity on no-ops.
 * Ported from the workspace-panes redesign with one workspace and no scrolling strip.
 */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import type { ThreadRouteTarget } from "../threadRoutes";

/**
 * The surface id of a thread's terminal (mod+J): its sessions live in `terminalUiStateStore`.
 * Every other surface id names a `rightPanelStore` surface of the thread.
 */
export const THREAD_TERMINAL_SURFACE_ID = "thread-terminal";

export type LayoutPageKind = "pull-requests" | "issues";

export type LayoutTabContent =
  | { kind: "chat"; target: ThreadRouteTarget }
  | { kind: LayoutPageKind }
  /** An empty tab: pick a thread, a page, or a surface for `context`, the thread it came from. */
  | { kind: "launcher"; id: string; context: ThreadRouteTarget | null }
  /** One surface of a thread; what it shows lives in `rightPanelStore` under `surfaceId`. */
  | { kind: "surface"; threadRef: ScopedThreadRef; surfaceId: string };

export type LayoutSurfaceContent = Extract<LayoutTabContent, { kind: "surface" }>;

export interface LayoutTab {
  id: string;
  content: LayoutTabContent;
  /**
   * A chat opened by navigating to it, shown in italics: the next thread opened in its pane takes
   * its place. A pane holds at most one. Double-clicking or moving it keeps it.
   */
  preview?: true;
}

export interface LayoutPane {
  id: string;
  tabs: LayoutTab[];
  activeTabId: string | null;
  /** Share of the column's height; a column's panes sum to 1. */
  size: number;
}

export interface LayoutColumn {
  id: string;
  panes: LayoutPane[];
  /** Share of the window's width; the columns sum to 1. */
  width: number;
}

export interface LayoutClosedTab {
  content: LayoutTabContent;
  preview?: true;
  paneId: string;
  columnIndex: number;
  index: number;
}

export interface LayoutState {
  columns: LayoutColumn[];
  focusedPaneId: string | null;
  /** Most recent last. */
  closed: LayoutClosedTab[];
}

export interface LayoutTabLocation {
  column: LayoutColumn;
  columnIndex: number;
  pane: LayoutPane;
  paneIndex: number;
  tab: LayoutTab;
  tabIndex: number;
}

export type LayoutTabDestination =
  | { kind: "pane"; paneId: string; index?: number }
  | { kind: "split"; paneId: string; side: "left" | "right" | "up" | "down" };

const LAYOUT_MIN_COLUMN_WIDTH = 0.12;
const LAYOUT_MIN_PANE_SIZE = 0.1;
const LAYOUT_CLOSED_HISTORY_LIMIT = 30;

let idCounter = 0;
function createLayoutId(prefix: string): string {
  idCounter += 1;
  const random = globalThis.crypto
    .getRandomValues(new Uint32Array(1))[0]!
    .toString(16)
    .padStart(8, "0");
  return `${prefix}:${random}${idCounter.toString(36)}`;
}

export function createLauncherContent(context: ThreadRouteTarget | null): LayoutTabContent {
  return { kind: "launcher", id: createLayoutId("launcher"), context };
}

function createLayoutTab(content: LayoutTabContent): LayoutTab {
  return { id: createLayoutId("tab"), content };
}

function createPane(tabs: LayoutTab[], size = 1): LayoutPane {
  return { id: createLayoutId("pane"), tabs, activeTabId: tabs[0]?.id ?? null, size };
}

function createColumn(pane: LayoutPane, width = 1): LayoutColumn {
  return { id: createLayoutId("column"), panes: [pane], width };
}

export function targetKey(target: ThreadRouteTarget): string {
  return target.kind === "draft" ? `draft:${target.draftId}` : scopedThreadKey(target.threadRef);
}

/** Two tabs with the same key show the same thing; opening one focuses the other. */
export function layoutTabContentKey(content: LayoutTabContent): string {
  switch (content.kind) {
    case "chat":
      return `chat:${targetKey(content.target)}`;
    case "launcher":
      return `launcher:${content.id}`;
    case "surface":
      return `surface:${scopedThreadKey(content.threadRef)}:${content.surfaceId}`;
    default:
      return content.kind;
  }
}

export function surfaceContent(
  threadRef: ScopedThreadRef,
  surfaceId: string,
): LayoutSurfaceContent {
  return { kind: "surface", threadRef, surfaceId };
}

/** The default layout: one pane with one blank tab, which the first opened chat fills. */
export function createLayoutState(): LayoutState {
  const pane = createPane([createLayoutTab(createLauncherContent(null))]);
  return { columns: [createColumn(pane)], focusedPaneId: pane.id, closed: [] };
}

// Read selectors.

export function allLayoutPanes(state: LayoutState): LayoutPane[] {
  return state.columns.flatMap((column) => column.panes);
}

export function findLayoutPane(
  state: LayoutState,
  paneId: string | null,
): { column: LayoutColumn; columnIndex: number; pane: LayoutPane; paneIndex: number } | null {
  if (paneId === null) return null;
  for (const [columnIndex, column] of state.columns.entries()) {
    const paneIndex = column.panes.findIndex((pane) => pane.id === paneId);
    if (paneIndex >= 0) return { column, columnIndex, pane: column.panes[paneIndex]!, paneIndex };
  }
  return null;
}

export function findLayoutTab(state: LayoutState, tabId: string): LayoutTabLocation | null {
  for (const [columnIndex, column] of state.columns.entries()) {
    for (const [paneIndex, pane] of column.panes.entries()) {
      const tabIndex = pane.tabs.findIndex((tab) => tab.id === tabId);
      if (tabIndex >= 0) {
        return { column, columnIndex, pane, paneIndex, tab: pane.tabs[tabIndex]!, tabIndex };
      }
    }
  }
  return null;
}

export function findLayoutTabByContent(
  state: LayoutState,
  content: LayoutTabContent,
): LayoutTabLocation | null {
  const key = layoutTabContentKey(content);
  // The focused pane wins when the same content shows twice.
  const focused = findLayoutPane(state, state.focusedPaneId);
  const inFocused = focused?.pane.tabs.find((tab) => layoutTabContentKey(tab.content) === key);
  if (inFocused) return findLayoutTab(state, inFocused.id);
  for (const pane of allLayoutPanes(state)) {
    const tab = pane.tabs.find((entry) => layoutTabContentKey(entry.content) === key);
    if (tab) return findLayoutTab(state, tab.id);
  }
  return null;
}

export function selectFocusedPane(state: LayoutState): LayoutPane | null {
  return findLayoutPane(state, state.focusedPaneId)?.pane ?? allLayoutPanes(state)[0] ?? null;
}

export function selectFocusedTab(state: LayoutState): LayoutTab | null {
  const pane = selectFocusedPane(state);
  return pane?.tabs.find((tab) => tab.id === pane.activeTabId) ?? null;
}

export function findChatTabs(state: LayoutState, key: string): LayoutTabLocation[] {
  return allLayoutPanes(state).flatMap((pane) =>
    pane.tabs.flatMap((tab) =>
      tab.content.kind === "chat" && targetKey(tab.content.target) === key
        ? [findLayoutTab(state, tab.id)!]
        : [],
    ),
  );
}

export function findSurfaceTabs(state: LayoutState, threadKey: string): LayoutTabLocation[] {
  return allLayoutPanes(state).flatMap((pane) =>
    pane.tabs.flatMap((tab) =>
      tab.content.kind === "surface" && scopedThreadKey(tab.content.threadRef) === threadKey
        ? [findLayoutTab(state, tab.id)!]
        : [],
    ),
  );
}

export function countLayoutTabs(state: LayoutState): number {
  return allLayoutPanes(state).reduce((count, pane) => count + pane.tabs.length, 0);
}

// Updates.

function mapPanes(state: LayoutState, map: (pane: LayoutPane) => LayoutPane): LayoutState {
  let changed = false;
  const columns = state.columns.map((column) => {
    let columnChanged = false;
    const panes = column.panes.map((pane) => {
      const next = map(pane);
      if (next !== pane) columnChanged = true;
      return next;
    });
    if (!columnChanged) return column;
    changed = true;
    return { ...column, panes };
  });
  return changed ? { ...state, columns } : state;
}

function normalize(values: number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return values.map(() => 1 / values.length);
  return values.map((value) => value / total);
}

/** Drops empty panes and columns, rebalances sizes, and keeps focus on a pane that exists. */
function prune(state: LayoutState, preferFocus?: string | null): LayoutState {
  const columns = state.columns.flatMap((column) => {
    const panes = column.panes.filter((pane) => pane.tabs.length > 0);
    if (panes.length === 0) return [];
    if (panes.length === column.panes.length) return [column];
    const sizes = normalize(panes.map((pane) => pane.size));
    return [{ ...column, panes: panes.map((pane, index) => ({ ...pane, size: sizes[index]! })) }];
  });
  if (columns.length === 0) {
    const fresh = createLayoutState();
    return { ...fresh, closed: state.closed };
  }
  const widths = normalize(columns.map((column) => column.width));
  const balanced =
    columns.length === state.columns.length && columns.every((c, i) => c === state.columns[i])
      ? state.columns
      : columns.map((column, index) =>
          column.width === widths[index] ? column : { ...column, width: widths[index]! },
        );
  const next = balanced === state.columns ? state : { ...state, columns: balanced };
  const focus = preferFocus === undefined ? next.focusedPaneId : preferFocus;
  if (findLayoutPane(next, focus ?? null)) {
    return focus === next.focusedPaneId ? next : { ...next, focusedPaneId: focus ?? null };
  }
  return { ...next, focusedPaneId: allLayoutPanes(next)[0]?.id ?? null };
}

function focusLayoutPane(state: LayoutState, paneId: string): LayoutState {
  if (state.focusedPaneId === paneId || !findLayoutPane(state, paneId)) return state;
  return { ...state, focusedPaneId: paneId };
}

export function focusLayoutTab(state: LayoutState, tabId: string): LayoutState {
  const found = findLayoutTab(state, tabId);
  if (!found) return state;
  const activated =
    found.pane.activeTabId === tabId
      ? state
      : mapPanes(state, (pane) =>
          pane.id === found.pane.id ? { ...pane, activeTabId: tabId } : pane,
        );
  return focusLayoutPane(activated, found.pane.id);
}

/** Shows the tab in its pane without moving focus there. */
export function activateLayoutTab(state: LayoutState, tabId: string): LayoutState {
  const found = findLayoutTab(state, tabId);
  if (!found || found.pane.activeTabId === tabId) return state;
  return mapPanes(state, (pane) =>
    pane.id === found.pane.id ? { ...pane, activeTabId: tabId } : pane,
  );
}

/** Next or previous tab of the focused pane, wrapping. */
export function focusAdjacentLayoutTab(state: LayoutState, delta: 1 | -1): LayoutState {
  const pane = selectFocusedPane(state);
  if (!pane || pane.tabs.length < 2) return state;
  const index = pane.tabs.findIndex((tab) => tab.id === pane.activeTabId);
  const next = pane.tabs[(index + delta + pane.tabs.length) % pane.tabs.length]!;
  return focusLayoutTab(state, next.id);
}

/** The pane beside the focused one, by column order then pane order. */
export function focusAdjacentLayoutPane(state: LayoutState, delta: 1 | -1): LayoutState {
  const panes = allLayoutPanes(state);
  if (panes.length < 2) return state;
  const index = panes.findIndex((pane) => pane.id === state.focusedPaneId);
  const next = panes[(index + delta + panes.length) % panes.length]!;
  return focusLayoutPane(state, next.id);
}

/** Adds a tab to a pane (the focused one by default) after its active tab, and focuses it. */
export function openLayoutTab(
  state: LayoutState,
  content: LayoutTabContent,
  paneId: string | null = state.focusedPaneId,
): LayoutState {
  const existing = findLayoutTabByContent(state, content);
  if (existing) return focusLayoutTab(state, existing.tab.id);
  const target =
    findLayoutPane(state, paneId) ?? findLayoutPane(state, allLayoutPanes(state)[0]?.id ?? null);
  if (!target) return state;
  const tab = createLayoutTab(content);
  const activeIndex = target.pane.tabs.findIndex((entry) => entry.id === target.pane.activeTabId);
  const insertAt = activeIndex < 0 ? target.pane.tabs.length : activeIndex + 1;
  const next = mapPanes(state, (pane) =>
    pane.id === target.pane.id
      ? {
          ...pane,
          tabs: [...pane.tabs.slice(0, insertAt), tab, ...pane.tabs.slice(insertAt)],
          activeTabId: tab.id,
        }
      : pane,
  );
  return { ...next, focusedPaneId: target.pane.id };
}

/** Swaps what a tab shows, keeping its place. A duplicate elsewhere is closed instead. */
export function replaceLayoutTabContent(
  state: LayoutState,
  tabId: string,
  content: LayoutTabContent,
): LayoutState {
  const found = findLayoutTab(state, tabId);
  if (!found) return state;
  if (layoutTabContentKey(found.tab.content) === layoutTabContentKey(content)) {
    return focusLayoutTab(state, tabId);
  }
  const duplicate = findLayoutTabByContent(state, content);
  if (duplicate) return focusLayoutTab(state, duplicate.tab.id);
  const replaced = mapPanes(state, (pane) =>
    pane.id === found.pane.id
      ? {
          ...pane,
          tabs: pane.tabs.map((tab) =>
            tab.id === tabId ? withPreview({ id: tab.id, content }, isLayoutPreviewTab(tab)) : tab,
          ),
        }
      : pane,
  );
  return focusLayoutTab(replaced, tabId);
}

function isLayoutPreviewTab(tab: LayoutTab): boolean {
  return tab.preview === true;
}

/** Only chats are previews. */
function withPreview(tab: LayoutTab, preview: boolean): LayoutTab {
  const { preview: _preview, ...kept } = tab;
  return preview && tab.content.kind === "chat" ? { ...kept, preview: true } : kept;
}

/** Makes a preview tab an ordinary one. */
export function keepLayoutTab(state: LayoutState, tabId: string): LayoutState {
  const found = findLayoutTab(state, tabId);
  if (!found || !isLayoutPreviewTab(found.tab)) return state;
  return mapPanes(state, (pane) =>
    pane.id === found.pane.id
      ? {
          ...pane,
          tabs: pane.tabs.map((tab) => (tab.id === tabId ? withPreview(tab, false) : tab)),
        }
      : pane,
  );
}

/** Keeps every preview tab showing the chat with this `targetKey`. */
export function keepLayoutChatTabs(state: LayoutState, key: string): LayoutState {
  return findChatTabs(state, key).reduce((next, found) => keepLayoutTab(next, found.tab.id), state);
}

/**
 * Navigating to a chat with no tab: a launcher or preview `anchor` turns into it in place;
 * otherwise it opens as its pane's preview right after the anchor, taking the place of the pane's
 * previous preview.
 */
export function showLayoutChatPreview(
  state: LayoutState,
  anchorTabId: string,
  content: LayoutTabContent,
): LayoutState {
  const existing = findLayoutTabByContent(state, content);
  if (existing) return focusLayoutTab(state, existing.tab.id);
  const anchor = findLayoutTab(state, anchorTabId);
  if (!anchor) return state;
  if (anchor.tab.content.kind === "launcher" || isLayoutPreviewTab(anchor.tab)) {
    const replaced = replaceLayoutTabContent(state, anchorTabId, content);
    return mapPanes(replaced, (pane) =>
      pane.id === anchor.pane.id
        ? {
            ...pane,
            tabs: pane.tabs.map((tab) => (tab.id === anchorTabId ? withPreview(tab, true) : tab)),
          }
        : pane,
    );
  }
  const previous = anchor.pane.tabs.find(isLayoutPreviewTab);
  const preview = withPreview({ id: previous?.id ?? createLayoutId("tab"), content }, true);
  const tabs = anchor.pane.tabs.filter((tab) => tab !== previous);
  tabs.splice(tabs.indexOf(anchor.tab) + 1, 0, preview);
  const placed = mapPanes(state, (pane) =>
    pane.id === anchor.pane.id ? { ...pane, tabs, activeTabId: preview.id } : pane,
  );
  return focusLayoutPane(placed, anchor.pane.id);
}

function rememberClosed(state: LayoutState, location: LayoutTabLocation): LayoutClosedTab[] {
  // A blank tab is not worth restoring.
  if (location.tab.content.kind === "launcher") return state.closed;
  const entry: LayoutClosedTab = {
    ...(isLayoutPreviewTab(location.tab) ? { preview: true as const } : {}),
    content: location.tab.content,
    paneId: location.pane.id,
    columnIndex: location.columnIndex,
    index: location.tabIndex,
  };
  return [...state.closed, entry].slice(-LAYOUT_CLOSED_HISTORY_LIMIT);
}

function withoutTab(state: LayoutState, location: LayoutTabLocation): LayoutState {
  const { pane, tab, tabIndex } = location;
  const tabs = pane.tabs.filter((entry) => entry.id !== tab.id);
  const activeTabId =
    pane.activeTabId === tab.id
      ? (tabs[Math.min(tabIndex, tabs.length - 1)]?.id ?? null)
      : pane.activeTabId;
  return mapPanes(state, (entry) =>
    entry.id === pane.id ? { ...entry, tabs, activeTabId } : entry,
  );
}

/**
 * Closes a tab and remembers it for restore. The last tab of the last pane turns into a blank
 * tab, so the window is never empty.
 */
export function closeLayoutTab(
  state: LayoutState,
  tabId: string,
  options: { remember?: boolean } = {},
): LayoutState {
  const found = findLayoutTab(state, tabId);
  if (!found) return state;
  const closed = options.remember === false ? state.closed : rememberClosed(state, found);
  if (countLayoutTabs(state) === 1) {
    if (found.tab.content.kind === "launcher" && found.tab.content.context === null) return state;
    const blank = createLayoutTab(createLauncherContent(null));
    const next = mapPanes(state, (pane) =>
      pane.id === found.pane.id ? { ...pane, tabs: [blank], activeTabId: blank.id } : pane,
    );
    return { ...next, closed };
  }
  const removed = { ...withoutTab(state, found), closed };
  const paneSurvives = found.pane.tabs.length > 1;
  if (paneSurvives || state.focusedPaneId !== found.pane.id) return prune(removed);
  // Focus moves to the neighbor the closed pane leaves behind.
  const panes = allLayoutPanes(state);
  const index = panes.findIndex((pane) => pane.id === found.pane.id);
  const neighbor = panes[index - 1] ?? panes[index + 1] ?? null;
  return prune(removed, neighbor?.id ?? null);
}

/** Whether closing the tab changes anything: the window's lone blank tab stays. */
export function canCloseLayoutTab(state: LayoutState, tabId: string): boolean {
  const found = findLayoutTab(state, tabId);
  if (!found) return false;
  return !(
    countLayoutTabs(state) === 1 &&
    found.tab.content.kind === "launcher" &&
    found.tab.content.context === null
  );
}

export function closeLayoutTabs(
  state: LayoutState,
  tabIds: readonly string[],
  options: { remember?: boolean } = {},
): LayoutState {
  return tabIds.reduce((next, tabId) => closeLayoutTab(next, tabId, options), state);
}

/** Reopens the most recently closed tab where it was, skipping ones open again since. */
export function restoreClosedLayoutTab(state: LayoutState): LayoutState {
  let closed = state.closed;
  while (closed.length > 0) {
    const entry = closed.at(-1)!;
    closed = closed.slice(0, -1);
    if (findLayoutTabByContent(state, entry.content)) continue;
    const base = { ...state, closed };
    const home = findLayoutPane(base, entry.paneId);
    // A pane holds one preview, so a preview coming back beside another comes back kept.
    const tab = withPreview(
      createLayoutTab(entry.content),
      entry.preview === true && !home?.pane.tabs.some(isLayoutPreviewTab),
    );
    if (home) {
      const next = mapPanes(base, (pane) =>
        pane.id === entry.paneId
          ? {
              ...pane,
              tabs: [...pane.tabs.slice(0, entry.index), tab, ...pane.tabs.slice(entry.index)],
              activeTabId: tab.id,
            }
          : pane,
      );
      return { ...next, focusedPaneId: entry.paneId };
    }
    // Its pane is gone: bring the pane back as a column where it stood.
    const pane = createPane([tab]);
    return insertColumn(base, Math.min(entry.columnIndex, base.columns.length), pane);
  }
  return closed === state.closed ? state : { ...state, closed };
}

function insertColumn(state: LayoutState, index: number, pane: LayoutPane): LayoutState {
  const share = 1 / (state.columns.length + 1);
  const columns = state.columns.map((column) => ({ ...column, width: column.width * (1 - share) }));
  columns.splice(index, 0, createColumn(pane, share));
  return { ...state, columns, focusedPaneId: pane.id };
}

/** A new column right of the focused pane's column, holding one tab. */
export function openLayoutColumn(
  state: LayoutState,
  content: LayoutTabContent,
  side: "left" | "right" = "right",
  besidePaneId: string | null = state.focusedPaneId,
): LayoutState {
  const existing = findLayoutTabByContent(state, content);
  if (existing) return focusLayoutTab(state, existing.tab.id);
  const anchor = findLayoutPane(state, besidePaneId);
  const index = anchor ? anchor.columnIndex + (side === "right" ? 1 : 0) : state.columns.length;
  return insertColumn(state, index, createPane([createLayoutTab(content)]));
}

/** Splits a pane: a new pane above or below it in its column, holding one tab. */
export function splitLayoutPane(
  state: LayoutState,
  content: LayoutTabContent,
  side: "up" | "down" = "down",
  paneId: string | null = state.focusedPaneId,
): LayoutState {
  const existing = findLayoutTabByContent(state, content);
  if (existing) return focusLayoutTab(state, existing.tab.id);
  const anchor = findLayoutPane(state, paneId);
  if (!anchor) return openLayoutColumn(state, content);
  const half = anchor.pane.size / 2;
  const pane = createPane([createLayoutTab(content)], half);
  const panes = [...anchor.column.panes];
  panes[anchor.paneIndex] = { ...anchor.pane, size: half };
  panes.splice(anchor.paneIndex + (side === "down" ? 1 : 0), 0, pane);
  const columns = state.columns.map((column) =>
    column.id === anchor.column.id ? { ...column, panes } : column,
  );
  return { ...state, columns, focusedPaneId: pane.id };
}

/**
 * Moves a tab within its pane, to another pane, or into a new pane split off one side of a
 * pane. A pane left empty closes.
 */
export function moveLayoutTab(
  state: LayoutState,
  tabId: string,
  destination: LayoutTabDestination,
): LayoutState {
  const found = findLayoutTab(state, tabId);
  if (!found) return state;
  // Moving a preview keeps it.
  const kept = withPreview(found.tab, false);
  if (destination.kind === "pane") {
    const target = findLayoutPane(state, destination.paneId);
    if (!target) return state;
    if (target.pane.id === found.pane.id) {
      const tabs = found.pane.tabs.filter((tab) => tab.id !== tabId);
      const index = Math.max(0, Math.min(destination.index ?? tabs.length, tabs.length));
      tabs.splice(index, 0, found.tab);
      if (tabs.every((tab, i) => tab === found.pane.tabs[i])) {
        return focusLayoutTab(state, tabId);
      }
      tabs[index] = kept;
      const reordered = mapPanes(state, (pane) =>
        pane.id === found.pane.id ? { ...pane, tabs, activeTabId: tabId } : pane,
      );
      return focusLayoutPane(reordered, found.pane.id);
    }
    const removed = withoutTab(state, found);
    const inserted = mapPanes(removed, (pane) => {
      if (pane.id !== target.pane.id) return pane;
      const index = Math.max(0, Math.min(destination.index ?? pane.tabs.length, pane.tabs.length));
      const tabs = [...pane.tabs];
      tabs.splice(index, 0, kept);
      return { ...pane, tabs, activeTabId: tabId };
    });
    return prune(inserted, target.pane.id);
  }
  const anchor = findLayoutPane(state, destination.paneId);
  if (!anchor) return state;
  // Splitting a pane off itself needs a tab left behind.
  if (anchor.pane.id === found.pane.id && found.pane.tabs.length === 1) return state;
  const removed = withoutTab(state, found);
  const pane = createPane([kept]);
  if (destination.side === "left" || destination.side === "right") {
    const after = removed.columns.findIndex((column) => column.id === anchor.column.id);
    const inserted = insertColumn(removed, after + (destination.side === "right" ? 1 : 0), pane);
    return prune(inserted, pane.id);
  }
  const split = mapColumn(removed, anchor.column.id, (column) => {
    const index = column.panes.findIndex((entry) => entry.id === anchor.pane.id);
    const current = column.panes[index]!;
    const half = current.size / 2;
    const panes = [...column.panes];
    panes[index] = { ...current, size: half };
    panes.splice(index + (destination.side === "down" ? 1 : 0), 0, { ...pane, size: half });
    return { ...column, panes };
  });
  return prune(split, pane.id);
}

/** Moves a tab into a new column right of its own; a pane left empty closes. */
export function moveLayoutTabToNewColumn(state: LayoutState, tabId: string): LayoutState {
  const found = findLayoutTab(state, tabId);
  if (!found || (found.pane.tabs.length === 1 && allLayoutPanes(state).length === 1)) return state;
  const pane = createPane([withPreview(found.tab, false)]);
  const removed = withoutTab(state, found);
  return prune(insertColumn(removed, found.columnIndex + 1, pane), pane.id);
}

function mapColumn(
  state: LayoutState,
  columnId: string,
  map: (column: LayoutColumn) => LayoutColumn,
): LayoutState {
  return {
    ...state,
    columns: state.columns.map((column) => (column.id === columnId ? map(column) : column)),
  };
}

/** Moves the boundary after column `index` so that column takes `width` of the window. */
export function resizeLayoutColumns(state: LayoutState, index: number, width: number): LayoutState {
  const left = state.columns[index];
  const right = state.columns[index + 1];
  if (!left || !right) return state;
  const pair = left.width + right.width;
  const clamped = Math.max(
    LAYOUT_MIN_COLUMN_WIDTH,
    Math.min(pair - LAYOUT_MIN_COLUMN_WIDTH, width),
  );
  if (Math.abs(clamped - left.width) < 1e-4) return state;
  const columns = [...state.columns];
  columns[index] = { ...left, width: clamped };
  columns[index + 1] = { ...right, width: pair - clamped };
  return { ...state, columns };
}

/** Moves the boundary after pane `index` of a column so that pane takes `size` of it. */
export function resizeLayoutPanes(
  state: LayoutState,
  columnId: string,
  index: number,
  size: number,
): LayoutState {
  const column = state.columns.find((entry) => entry.id === columnId);
  const top = column?.panes[index];
  const bottom = column?.panes[index + 1];
  if (!column || !top || !bottom) return state;
  const pair = top.size + bottom.size;
  const clamped = Math.max(LAYOUT_MIN_PANE_SIZE, Math.min(pair - LAYOUT_MIN_PANE_SIZE, size));
  if (Math.abs(clamped - top.size) < 1e-4) return state;
  return mapColumn(state, columnId, (entry) => {
    const panes = [...entry.panes];
    panes[index] = { ...top, size: clamped };
    panes[index + 1] = { ...bottom, size: pair - clamped };
    return { ...entry, panes };
  });
}

// Persistence.

function decodeTarget(value: unknown): ThreadRouteTarget | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.kind === "draft" && typeof record.draftId === "string") {
    return { kind: "draft", draftId: record.draftId as never };
  }
  const ref = decodeRef(record.threadRef);
  return record.kind === "server" && ref ? { kind: "server", threadRef: ref } : null;
}

function decodeRef(value: unknown): ScopedThreadRef | null {
  if (!value || typeof value !== "object") return null;
  const { environmentId, threadId } = value as Record<string, unknown>;
  return typeof environmentId === "string" && typeof threadId === "string"
    ? ({ environmentId, threadId } as ScopedThreadRef)
    : null;
}

function decodeContent(value: unknown): LayoutTabContent | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  switch (record.kind) {
    case "chat": {
      const target = decodeTarget(record.target);
      return target ? { kind: "chat", target } : null;
    }
    case "pull-requests":
    case "issues":
      return { kind: record.kind };
    case "launcher": {
      const context = record.context === null ? null : decodeTarget(record.context);
      return typeof record.id === "string" ? { kind: "launcher", id: record.id, context } : null;
    }
    case "surface": {
      const threadRef = decodeRef(record.threadRef);
      return threadRef && typeof record.surfaceId === "string"
        ? { kind: "surface", threadRef, surfaceId: record.surfaceId }
        : null;
    }
    default:
      return null;
  }
}

const finiteShare = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;

/**
 * Reads a saved layout, dropping anything it does not recognize. `previewActiveChats` reads one
 * saved before previews: each pane's shown chat becomes its preview, as navigating replaced it.
 */
export function decodePersistedLayoutState(
  value: unknown,
  options: { previewActiveChats?: boolean } = {},
): LayoutState {
  if (!value || typeof value !== "object") return createLayoutState();
  const record = value as Record<string, unknown>;
  const seen = new Set<string>();
  const columns = (Array.isArray(record.columns) ? record.columns : []).flatMap(
    (column): LayoutColumn[] => {
      if (!column || typeof column !== "object") return [];
      const columnRecord = column as Record<string, unknown>;
      const panes = (Array.isArray(columnRecord.panes) ? columnRecord.panes : []).flatMap(
        (pane): LayoutPane[] => {
          if (!pane || typeof pane !== "object") return [];
          const paneRecord = pane as Record<string, unknown>;
          let hasPreview = false;
          const tabs = (Array.isArray(paneRecord.tabs) ? paneRecord.tabs : []).flatMap(
            (tab): LayoutTab[] => {
              if (!tab || typeof tab !== "object") return [];
              const tabRecord = tab as Record<string, unknown>;
              const content = decodeContent(tabRecord.content);
              if (!content || typeof tabRecord.id !== "string") return [];
              const key = layoutTabContentKey(content);
              if (seen.has(key)) return [];
              seen.add(key);
              const preview =
                !hasPreview &&
                (options.previewActiveChats
                  ? tabRecord.id === paneRecord.activeTabId
                  : tabRecord.preview === true);
              const decoded = withPreview({ id: tabRecord.id, content }, preview);
              hasPreview ||= isLayoutPreviewTab(decoded);
              return [decoded];
            },
          );
          if (tabs.length === 0 || typeof paneRecord.id !== "string") return [];
          const activeTabId = tabs.some((tab) => tab.id === paneRecord.activeTabId)
            ? (paneRecord.activeTabId as string)
            : tabs[0]!.id;
          return [{ id: paneRecord.id, tabs, activeTabId, size: finiteShare(paneRecord.size) }];
        },
      );
      if (panes.length === 0 || typeof columnRecord.id !== "string") return [];
      const sizes = normalize(panes.map((pane) => pane.size));
      return [
        {
          id: columnRecord.id,
          panes: panes.map((pane, index) => ({ ...pane, size: sizes[index]! })),
          width: finiteShare(columnRecord.width),
        },
      ];
    },
  );
  if (columns.length === 0) return createLayoutState();
  const widths = normalize(columns.map((column) => column.width));
  const closed = (Array.isArray(record.closed) ? record.closed : []).flatMap(
    (entry): LayoutClosedTab[] => {
      if (!entry || typeof entry !== "object") return [];
      const entryRecord = entry as Record<string, unknown>;
      const content = decodeContent(entryRecord.content);
      if (!content || typeof entryRecord.paneId !== "string") return [];
      return [
        {
          ...(entryRecord.preview === true && content.kind === "chat"
            ? { preview: true as const }
            : {}),
          content,
          paneId: entryRecord.paneId,
          columnIndex: typeof entryRecord.columnIndex === "number" ? entryRecord.columnIndex : 0,
          index: typeof entryRecord.index === "number" ? entryRecord.index : 0,
        },
      ];
    },
  );
  const state: LayoutState = {
    columns: columns.map((column, index) => ({ ...column, width: widths[index]! })),
    focusedPaneId: typeof record.focusedPaneId === "string" ? record.focusedPaneId : null,
    closed: closed.slice(-LAYOUT_CLOSED_HISTORY_LIMIT),
  };
  return findLayoutPane(state, state.focusedPaneId)
    ? state
    : { ...state, focusedPaneId: columns[0]!.panes[0]!.id };
}
