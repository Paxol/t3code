import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  closeLayoutTab,
  createLayoutState,
  decodePersistedLayoutState,
  findLayoutTabByContent,
  focusAdjacentLayoutTab,
  moveLayoutTab,
  openLayoutColumn,
  openLayoutTab,
  replaceLayoutTabContent,
  resizeLayoutColumns,
  restoreClosedLayoutTab,
  selectFocusedTab,
  splitLayoutPane,
  THREAD_TERMINAL_SURFACE_ID,
  type LayoutState,
  type LayoutTabContent,
} from "./layoutModel";
import { showRouteInLayout } from "./layoutRuntime";
import { syncSurfaceTabs, type ThreadSurfaceSnapshot } from "./surfaceSync";

const environmentId = EnvironmentId.make("local");
const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread"));
const otherRef = scopeThreadRef(environmentId, ThreadId.make("other"));
const chat: LayoutTabContent = { kind: "chat", target: { kind: "server", threadRef } };
const otherChat: LayoutTabContent = {
  kind: "chat",
  target: { kind: "server", threadRef: otherRef },
};
const diff: LayoutTabContent = { kind: "surface", threadRef, surfaceId: "diff" };
const files: LayoutTabContent = { kind: "surface", threadRef, surfaceId: "files" };

const kinds = (state: LayoutState) =>
  state.columns.map((column) =>
    column.panes.map((pane) =>
      pane.tabs.map((tab) =>
        tab.content.kind === "surface"
          ? tab.content.surfaceId
          : tab.content.kind === "chat" && tab.content.target.kind === "server"
            ? `chat:${tab.content.target.threadRef.threadId}`
            : tab.content.kind,
      ),
    ),
  );

function withChat(): LayoutState {
  const blank = createLayoutState();
  return replaceLayoutTabContent(blank, selectFocusedTab(blank)!.id, chat);
}

describe("layoutModel", () => {
  it("starts with one pane holding a blank tab, which a chat replaces", () => {
    const state = withChat();
    expect(kinds(state)).toEqual([[["chat:thread"]]]);
  });

  it("opens tabs after the active one and focuses an existing tab instead of duplicating", () => {
    let state = openLayoutTab(withChat(), otherChat);
    expect(kinds(state)).toEqual([[["chat:thread", "chat:other"]]]);
    state = openLayoutTab(state, chat);
    expect(kinds(state)).toEqual([[["chat:thread", "chat:other"]]]);
    expect(selectFocusedTab(state)?.content).toEqual(chat);
  });

  it("cycles tabs of the focused pane", () => {
    const state = openLayoutTab(withChat(), otherChat);
    expect(selectFocusedTab(focusAdjacentLayoutTab(state, 1))?.content).toEqual(chat);
    expect(selectFocusedTab(focusAdjacentLayoutTab(state, -1))?.content).toEqual(chat);
  });

  it("opens a column beside the focused pane and splits a pane down", () => {
    let state = openLayoutColumn(withChat(), diff);
    expect(kinds(state)).toEqual([[["chat:thread"]], [["diff"]]]);
    expect(state.columns.map((column) => column.width)).toEqual([0.5, 0.5]);
    state = splitLayoutPane(state, files, "down");
    expect(kinds(state)).toEqual([[["chat:thread"]], [["diff"], ["files"]]]);
    expect(state.columns[1]!.panes.map((pane) => pane.size)).toEqual([0.5, 0.5]);
  });

  it("closing a pane's last tab drops the pane and its column, and focus moves to a neighbor", () => {
    const state = openLayoutColumn(withChat(), diff);
    const diffTab = findLayoutTabByContent(state, diff)!.tab;
    const closed = closeLayoutTab(state, diffTab.id);
    expect(kinds(closed)).toEqual([[["chat:thread"]]]);
    expect(closed.columns[0]!.width).toBe(1);
    expect(selectFocusedTab(closed)?.content).toEqual(chat);
  });

  it("the window's last tab turns blank instead of closing", () => {
    const state = withChat();
    const closed = closeLayoutTab(state, selectFocusedTab(state)!.id);
    expect(kinds(closed)).toEqual([[["launcher"]]]);
  });

  it("restores a closed tab where it was, and its pane when that is gone", () => {
    let state = openLayoutTab(withChat(), otherChat);
    state = closeLayoutTab(state, findLayoutTabByContent(state, otherChat)!.tab.id);
    expect(kinds(restoreClosedLayoutTab(state))).toEqual([[["chat:thread", "chat:other"]]]);

    let split = openLayoutColumn(withChat(), otherChat);
    split = closeLayoutTab(split, findLayoutTabByContent(split, otherChat)!.tab.id);
    expect(kinds(split)).toEqual([[["chat:thread"]]]);
    const restored = restoreClosedLayoutTab(split);
    expect(kinds(restored)).toEqual([[["chat:thread"]], [["chat:other"]]]);
    expect(restoreClosedLayoutTab(restored).closed).toEqual([]);
  });

  it("reorders within a pane and moves tabs between panes", () => {
    let state = openLayoutTab(openLayoutTab(withChat(), otherChat), diff);
    const diffId = findLayoutTabByContent(state, diff)!.tab.id;
    state = moveLayoutTab(state, diffId, {
      kind: "pane",
      paneId: state.columns[0]!.panes[0]!.id,
      index: 0,
    });
    expect(kinds(state)).toEqual([[["diff", "chat:thread", "chat:other"]]]);

    state = moveLayoutTab(state, diffId, {
      kind: "split",
      paneId: state.columns[0]!.panes[0]!.id,
      side: "right",
    });
    expect(kinds(state)).toEqual([[["chat:thread", "chat:other"]], [["diff"]]]);
    state = moveLayoutTab(state, diffId, { kind: "pane", paneId: state.columns[0]!.panes[0]!.id });
    expect(kinds(state)).toEqual([[["chat:thread", "chat:other", "diff"]]]);
  });

  it("refuses to split a pane's only tab off itself", () => {
    const state = withChat();
    const tab = selectFocusedTab(state)!;
    expect(
      moveLayoutTab(state, tab.id, { kind: "split", paneId: state.focusedPaneId!, side: "down" }),
    ).toBe(state);
  });

  it("clamps column resizes", () => {
    const state = resizeLayoutColumns(openLayoutColumn(withChat(), diff), 0, 0.99);
    expect(state.columns[0]!.width).toBeCloseTo(0.88);
  });

  it("decodes a saved layout and drops what it does not recognize", () => {
    const saved = JSON.parse(JSON.stringify(openLayoutColumn(withChat(), diff))) as LayoutState;
    expect(decodePersistedLayoutState(saved)).toEqual(saved);
    const broken = {
      ...saved,
      columns: [
        ...saved.columns,
        { id: "c", width: 1, panes: [{ id: "p", tabs: [{ id: "t", content: { kind: "x" } }] }] },
      ],
      focusedPaneId: "missing",
    };
    const decoded = decodePersistedLayoutState(broken);
    expect(kinds(decoded)).toEqual([[["chat:thread"]], [["diff"]]]);
    expect(decoded.focusedPaneId).toBe(saved.columns[0]!.panes[0]!.id);
    expect(kinds(decodePersistedLayoutState("garbage"))).toEqual([[["launcher"]]]);
  });
});

describe("syncSurfaceTabs", () => {
  const options = {
    sidePanePlacement: "beside-chat",
    terminalPlacement: "attached-below",
  } as const;
  const snapshot = (
    surfaceIds: string[],
    activeSurfaceId: string | null = null,
  ): ThreadSurfaceSnapshot => ({
    threadRef,
    chatKey: "local:thread",
    surfaceIds,
    activeSurfaceId,
  });

  it("opens a thread's surfaces beside its chat and its terminal below", () => {
    const state = syncSurfaceTabs(
      withChat(),
      [snapshot(["diff", "files", THREAD_TERMINAL_SURFACE_ID], "files")],
      options,
    );
    expect(kinds(state)).toEqual([
      [["chat:thread"], [THREAD_TERMINAL_SURFACE_ID]],
      [["diff", "files"]],
    ]);
    const sidePane = state.columns[1]!.panes[0]!;
    expect(sidePane.tabs.find((tab) => tab.id === sidePane.activeTabId)?.content).toEqual(files);
    // Focus stays on the chat.
    expect(selectFocusedTab(state)?.content).toEqual(chat);
  });

  it("drops tabs whose surface closed, and the panes they leave empty", () => {
    const open = syncSurfaceTabs(withChat(), [snapshot(["diff"])], options);
    expect(kinds(syncSurfaceTabs(open, [snapshot([])], options))).toEqual([[["chat:thread"]]]);
  });

  it("drops surface tabs of threads that left the layout", () => {
    const open = syncSurfaceTabs(withChat(), [snapshot(["diff"])], options);
    expect(kinds(syncSurfaceTabs(open, [], options))).toEqual([[["chat:thread"]]]);
  });

  it("shows the store's active surface only when it changes", () => {
    let state = syncSurfaceTabs(withChat(), [snapshot(["diff", "files"], "diff")], {
      ...options,
      sidePanePlacement: "new-tab",
    });
    const pane = state.columns[0]!.panes[0]!;
    const chatTab = pane.tabs.find((tab) => tab.content.kind === "chat")!;
    state = {
      ...state,
      columns: [{ ...state.columns[0]!, panes: [{ ...pane, activeTabId: chatTab.id }] }],
    };
    const previousActive = new Map([["local:thread", "diff"]]);
    const unchanged = syncSurfaceTabs(state, [snapshot(["diff", "files"], "diff")], {
      ...options,
      previousActive,
    });
    expect(unchanged).toBe(state);
    const changed = syncSurfaceTabs(state, [snapshot(["diff", "files"], "files")], {
      ...options,
      previousActive,
    });
    expect(selectFocusedTab(changed)?.content).toEqual(files);
  });

  it("a launcher waiting for the thread's next surface turns into it", () => {
    const state = openLayoutColumn(withChat(), { kind: "launcher", id: "l", context: null });
    const launcherId = selectFocusedTab(state)!.id;
    const synced = syncSurfaceTabs(state, [snapshot(["diff"])], {
      ...options,
      pendingLauncher: { tabId: launcherId, threadKey: "local:thread" },
    });
    expect(kinds(synced)).toEqual([[["chat:thread"]], [["diff"]]]);
  });

  it("puts a reopened surface back in the pane it closed from", () => {
    let state = syncSurfaceTabs(withChat(), [snapshot(["diff", "files"])], options);
    const filesId = findLayoutTabByContent(state, files)!.tab.id;
    state = moveLayoutTab(state, filesId, {
      kind: "split",
      paneId: state.columns[1]!.panes[0]!.id,
      side: "down",
    });
    state = closeLayoutTab(state, findLayoutTabByContent(state, files)!.tab.id);
    state = syncSurfaceTabs(state, [snapshot(["diff"])], options);
    state = splitLayoutPane(
      state,
      { kind: "launcher", id: "keep", context: null },
      "down",
      state.columns[1]!.panes[0]!.id,
    );
    const keptPaneId = state.columns[1]!.panes[1]!.id;
    // Closed from a pane that no longer exists: it opens beside its siblings instead.
    expect(kinds(syncSurfaceTabs(state, [snapshot(["diff", "files"])], options))[1]).toEqual([
      ["diff", "files"],
      ["launcher"],
    ]);
    expect(keptPaneId).toBeTruthy();
  });
});

describe("showRouteInLayout", () => {
  const route = (content: LayoutTabContent) => content as never;

  it("puts a thread in the focused chat's place and opens pages beside it", () => {
    const state = withChat();
    const switched = showRouteInLayout(state, route(otherChat), route(chat));
    expect(kinds(switched)).toEqual([[["chat:other"]]]);
    const withPage = showRouteInLayout(switched, { kind: "pull-requests" }, route(otherChat));
    expect(kinds(withPage)).toEqual([[["chat:other", "pull-requests"]]]);
    // Back to a thread while the page is focused: a new tab, the page stays.
    expect(kinds(showRouteInLayout(withPage, route(chat), { kind: "pull-requests" }))).toEqual([
      [["chat:other", "pull-requests", "chat:thread"]],
    ]);
  });

  it("turns the focused chat blank when the app goes home from it", () => {
    expect(kinds(showRouteInLayout(withChat(), { kind: "other" }, route(chat)))).toEqual([
      [["launcher"]],
    ]);
  });
});
