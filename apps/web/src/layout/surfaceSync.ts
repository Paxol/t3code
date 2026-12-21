/**
 * Keeps a thread's surface tabs in step with `rightPanelStore` (and its terminal with
 * `terminalUiStateStore`): the stores own what a surface shows and whether it is open, the
 * layout owns where its tab sits.
 */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import {
  activateLayoutTab,
  closeLayoutTabs,
  findChatTabs,
  findLayoutPane,
  findLayoutTab,
  findSurfaceTabs,
  layoutTabContentKey,
  openLayoutColumn,
  openLayoutTab,
  replaceLayoutTabContent,
  splitLayoutPane,
  surfaceContent,
  THREAD_TERMINAL_SURFACE_ID,
  type LayoutState,
} from "./layoutModel";
import type { LayoutSidePanePlacement, LayoutTerminalPlacement } from "./layoutStore";

export interface ThreadSurfaceSnapshot {
  readonly threadRef: ScopedThreadRef;
  /** The chat tab the thread's surfaces open beside, when it has one. */
  readonly chatKey: string;
  /** Surface ids that should have tabs, in store order. */
  readonly surfaceIds: readonly string[];
  readonly activeSurfaceId: string | null;
}

export interface SurfaceSyncOptions {
  readonly sidePanePlacement: LayoutSidePanePlacement;
  readonly terminalPlacement: LayoutTerminalPlacement;
  /** A launcher tab that asked for the next new surface of this thread to replace it. */
  readonly pendingLauncher?: { readonly tabId: string; readonly threadKey: string } | null;
  /** The active surface per thread at the last sync; only a change (or a new tab) shows it. */
  readonly previousActive?: ReadonlyMap<string, string | null>;
}

/**
 * Adds tabs for new surfaces and drops tabs whose surface closed. Surfaces of threads no longer
 * in the layout (`threads` lists every thread that is) lose their tabs, as the right panel
 * followed the shown thread. Focus stays where it was.
 */
export function syncSurfaceTabs(
  layout: LayoutState,
  threads: readonly ThreadSurfaceSnapshot[],
  options: SurfaceSyncOptions,
): LayoutState {
  const focusedPaneId = layout.focusedPaneId;
  const wanted = new Set<string>();
  for (const thread of threads) {
    for (const surfaceId of thread.surfaceIds) {
      wanted.add(layoutTabContentKey(surfaceContent(thread.threadRef, surfaceId)));
    }
  }
  const stale = layout.columns
    .flatMap((column) => column.panes)
    .flatMap((pane) => pane.tabs)
    .filter(
      (tab) => tab.content.kind === "surface" && !wanted.has(layoutTabContentKey(tab.content)),
    )
    .map((tab) => tab.id);
  let next = stale.length > 0 ? closeLayoutTabs(layout, stale, { remember: false }) : layout;

  for (const thread of threads) {
    const threadKey = scopedThreadKey(thread.threadRef);
    const added = new Set<string>();
    for (const surfaceId of thread.surfaceIds) {
      const content = surfaceContent(thread.threadRef, surfaceId);
      if (
        findSurfaceTabs(next, threadKey).some(
          (loc) => loc.tab.content.kind === "surface" && loc.tab.content.surfaceId === surfaceId,
        )
      ) {
        continue;
      }
      const pending = options.pendingLauncher;
      if (pending && pending.threadKey === threadKey && findLayoutTab(next, pending.tabId)) {
        next = replaceLayoutTabContent(next, pending.tabId, content);
        added.add(surfaceId);
        continue;
      }
      next = placeSurfaceTab(next, thread, surfaceId, options);
      added.add(surfaceId);
    }
    const activeChanged =
      options.previousActive?.get(threadKey) !== thread.activeSurfaceId ||
      (thread.activeSurfaceId !== null && added.has(thread.activeSurfaceId));
    if (thread.activeSurfaceId !== null && activeChanged) {
      const active = findSurfaceTabs(next, threadKey).find(
        (loc) =>
          loc.tab.content.kind === "surface" &&
          loc.tab.content.surfaceId === thread.activeSurfaceId,
      );
      if (active) next = activateLayoutTab(next, active.tab.id);
    }
  }
  if (next.focusedPaneId !== focusedPaneId && findLayoutPane(next, focusedPaneId)) {
    next = { ...next, focusedPaneId };
  }
  return next;
}

function placeSurfaceTab(
  layout: LayoutState,
  thread: ThreadSurfaceSnapshot,
  surfaceId: string,
  options: SurfaceSyncOptions,
): LayoutState {
  const content = surfaceContent(thread.threadRef, surfaceId);
  const key = layoutTabContentKey(content);
  // A restored tab goes back to the pane it was closed from.
  const closedEntry = layout.closed.findLast((entry) => layoutTabContentKey(entry.content) === key);
  if (closedEntry && findLayoutPane(layout, closedEntry.paneId)) {
    const reopened = openLayoutTab(layout, content, closedEntry.paneId);
    return { ...reopened, closed: reopened.closed.filter((entry) => entry !== closedEntry) };
  }
  const chatPaneId = findChatTabs(layout, thread.chatKey)[0]?.pane.id ?? layout.focusedPaneId;
  const terminal = surfaceId === THREAD_TERMINAL_SURFACE_ID;
  if (!terminal) {
    const sibling = findSurfaceTabs(layout, scopedThreadKey(thread.threadRef)).find(
      (loc) =>
        loc.tab.content.kind === "surface" &&
        loc.tab.content.surfaceId !== THREAD_TERMINAL_SURFACE_ID,
    );
    if (sibling)
      return withActiveKept(
        layout,
        openLayoutTab(layout, content, sibling.pane.id),
        sibling.pane.id,
      );
    switch (options.sidePanePlacement) {
      case "new-tab":
        return chatPaneId
          ? withActiveKept(layout, openLayoutTab(layout, content, chatPaneId), chatPaneId)
          : openLayoutTab(layout, content);
      case "new-column":
        return openLayoutColumn(
          layout,
          content,
          "right",
          layout.columns.at(-1)?.panes[0]?.id ?? null,
        );
      default:
        return openLayoutColumn(layout, content, "right", chatPaneId);
    }
  }
  switch (options.terminalPlacement) {
    case "new-tab":
      return openLayoutTab(layout, content, chatPaneId);
    case "new-column":
      return openLayoutColumn(layout, content, "right", chatPaneId);
    default:
      return splitLayoutPane(layout, content, "down", chatPaneId);
  }
}

/**
 * A surface opened into a pane that shows the chat should not hide the chat: the new tab joins
 * the strip and the chat stays in view, unless the surface is the store's active one.
 */
function withActiveKept(before: LayoutState, after: LayoutState, paneId: string): LayoutState {
  const pane = findLayoutPane(before, paneId)?.pane;
  const activeBefore = pane?.tabs.find((tab) => tab.id === pane.activeTabId);
  if (!activeBefore || activeBefore.content.kind !== "chat") return after;
  return activateLayoutTab(after, activeBefore.id);
}
