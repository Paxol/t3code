/**
 * Glue between the pane layout and the 0.1.17 app: which pane's chat the route shows, and what
 * user actions on tabs do to the router.
 */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { AnyRouter } from "@tanstack/react-router";
import { createContext, use } from "react";
import { create } from "zustand";

import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { readPullRequestListPreferences } from "../components/pullRequest/pullRequestListPreferences";
import { useComposerDraftStore } from "../composerDraftStore";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { keepFocusOnNavigation } from "../lib/terminalFocus";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  type ThreadRouteTarget,
} from "../threadRoutes";
import {
  allLayoutPanes,
  closeLayoutTab,
  findChatTabs,
  findLayoutPane,
  findLayoutTab,
  findLayoutTabByContent,
  focusLayoutTab,
  createLauncherContent,
  keepLayoutChatTabs,
  keepLayoutTab,
  moveLayoutTab,
  moveLayoutTabToNewColumn,
  openLayoutColumn,
  openLayoutTab,
  replaceLayoutTabContent,
  restoreClosedLayoutTab,
  selectFocusedPane,
  selectFocusedTab,
  showLayoutChatPreview,
  splitLayoutPane,
  targetKey,
  type LayoutPageKind,
  type LayoutState,
  type LayoutTabContent,
} from "./layoutModel";
import { useLayoutStore } from "./layoutStore";

/** Panes need room; phones keep the single chat with its drawer and sheet. */
export function useLayoutActive(): boolean {
  const enabled = useLayoutStore((state) => state.settings.enabled);
  const narrow = useMediaQuery("max-md");
  return enabled && !narrow;
}

/**
 * Set around a pane's chat. Every pane draws its own thread with its panels and terminal, but a
 * window has one keyboard: the focused pane's chat is in the foreground, and the others stand by,
 * on screen without the window's keys or focus. The route follows the focused pane.
 */
export const PaneChatContext = createContext<"foreground" | "standby" | null>(null);
export function usePaneHosted(): boolean {
  return use(PaneChatContext) !== null;
}
export function usePaneStandby(): boolean {
  return use(PaneChatContext) === "standby";
}

// Live route.

export type LayoutRouteContent =
  | { kind: "chat"; target: ThreadRouteTarget }
  | { kind: LayoutPageKind }
  | { kind: "other" };

export function resolveTargetThreadRef(target: ThreadRouteTarget): ScopedThreadRef | null {
  if (target.kind === "server") return target.threadRef;
  const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
  return draft ? scopeThreadRef(draft.environmentId, draft.threadId) : null;
}

/**
 * The route as the layout last took it in. `ready` is false until it has taken one in: the saved
 * focus is not where the URL points until then.
 */
export const useLiveRouteStore = create<{ route: LayoutRouteContent; ready: boolean }>(() => ({
  route: { kind: "other" },
  ready: false,
}));

// Route sync.

/**
 * Shows the route in the layout: an open tab for it takes focus. A thread otherwise opens as a
 * preview at the focused tab (the chat the route left, failing that): a blank or preview tab
 * turns into it, and a kept one gets it beside. A page opens beside the focused tab.
 */
export function showRouteInLayout(
  layout: LayoutState,
  route: LayoutRouteContent,
  previousRoute: LayoutRouteContent,
): LayoutState {
  if (route.kind === "other") {
    // Home after the shown chat went away (archived, deleted): its focused tab turns blank.
    if (previousRoute.kind !== "chat") return layout;
    const focused = selectFocusedTab(layout);
    return focused &&
      focused.content.kind === "chat" &&
      targetKey(focused.content.target) === targetKey(previousRoute.target)
      ? replaceLayoutTabContent(layout, focused.id, createLauncherContent())
      : layout;
  }
  const content: LayoutTabContent = route;
  const existing = findLayoutTabByContent(layout, content);
  if (existing) return focusLayoutTab(layout, existing.tab.id);
  if (route.kind === "chat" && route.target.kind === "server") {
    // A draft that became this thread keeps its tab.
    const ref = route.target.threadRef;
    const promoted = allLayoutPanes(layout)
      .flatMap((pane) => pane.tabs)
      .find((tab) => {
        if (tab.content.kind !== "chat" || tab.content.target.kind !== "draft") return false;
        const draft = useComposerDraftStore.getState().getDraftSession(tab.content.target.draftId);
        const promotedTo = draft?.promotedTo;
        return (
          (promotedTo && scopedThreadKey(promotedTo) === scopedThreadKey(ref)) ||
          (draft && draft.environmentId === ref.environmentId && draft.threadId === ref.threadId)
        );
      });
    if (promoted) return replaceLayoutTabContent(layout, promoted.id, content);
  }
  const focused = selectFocusedTab(layout);
  if (route.kind === "chat") {
    const left =
      previousRoute.kind === "chat"
        ? findChatTabs(layout, targetKey(previousRoute.target))[0]?.tab
        : undefined;
    const anchor =
      focused?.content.kind === "launcher" || focused?.content.kind === "chat"
        ? focused
        : (left ?? focused);
    if (anchor) return showLayoutChatPreview(layout, anchor.id, content);
  } else if (focused?.content.kind === "launcher") {
    return replaceLayoutTabContent(layout, focused.id, content);
  }
  return openLayoutTab(layout, content, selectFocusedPane(layout)?.id ?? null);
}

export function routeContentKey(route: LayoutRouteContent): string {
  return route.kind === "chat" ? `chat:${targetKey(route.target)}` : route.kind;
}

/**
 * A pane's chat left its thread, whether or not the route shows it: a promoted draft's tab goes
 * on to its thread (closing when that thread already has a tab), and a tab whose thread is gone
 * turns blank. Focus stays where it was.
 */
export function leavePaneChat(tabId: string, to: ScopedThreadRef | null): void {
  useLayoutStore.getState().update((layout) => {
    const content: LayoutTabContent = to
      ? { kind: "chat", target: { kind: "server", threadRef: to } }
      : createLauncherContent();
    const next =
      to && findLayoutTabByContent(layout, content)
        ? closeLayoutTab(layout, tabId, { remember: false })
        : replaceLayoutTabContent(layout, tabId, content);
    return next.focusedPaneId !== layout.focusedPaneId && findLayoutPane(next, layout.focusedPaneId)
      ? { ...next, focusedPaneId: layout.focusedPaneId }
      : next;
  });
}

// User actions.

function navigateToChat(router: AnyRouter, target: ThreadRouteTarget): Promise<void> {
  return target.kind === "server"
    ? router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target.threadRef),
      })
    : router.navigate({
        to: "/draft/$draftId",
        params: buildDraftThreadRouteParams(target.draftId),
      });
}

export function navigateToContent(router: AnyRouter, content: LayoutTabContent): void {
  switch (content.kind) {
    case "chat":
      void navigateToChat(router, content.target);
      return;
    case "pull-requests":
      void router.navigate({ to: "/pull-requests", search: readPullRequestListPreferences() });
      return;
    case "issues":
      void router.navigate({ to: "/issues", search: readIssueListPreferences() });
      return;
    case "launcher":
      return;
  }
}

/** A click or shortcut on a tab: focus it and bring its route live. */
export function activateTabFromUser(router: AnyRouter, tabId: string): void {
  const store = useLayoutStore.getState();
  const found = findLayoutTab(store.layout, tabId);
  if (!found) return;
  store.update((layout) => focusLayoutTab(layout, tabId));
  const content = found.tab.content;
  const route = useLiveRouteStore.getState().route;
  if (routeContentKey(route) !== contentRouteKey(content)) {
    navigateToContent(router, content);
  }
}

/** A double-click on a preview tab, or a second click on its thread in the sidebar: keep it. */
export function keepTabFromUser(tabId: string): void {
  useLayoutStore.getState().update((layout) => keepLayoutTab(layout, tabId));
}

/** Keeps the focused tab when it is the chat's preview. */
export function keepFocusedChatPreview(target: ThreadRouteTarget): void {
  const focused = selectFocusedTab(useLayoutStore.getState().layout);
  if (
    focused?.preview &&
    focused.content.kind === "chat" &&
    targetKey(focused.content.target) === targetKey(target)
  ) {
    keepTabFromUser(focused.id);
  }
}

/** Sending a message from a chat keeps its preview tab, as editing does in an editor. */
export function keepChatTabsOnSend(target: ThreadRouteTarget): void {
  useLayoutStore.getState().update((layout) => keepLayoutChatTabs(layout, targetKey(target)));
}

/** Moves a tab into a new pane beside or below its own; a lone tab gets a blank pane instead. */
export function splitTabFromUser(router: AnyRouter, tabId: string, side: "right" | "down"): void {
  const store = useLayoutStore.getState();
  const found = findLayoutTab(store.layout, tabId);
  if (!found) return;
  if (found.pane.tabs.length > 1) {
    store.update((layout) =>
      moveLayoutTab(layout, tabId, { kind: "split", paneId: found.pane.id, side }),
    );
    activateTabFromUser(router, tabId);
    return;
  }
  store.update((layout) => focusLayoutTab(layout, tabId));
  if (side === "right") openNewPane();
  else splitFocusedPaneDown();
}

export function moveTabToNewColumnFromUser(router: AnyRouter, tabId: string): void {
  useLayoutStore.getState().update((layout) => moveLayoutTabToNewColumn(layout, tabId));
  activateTabFromUser(router, tabId);
}

export function closeOtherTabsFromUser(router: AnyRouter, tabId: string): void {
  const found = findLayoutTab(useLayoutStore.getState().layout, tabId);
  if (!found) return;
  for (const tab of found.pane.tabs) {
    if (tab.id !== tabId) closeTabFromUser(router, tab.id);
  }
  activateTabFromUser(router, tabId);
}

// A tab menu's Rename opens the title editor in that thread's chat header.

const useThreadRenameRequestStore = create<{ threadKey: string | null }>(() => ({
  threadKey: null,
}));

export function requestThreadRename(threadRef: ScopedThreadRef): void {
  useThreadRenameRequestStore.setState({ threadKey: scopedThreadKey(threadRef) });
}

export function useThreadRenameRequested(threadRef: ScopedThreadRef | null): boolean {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  return useThreadRenameRequestStore((state) => key !== null && state.threadKey === key);
}

export function finishThreadRenameRequest(threadRef: ScopedThreadRef): void {
  if (useThreadRenameRequestStore.getState().threadKey === scopedThreadKey(threadRef)) {
    useThreadRenameRequestStore.setState({ threadKey: null });
  }
}

/** Focus on a pane's content (a click or focus inside it) without a tab click. */
export function focusPaneFromUser(router: AnyRouter, paneId: string): void {
  const layout = useLayoutStore.getState().layout;
  if (layout.focusedPaneId === paneId) return;
  const pane = allLayoutPanes(layout).find((entry) => entry.id === paneId);
  const tab = pane?.tabs.find((entry) => entry.id === pane.activeTabId);
  if (!tab) return;
  // The press that brought the pane forward put focus where the user wants it: the chat
  // coming to the foreground must not pull it back to its composer.
  const threadRef = tab.content.kind === "chat" ? resolveTargetThreadRef(tab.content.target) : null;
  if (threadRef) keepFocusOnNavigation(threadRef);
  activateTabFromUser(router, tab.id);
}

/** Closes a tab; closing the shown chat or page moves the route to whatever takes focus. */
export function closeTabFromUser(router: AnyRouter, tabId: string): void {
  const store = useLayoutStore.getState();
  const found = findLayoutTab(store.layout, tabId);
  if (!found) return;
  const wasFocused = store.layout.focusedPaneId === found.pane.id;
  store.update((layout) => closeLayoutTab(layout, tabId));
  const route = useLiveRouteStore.getState().route;
  const closedLive = routeContentKey(route) === contentRouteKey(found.tab.content);
  // The route follows focus; closing the shown chat or page elsewhere still moves it.
  if (!wasFocused && !closedLive) return;
  const nowFocused = selectFocusedTab(useLayoutStore.getState().layout);
  if (nowFocused && nowFocused.content.kind !== "launcher") {
    navigateToContent(router, nowFocused.content);
  } else if (closedLive) {
    void router.navigate({ to: "/" });
  }
}

function contentRouteKey(content: LayoutTabContent): string {
  return content.kind === "chat" ? `chat:${targetKey(content.target)}` : content.kind;
}

/** mod+T: a blank tab in the focused pane. */
export function openNewTab(): void {
  const store = useLayoutStore.getState();
  const tab = createLauncherContent();
  store.update((layout) => {
    if (store.settings.newTabPosition === "after-current") return openLayoutTab(layout, tab);
    const pane = selectFocusedPane(layout);
    if (!pane) return openLayoutTab(layout, tab);
    const last = pane.tabs.at(-1);
    const moved = last ? focusLayoutTab(layout, last.id) : layout;
    return openLayoutTab(moved, tab);
  });
}

/** mod+\: a new pane (a column) right of the focused one, holding a blank tab. */
export function openNewPane(): void {
  useLayoutStore.getState().update((layout) => openLayoutColumn(layout, createLauncherContent()));
}

/** Splits the focused pane down, with a blank tab in the new pane. */
export function splitFocusedPaneDown(): void {
  useLayoutStore.getState().update((layout) => splitLayoutPane(layout, createLauncherContent()));
}

/**
 * mod+shift+T: reopens the last closed tab where it was. Returns false with nothing to reopen,
 * which leaves the key to the thread's own closed panels.
 */
export function restoreClosedTabFromUser(router: AnyRouter): boolean {
  const store = useLayoutStore.getState();
  // Entries open again since they closed have nothing to restore.
  store.update((layout) => {
    let closed = layout.closed;
    while (closed.length > 0 && findLayoutTabByContent(layout, closed.at(-1)!.content)) {
      closed = closed.slice(0, -1);
    }
    return closed === layout.closed ? layout : { ...layout, closed };
  });
  if (useLayoutStore.getState().layout.closed.length === 0) return false;
  store.update(restoreClosedLayoutTab);
  const focused = selectFocusedTab(useLayoutStore.getState().layout);
  if (focused) navigateToContent(router, focused.content);
  return true;
}
