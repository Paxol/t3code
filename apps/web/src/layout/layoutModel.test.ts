import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  canCloseLayoutTab,
  closeLayoutTab,
  createLayoutState,
  decodePersistedLayoutState,
  findLayoutTabByContent,
  focusAdjacentLayoutTab,
  keepLayoutChatTabs,
  keepLayoutTab,
  moveLayoutTab,
  moveLayoutTabToNewColumn,
  openLayoutColumn,
  openLayoutTab,
  replaceLayoutTabContent,
  resizeLayoutColumns,
  restoreClosedLayoutTab,
  selectFocusedTab,
  showLayoutChatPreview,
  splitLayoutPane,
  targetKey,
  type LayoutState,
  type LayoutTabContent,
} from "./layoutModel";
import { DraftId } from "../composerDraftStore";
import { showRouteInLayout } from "./layoutRuntime";

const environmentId = EnvironmentId.make("local");
const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread"));
const otherRef = scopeThreadRef(environmentId, ThreadId.make("other"));
const chat: LayoutTabContent = { kind: "chat", target: { kind: "server", threadRef } };
const otherChat: LayoutTabContent = {
  kind: "chat",
  target: { kind: "server", threadRef: otherRef },
};
const pulls: LayoutTabContent = { kind: "pull-requests" };
const issues: LayoutTabContent = { kind: "issues" };
const thirdChat: LayoutTabContent = {
  kind: "chat",
  target: { kind: "server", threadRef: scopeThreadRef(environmentId, ThreadId.make("third")) },
};

const kinds = (state: LayoutState) =>
  state.columns.map((column) =>
    column.panes.map((pane) =>
      pane.tabs.map((tab) =>
        tab.content.kind === "chat" && tab.content.target.kind === "server"
          ? `chat:${tab.content.target.threadRef.threadId}`
          : tab.content.kind,
      ),
    ),
  );

/** Like `kinds`, with a preview tab marked `~`. */
const previews = (state: LayoutState) =>
  state.columns.map((column) =>
    column.panes.map((pane) =>
      pane.tabs.map((tab) => {
        const name =
          tab.content.kind === "chat" && tab.content.target.kind === "server"
            ? tab.content.target.threadRef.threadId
            : tab.content.kind;
        return tab.preview ? `~${name}` : name;
      }),
    ),
  );

function previewing(content: LayoutTabContent): LayoutState {
  const blank = createLayoutState();
  return showLayoutChatPreview(blank, selectFocusedTab(blank)!.id, content);
}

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
    let state = openLayoutColumn(withChat(), pulls);
    expect(kinds(state)).toEqual([[["chat:thread"]], [["pull-requests"]]]);
    expect(state.columns.map((column) => column.width)).toEqual([0.5, 0.5]);
    state = splitLayoutPane(state, issues, "down");
    expect(kinds(state)).toEqual([[["chat:thread"]], [["pull-requests"], ["issues"]]]);
    expect(state.columns[1]!.panes.map((pane) => pane.size)).toEqual([0.5, 0.5]);
  });

  it("closing a pane's last tab drops the pane and its column, and focus moves to a neighbor", () => {
    const state = openLayoutColumn(withChat(), pulls);
    const pullsTab = findLayoutTabByContent(state, pulls)!.tab;
    const closed = closeLayoutTab(state, pullsTab.id);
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
    let state = openLayoutTab(openLayoutTab(withChat(), otherChat), pulls);
    const pullsId = findLayoutTabByContent(state, pulls)!.tab.id;
    state = moveLayoutTab(state, pullsId, {
      kind: "pane",
      paneId: state.columns[0]!.panes[0]!.id,
      index: 0,
    });
    expect(kinds(state)).toEqual([[["pull-requests", "chat:thread", "chat:other"]]]);

    state = moveLayoutTab(state, pullsId, {
      kind: "split",
      paneId: state.columns[0]!.panes[0]!.id,
      side: "right",
    });
    expect(kinds(state)).toEqual([[["chat:thread", "chat:other"]], [["pull-requests"]]]);
    state = moveLayoutTab(state, pullsId, { kind: "pane", paneId: state.columns[0]!.panes[0]!.id });
    expect(kinds(state)).toEqual([[["chat:thread", "chat:other", "pull-requests"]]]);
  });

  it("refuses to split a pane's only tab off itself", () => {
    const state = withChat();
    const tab = selectFocusedTab(state)!;
    expect(
      moveLayoutTab(state, tab.id, { kind: "split", paneId: state.focusedPaneId!, side: "down" }),
    ).toBe(state);
  });

  it("clamps column resizes", () => {
    const state = resizeLayoutColumns(openLayoutColumn(withChat(), pulls), 0, 0.99);
    expect(state.columns[0]!.width).toBeCloseTo(0.88);
  });

  it("previews a navigated chat in place of a preview or blank tab, and beside a kept one", () => {
    let state = previewing(chat);
    expect(previews(state)).toEqual([[["~thread"]]]);
    state = showLayoutChatPreview(state, selectFocusedTab(state)!.id, otherChat);
    expect(previews(state)).toEqual([[["~other"]]]);
    const otherId = selectFocusedTab(state)!.id;
    state = keepLayoutTab(state, otherId);
    expect(previews(state)).toEqual([[["other"]]]);
    state = showLayoutChatPreview(state, otherId, chat);
    expect(previews(state)).toEqual([[["other", "~thread"]]]);
    expect(selectFocusedTab(state)?.content).toEqual(chat);
    // A pane holds one preview: opening beside a kept tab takes the old preview's place.
    state = showLayoutChatPreview(state, otherId, thirdChat);
    expect(previews(state)).toEqual([[["other", "~third"]]]);
    // A thread with a tab is focused, not previewed again.
    expect(showLayoutChatPreview(state, otherId, thirdChat)).toBe(state);
  });

  it("keeps a preview that moves, and a draft promoted in a preview stays one", () => {
    const state = openLayoutTab(previewing(chat), pulls);
    const previewId = findLayoutTabByContent(state, chat)!.tab.id;
    const paneId = state.focusedPaneId!;
    // Dropped where it already is: still a preview.
    const unmoved = moveLayoutTab(state, previewId, { kind: "pane", paneId, index: 0 });
    expect(previews(unmoved)).toEqual([[["~thread", "pull-requests"]]]);
    const reordered = moveLayoutTab(state, previewId, { kind: "pane", paneId, index: 1 });
    expect(previews(reordered)).toEqual([[["pull-requests", "thread"]]]);
    const split = moveLayoutTab(state, previewId, { kind: "split", paneId, side: "right" });
    expect(previews(split)).toEqual([[["pull-requests"]], [["thread"]]]);
    const promoted = replaceLayoutTabContent(state, previewId, otherChat);
    expect(previews(promoted)).toEqual([[["~other", "pull-requests"]]]);
    const blanked = replaceLayoutTabContent(state, previewId, { kind: "launcher", id: "l" });
    expect(previews(blanked)).toEqual([[["launcher", "pull-requests"]]]);
  });

  it("a message sent from a chat keeps its preview tab, a draft's through its promotion", () => {
    const draft: LayoutTabContent = {
      kind: "chat",
      target: { kind: "draft", draftId: DraftId.make("draft") },
    };
    const state = openLayoutTab(previewing(draft), pulls);
    const tabId = findLayoutTabByContent(state, draft)!.tab.id;
    const kept = keepLayoutChatTabs(state, "draft:draft");
    expect(previews(kept)).toEqual([[["chat", "pull-requests"]]]);
    expect(previews(replaceLayoutTabContent(kept, tabId, chat))).toEqual([
      [["thread", "pull-requests"]],
    ]);
    // Already kept, or no tab for that chat: nothing changes.
    expect(keepLayoutChatTabs(kept, "draft:draft")).toBe(kept);
    expect(keepLayoutChatTabs(state, targetKey({ kind: "server", threadRef }))).toBe(state);
  });

  it("moves a tab to a new column right of its own, but not the window's only pane's only tab", () => {
    const state = openLayoutTab(withChat(), pulls);
    const pullsId = findLayoutTabByContent(state, pulls)!.tab.id;
    const moved = moveLayoutTabToNewColumn(state, pullsId);
    expect(kinds(moved)).toEqual([[["chat:thread"]], [["pull-requests"]]]);
    expect(selectFocusedTab(moved)?.id).toBe(pullsId);
    // Its pane's last tab moves too, and the column it leaves closes.
    expect(kinds(moveLayoutTabToNewColumn(moved, pullsId))).toEqual([
      [["chat:thread"]],
      [["pull-requests"]],
    ]);
    const lone = withChat();
    expect(moveLayoutTabToNewColumn(lone, selectFocusedTab(lone)!.id)).toBe(lone);
  });

  it("can close any tab but the window's lone blank one", () => {
    const blank = createLayoutState();
    expect(canCloseLayoutTab(blank, selectFocusedTab(blank)!.id)).toBe(false);
    const chatOnly = withChat();
    expect(canCloseLayoutTab(chatOnly, selectFocusedTab(chatOnly)!.id)).toBe(true);
  });

  it("restores a closed preview as a preview, unless its pane has another", () => {
    const state = openLayoutTab(previewing(chat), pulls);
    const closed = closeLayoutTab(state, findLayoutTabByContent(state, chat)!.tab.id);
    expect(previews(restoreClosedLayoutTab(closed))).toEqual([[["~thread", "pull-requests"]]]);
    const busy = showLayoutChatPreview(closed, selectFocusedTab(closed)!.id, otherChat);
    expect(previews(busy)).toEqual([[["pull-requests", "~other"]]]);
    expect(previews(restoreClosedLayoutTab(busy))).toEqual([
      [["thread", "pull-requests", "~other"]],
    ]);
  });

  it("decodes the preview flag, and makes each pane's shown chat its preview in old saves", () => {
    let state = openLayoutTab(previewing(chat), otherChat);
    state = closeLayoutTab(state, findLayoutTabByContent(state, chat)!.tab.id);
    state = restoreClosedLayoutTab(state);
    const json = JSON.stringify(state);
    const saved = JSON.parse(json) as LayoutState;
    expect(decodePersistedLayoutState(saved)).toEqual(saved);
    expect(previews(decodePersistedLayoutState(saved))).toEqual([[["~thread", "other"]]]);
    // One preview per pane, whatever was saved.
    const doubled = JSON.parse(json, (_key, value: unknown) =>
      value && typeof value === "object" && "content" in value
        ? { ...value, preview: true }
        : value,
    );
    expect(previews(decodePersistedLayoutState(doubled))).toEqual([[["~thread", "other"]]]);
    // Saved before previews: no flag, and the pane's shown chat becomes its preview.
    const legacy = JSON.parse(json, (key, value: unknown) =>
      key === "preview" ? undefined : value,
    );
    expect(previews(decodePersistedLayoutState(legacy))).toEqual([[["thread", "other"]]]);
    const migrated = decodePersistedLayoutState(legacy, { previewActiveChats: true });
    expect(previews(migrated)).toEqual([[["~thread", "other"]]]);
  });

  it("decodes a saved layout and drops what it does not recognize", () => {
    const saved = JSON.parse(JSON.stringify(openLayoutColumn(withChat(), pulls))) as LayoutState;
    expect(decodePersistedLayoutState(saved)).toEqual(saved);
    const broken = {
      ...saved,
      columns: [
        ...saved.columns,
        {
          id: "c",
          width: 1,
          panes: [
            {
              id: "p",
              // Saved when a thread's panels were tabs: they are part of its tab now.
              tabs: [{ id: "t", content: { kind: "surface", threadRef, surfaceId: "diff" } }],
            },
          ],
        },
      ],
      focusedPaneId: "missing",
    };
    const decoded = decodePersistedLayoutState(broken);
    expect(kinds(decoded)).toEqual([[["chat:thread"]], [["pull-requests"]]]);
    expect(decoded.focusedPaneId).toBe(saved.columns[0]!.panes[0]!.id);
    expect(kinds(decodePersistedLayoutState("garbage"))).toEqual([[["launcher"]]]);
  });
});

describe("showRouteInLayout", () => {
  const route = (content: LayoutTabContent) => content as never;

  it("previews a thread beside a kept chat or in a preview's place, and opens pages beside", () => {
    const switched = showRouteInLayout(withChat(), route(otherChat), route(chat));
    expect(previews(switched)).toEqual([[["thread", "~other"]]]);
    const replaced = showRouteInLayout(switched, route(thirdChat), route(otherChat));
    expect(previews(replaced)).toEqual([[["thread", "~third"]]]);
    const withPage = showRouteInLayout(replaced, { kind: "pull-requests" }, route(thirdChat));
    expect(previews(withPage)).toEqual([[["thread", "~third", "pull-requests"]]]);
    // Back to a thread while the page is focused: the pane's preview moves beside the page.
    const fromPage = showRouteInLayout(withPage, route(otherChat), { kind: "pull-requests" });
    expect(previews(fromPage)).toEqual([[["thread", "pull-requests", "~other"]]]);
    // A thread that has a tab is focused where it is.
    const back = showRouteInLayout(replaced, route(chat), route(thirdChat));
    expect(previews(back)).toEqual([[["thread", "~third"]]]);
    expect(selectFocusedTab(back)?.content).toEqual(chat);
  });

  it("fills a blank tab with a preview", () => {
    const state = showRouteInLayout(createLayoutState(), route(chat), { kind: "other" });
    expect(previews(state)).toEqual([[["~thread"]]]);
  });

  it("turns the focused chat blank when the app goes home from it", () => {
    expect(kinds(showRouteInLayout(withChat(), { kind: "other" }, route(chat)))).toEqual([
      [["launcher"]],
    ]);
  });
});
