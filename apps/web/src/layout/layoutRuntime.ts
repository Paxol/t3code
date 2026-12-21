/**
 * Glue between the pane layout and the 0.1.17 app: which chat is live, where surfaces render,
 * and what user actions on tabs do to the right panel and terminal stores.
 */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { createContext, use } from "react";
import { create } from "zustand";

import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { readPullRequestListPreferences } from "../components/pullRequest/pullRequestListPreferences";
import { useComposerDraftStore } from "../composerDraftStore";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadPopoutStore } from "../threadPopoutStore";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  type ThreadRouteTarget,
} from "../threadRoutes";
import {
  allLayoutPanes,
  closeLayoutTab,
  findChatTabs,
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
  THREAD_TERMINAL_SURFACE_ID,
  type LayoutPageKind,
  type LayoutState,
  type LayoutTabContent,
} from "./layoutModel";
import { useLayoutStore } from "./layoutStore";
import { syncSurfaceTabs, type ThreadSurfaceSnapshot } from "./surfaceSync";

/** Panes need room; phones keep the single chat with its drawer and sheet. */
export function useLayoutActive(): boolean {
  const enabled = useLayoutStore((state) => state.settings.enabled);
  const narrow = useMediaQuery("max-md");
  return enabled && !narrow;
}

/** Set around the live chat when it renders in a pane: its panels become tabs. */
export const PaneHostedContext = createContext(false);
export function usePaneHosted(): boolean {
  return use(PaneHostedContext);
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

interface LiveRouteState {
  route: LayoutRouteContent;
  /** The thread whose ChatView is mounted, which renders that thread's surfaces. */
  liveThreadKey: string | null;
}

export const useLiveRouteStore = create<LiveRouteState>(() => ({
  route: { kind: "other" },
  liveThreadKey: null,
}));

// Surface slots: a pane's element that the live chat portals a surface into.

export const useSurfaceSlotStore = create<{ byTabId: Readonly<Record<string, HTMLElement>> }>(
  () => ({ byTabId: {} }),
);

export function registerSurfaceSlot(tabId: string, element: HTMLElement | null): void {
  useSurfaceSlotStore.setState((state) => {
    if (element === null) {
      if (!(tabId in state.byTabId)) return state;
      const { [tabId]: _removed, ...rest } = state.byTabId;
      return { byTabId: rest };
    }
    if (state.byTabId[tabId] === element) return state;
    return { byTabId: { ...state.byTabId, [tabId]: element } };
  });
}

// Surfaces a launcher can open, published by the live chat for its thread.

export interface ChatSurfaceActions {
  readonly addDiff?: (() => void) | undefined;
  readonly addFiles?: (() => void) | undefined;
  readonly addBrowser?: (() => void) | undefined;
  readonly addTerminal?: (() => void) | undefined;
  readonly addPullRequests?: (() => void) | undefined;
  readonly addDevice?: (() => void) | undefined;
}

export const useChatSurfaceActionsStore = create<{
  byThreadKey: Readonly<Record<string, ChatSurfaceActions>>;
}>(() => ({ byThreadKey: {} }));

export function publishChatSurfaceActions(
  threadRef: ScopedThreadRef,
  actions: ChatSurfaceActions,
): () => void {
  const key = scopedThreadKey(threadRef);
  useChatSurfaceActionsStore.setState((state) => ({
    byThreadKey: { ...state.byThreadKey, [key]: actions },
  }));
  return () =>
    useChatSurfaceActionsStore.setState((state) => {
      if (state.byThreadKey[key] !== actions) return state;
      const { [key]: _removed, ...rest } = state.byThreadKey;
      return { byThreadKey: rest };
    });
}

// Surface sync.

let pendingLauncher: { tabId: string; threadKey: string } | null = null;
let previousActive = new Map<string, string | null>();
let syncing = false;

/** The next surface the thread opens replaces this launcher tab instead of opening beside it. */
export function claimNextSurfaceFor(tabId: string, threadRef: ScopedThreadRef): void {
  pendingLauncher = { tabId, threadKey: scopedThreadKey(threadRef) };
}

function layoutThreads(layout: LayoutState): ThreadSurfaceSnapshot[] {
  const panels = useRightPanelStore.getState().byThreadKey;
  const terminals = useTerminalUiStateStore.getState().terminalUiStateByThreadKey;
  const popouts = useThreadPopoutStore.getState().popouts;
  const seen = new Set<string>();
  const targets: ThreadRouteTarget[] = [];
  const route = useLiveRouteStore.getState().route;
  if (route.kind === "chat") targets.push(route.target);
  for (const pane of allLayoutPanes(layout)) {
    for (const tab of pane.tabs) {
      if (tab.content.kind === "chat") targets.push(tab.content.target);
    }
  }
  return targets.flatMap((target): ThreadSurfaceSnapshot[] => {
    const threadRef = resolveTargetThreadRef(target);
    if (!threadRef) return [];
    const threadKey = scopedThreadKey(threadRef);
    if (seen.has(threadKey)) return [];
    seen.add(threadKey);
    // A popped-out thread draws its panels in its own window.
    if (popouts.some((popout) => popout.key === threadKey)) return [];
    const panel = panels[threadKey];
    const surfaceIds = panel?.isOpen ? panel.surfaces.map((surface) => surface.id) : [];
    const terminalOpen = selectThreadTerminalUiState(terminals, threadRef).terminalOpen;
    return [
      {
        threadRef,
        chatKey: targetKey(target),
        surfaceIds: terminalOpen ? [...surfaceIds, THREAD_TERMINAL_SURFACE_ID] : surfaceIds,
        activeSurfaceId: panel?.isOpen ? panel.activeSurfaceId : null,
      },
    ];
  });
}

function runSurfaceSync(): void {
  if (syncing) return;
  syncing = true;
  try {
    const store = useLayoutStore.getState();
    const threads = layoutThreads(store.layout);
    const next = syncSurfaceTabs(store.layout, threads, {
      sidePanePlacement: store.settings.sidePanePlacement,
      terminalPlacement: store.settings.terminalPlacement,
      pendingLauncher,
      previousActive,
    });
    if (pendingLauncher && !findLayoutTab(next, pendingLauncher.tabId)) pendingLauncher = null;
    if (
      pendingLauncher &&
      findLayoutTab(next, pendingLauncher.tabId)?.tab.content.kind !== "launcher"
    ) {
      pendingLauncher = null;
    }
    previousActive = new Map(
      threads.map((thread) => [scopedThreadKey(thread.threadRef), thread.activeSurfaceId]),
    );
    if (next !== store.layout) store.update(() => next);
  } finally {
    syncing = false;
  }
}

/** Runs the sync whenever a store it reads changes. Returns the unsubscribe. */
export function subscribeSurfaceSync(): () => void {
  const unsubscribers = [
    useRightPanelStore.subscribe(runSurfaceSync),
    useTerminalUiStateStore.subscribe(runSurfaceSync),
    useThreadPopoutStore.subscribe(runSurfaceSync),
    useLiveRouteStore.subscribe(runSurfaceSync),
    useLayoutStore.subscribe((state, previous) => {
      if (state.layout !== previous.layout || state.settings !== previous.settings) {
        runSurfaceSync();
      }
    }),
  ];
  runSurfaceSync();
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}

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
      ? replaceLayoutTabContent(layout, focused.id, createLauncherContent(null))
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
    case "surface": {
      const liveKey = useLiveRouteStore.getState().liveThreadKey;
      if (liveKey === scopedThreadKey(content.threadRef)) return;
      // A surface draws through its thread's chat, so showing it brings that chat live.
      const chat = allLayoutPanes(useLayoutStore.getState().layout)
        .flatMap((pane) => pane.tabs)
        .find((tab) => {
          if (tab.content.kind !== "chat") return false;
          const ref = resolveTargetThreadRef(tab.content.target);
          return ref !== null && scopedThreadKey(ref) === scopedThreadKey(content.threadRef);
        });
      if (chat) navigateToContent(router, chat.content);
      else
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(content.threadRef),
        });
      return;
    }
    case "launcher":
      return;
  }
}

/** A click or shortcut on a tab: focus it, tell the panel store, and bring its route live. */
export function activateTabFromUser(router: AnyRouter, tabId: string): void {
  const store = useLayoutStore.getState();
  const found = findLayoutTab(store.layout, tabId);
  if (!found) return;
  store.update((layout) => focusLayoutTab(layout, tabId));
  const content = found.tab.content;
  if (content.kind === "surface" && content.surfaceId !== THREAD_TERMINAL_SURFACE_ID) {
    previousActive.set(scopedThreadKey(content.threadRef), content.surfaceId);
    useRightPanelStore.getState().activateSurface(content.threadRef, content.surfaceId);
  }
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

/**
 * Moves a tab, its chat brought live first: the chat live in the pane the tab leaves would
 * otherwise focus its composer as the panes change, taking focus and the route back there.
 */
function moveTabFromUser(
  router: AnyRouter,
  tabId: string,
  move: (layout: LayoutState) => LayoutState,
): void {
  const found = findLayoutTab(useLayoutStore.getState().layout, tabId);
  if (!found) return;
  const run = () => {
    useLayoutStore.getState().update(move);
    activateTabFromUser(router, tabId);
  };
  const { content } = found.tab;
  const route = useLiveRouteStore.getState().route;
  if (content.kind !== "chat" || routeContentKey(route) === contentRouteKey(content)) {
    run();
    return;
  }
  useLayoutStore.getState().update((layout) => focusLayoutTab(layout, tabId));
  void navigateToChat(router, content.target).then(run);
}

/** Moves a tab into a new pane beside or below its own; a lone tab gets a blank pane instead. */
export function splitTabFromUser(router: AnyRouter, tabId: string, side: "right" | "down"): void {
  const store = useLayoutStore.getState();
  const found = findLayoutTab(store.layout, tabId);
  if (!found) return;
  if (found.pane.tabs.length > 1) {
    moveTabFromUser(router, tabId, (layout) =>
      moveLayoutTab(layout, tabId, { kind: "split", paneId: found.pane.id, side }),
    );
    return;
  }
  store.update((layout) => focusLayoutTab(layout, tabId));
  if (side === "right") openNewPane();
  else splitFocusedPaneDown();
}

export function moveTabToNewColumnFromUser(router: AnyRouter, tabId: string): void {
  moveTabFromUser(router, tabId, (layout) => moveLayoutTabToNewColumn(layout, tabId));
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
  const tabId = pane?.activeTabId;
  if (tabId) activateTabFromUser(router, tabId);
}

/**
 * Closes a tab. A surface tab also closes its surface (the terminal hides), so the panel stores
 * and the strip agree; closing the live chat moves the route to whatever takes focus.
 */
export function closeTabFromUser(router: AnyRouter, tabId: string): void {
  const store = useLayoutStore.getState();
  const found = findLayoutTab(store.layout, tabId);
  if (!found) return;
  const wasFocused = store.layout.focusedPaneId === found.pane.id;
  store.update((layout) => closeLayoutTab(layout, tabId));
  const content = found.tab.content;
  if (content.kind === "surface") {
    if (content.surfaceId === THREAD_TERMINAL_SURFACE_ID) {
      useTerminalUiStateStore.getState().setTerminalOpen(content.threadRef, false);
    } else {
      useRightPanelStore.getState().closeSurface(content.threadRef, content.surfaceId);
    }
  }
  const route = useLiveRouteStore.getState().route;
  const closedLive = routeContentKey(route) === contentRouteKey(content);
  // The route follows focus; closing the shown chat or page elsewhere still moves it.
  if (!wasFocused && !closedLive) return;
  const nowFocused = selectFocusedTab(useLayoutStore.getState().layout);
  if (
    nowFocused &&
    nowFocused.content.kind !== "launcher" &&
    nowFocused.content.kind !== "surface"
  ) {
    navigateToContent(router, nowFocused.content);
  } else if (closedLive) {
    void router.navigate({ to: "/" });
  }
}

function contentRouteKey(content: LayoutTabContent): string {
  return content.kind === "chat" ? `chat:${targetKey(content.target)}` : content.kind;
}

function focusedContext(): ThreadRouteTarget | null {
  const route = useLiveRouteStore.getState().route;
  return route.kind === "chat" ? route.target : null;
}

/** mod+T: a blank tab in the focused pane. */
export function openNewTab(): void {
  const store = useLayoutStore.getState();
  const tab = createLauncherContent(focusedContext());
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
  useLayoutStore
    .getState()
    .update((layout) => openLayoutColumn(layout, createLauncherContent(focusedContext())));
}

/** Splits the focused pane down, with a blank tab in the new pane. */
export function splitFocusedPaneDown(): void {
  useLayoutStore
    .getState()
    .update((layout) => splitLayoutPane(layout, createLauncherContent(focusedContext())));
}

/**
 * mod+shift+T. Chats, pages and blank tabs come back from the layout; a closed surface asks
 * its store to reopen it (returns false to let 0.1.17's reopen-closed-view run), and the sync
 * puts its tab back where it was.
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
  const entry = useLayoutStore.getState().layout.closed.at(-1);
  if (!entry) return false;
  if (entry.content.kind === "surface") {
    const { threadRef, surfaceId } = entry.content;
    if (surfaceId === THREAD_TERMINAL_SURFACE_ID) {
      useTerminalUiStateStore.getState().setTerminalOpen(threadRef, true);
      navigateToContent(router, entry.content);
      return true;
    }
    const panel = useRightPanelStore.getState().byThreadKey[scopedThreadKey(threadRef)];
    if (panel?.surfaces.some((surface) => surface.id === surfaceId)) {
      useRightPanelStore.getState().show(threadRef);
      useRightPanelStore.getState().activateSurface(threadRef, surfaceId);
      navigateToContent(router, entry.content);
      return true;
    }
    return false;
  }
  store.update(restoreClosedLayoutTab);
  const focused = selectFocusedTab(useLayoutStore.getState().layout);
  if (focused) navigateToContent(router, focused.content);
  return true;
}
