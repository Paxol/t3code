import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it keeps its first transform out of the timeout.
import "~/components/ChatView";
import "~/components/pullRequest/PullRequestsPage";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import {
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { createLayoutState } from "./layoutModel";
import { useLiveRouteStore } from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";

// The socket is the only fake layer, as in ChatView.browser.test.tsx: the app has no other seam
// for a fake environment, and these flows need the whole app shell.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- see above
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const allTabs = () =>
  useLayoutStore
    .getState()
    .layout.columns.flatMap((column) => column.panes)
    .flatMap((pane) => pane.tabs);

const columnKinds = () =>
  useLayoutStore
    .getState()
    .layout.columns.map((column) =>
      column.panes.map((pane) => pane.tabs.map((tab) => tab.content.kind)),
    );

it("draws a thread's panel inside its tab, and a second thread in the pane beside it", async () => {
  await page.viewport(1400, 900);
  const first = threadWithHistory("thread-layout", 1);
  const second = threadWithHistory("thread-beside", 1);
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useLayoutStore.setState({ layout: createLayoutState() });
  const firstRef = scopeThreadRef(ENVIRONMENT_ID, first.id);

  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  // The thread's chat fills the blank tab.
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await expect.poll(columnKinds).toEqual([[["chat"]]]);
  const panes = () => [...document.querySelectorAll<HTMLElement>("[data-layout-pane]")];
  const sidePanel = (pane: HTMLElement | undefined) =>
    pane?.querySelector("[data-preview-panel-mode='inline']") ?? null;

  // Its terminal and diff open inside its tab: the layout gets no tab or pane for them.
  useTerminalUiStateStore.getState().setTerminalOpen(firstRef, true);
  useRightPanelStore.getState().open(firstRef, "diff");
  await expect.poll(() => sidePanel(panes()[0])).not.toBeNull();
  expect(columnKinds()).toEqual([[["chat"]]]);

  // ctrl+\ opens a blank pane. A thread opened there shows beside the first, which stays drawn
  // with its panel.
  await userEvent.click(
    page.elementLocator(document.querySelector("[data-layout-pane-strip] [role='tab']")!),
  );
  await userEvent.keyboard("{Control>}\\{/Control}");
  await expect.poll(columnKinds).toEqual([[["chat"]], [["launcher"]]]);
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: second.id },
  });
  await expect.poll(columnKinds).toEqual([[["chat"]], [["chat"]]]);
  await expect.element(page.getByText(`Answer 0 for ${second.id}.`)).toBeVisible();
  await expect.element(page.getByText(`Answer 0 for ${first.id}.`)).toBeVisible();
  expect(sidePanel(panes()[0])).not.toBeNull();
  expect(sidePanel(panes()[1])).toBeNull();

  // Working in the first pane again brings its thread back to the route.
  await userEvent.click(page.getByText(`Answer 0 for ${first.id}.`));
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`);
  await expect.element(page.getByText(`Answer 0 for ${second.id}.`)).toBeVisible();
});

it("switches threads in the focused tab, and closes and restores tabs from the keyboard", async () => {
  await page.viewport(1400, 900);
  const first = threadWithHistory("thread-first", 1);
  const second = threadWithHistory("thread-second", 1);
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useLayoutStore.setState({ layout: createLayoutState() });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const chatIds = () =>
    useLayoutStore
      .getState()
      .layout.columns.flatMap((column) => column.panes)
      .flatMap((pane) => pane.tabs)
      .map((tab) =>
        tab.content.kind === "chat" && tab.content.target.kind === "server"
          ? tab.content.target.threadRef.threadId
          : tab.content.kind,
      );

  // Opening another thread replaces the focused chat tab.
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: second.id },
  });
  await expect.poll(chatIds).toEqual([second.id]);

  // ctrl+T adds a blank tab; the next thread opened fills it.
  await userEvent.click(page.getByRole("tab").first());
  await userEvent.keyboard("{Control>}t{/Control}");
  await expect.poll(chatIds).toEqual([second.id, "launcher"]);
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: first.id },
  });
  await expect.poll(chatIds).toEqual([second.id, first.id]);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  // ctrl+W closes the focused tab and the route follows focus to the tab left.
  await userEvent.click(page.getByRole("tab").nth(1));
  await userEvent.keyboard("{Control>}w{/Control}");
  await expect.poll(chatIds).toEqual([second.id]);
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`);

  // ctrl+shift+T brings it back where it was, live again.
  await userEvent.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
  await expect.poll(chatIds).toEqual([second.id, first.id]);
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`);

  // Pull requests open as a tab; the chat's tab stays and shows a way back.
  await userEvent.keyboard("{Control>}t{/Control}");
  await page.getByRole("tabpanel").getByRole("button", { name: "Pull requests" }).click();
  await expect.poll(chatIds).toEqual([second.id, first.id, "pull-requests"]);
  await expect.poll(() => router.state.location.pathname).toBe("/pull-requests");
  await expect.poll(() => useLiveRouteStore.getState().route.kind).toBe("pull-requests");
  // The Pull requests page has tabs of its own, so pick the strip's.
  await userEvent.click(
    page.elementLocator(document.querySelectorAll("[data-layout-pane-strip] [role='tab']")[1]!),
  );
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`);
});

it("opens navigated threads as italic preview tabs that a double-click keeps", async () => {
  await page.viewport(1400, 900);
  const first = threadWithHistory("thread-first", 1);
  const second = threadWithHistory("thread-second", 1);
  const third = threadWithHistory("thread-third", 1);
  using _environment = installFakeEnvironment([first, second, third]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useLayoutStore.setState({ layout: createLayoutState() });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const open = (threadId: string) =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId },
    });
  const strip = () => document.querySelector<HTMLElement>("[data-layout-pane-strip]")!;
  // Each tab as its thread id, with `~` for a preview drawn in italics.
  const shownTabs = () =>
    [...strip().querySelectorAll<HTMLElement>("[role='tab']")].map((element) => {
      const tab = useLayoutStore
        .getState()
        .layout.columns.flatMap((column) => column.panes)
        .flatMap((pane) => pane.tabs)
        .find((entry) => entry.id === element.dataset.layoutTabId);
      const name =
        tab?.content.kind === "chat" && tab.content.target.kind === "server"
          ? tab.content.target.threadRef.threadId
          : tab?.content.kind;
      const italic = element.querySelector(".italic") !== null;
      expect(italic).toBe(tab?.preview === true);
      return italic ? `~${name}` : name;
    });

  // Even a window's only tab shows it is a preview, and the next thread takes its place.
  await expect.poll(shownTabs).toEqual([`~${first.id}`]);
  await open(second.id);
  await expect.poll(shownTabs).toEqual([`~${second.id}`]);

  // A double-click keeps it, and opens no new tab.
  await userEvent.dblClick(page.getByRole("tab").first());
  await expect.poll(shownTabs).toEqual([second.id]);

  // The next thread opens beside the kept tab, and replaces that preview in turn.
  await open(third.id);
  await expect.poll(shownTabs).toEqual([second.id, `~${third.id}`]);
  await open(first.id);
  await expect.poll(shownTabs).toEqual([second.id, `~${first.id}`]);
  // A thread with a tab is focused where it is.
  await open(second.id);
  await expect.poll(shownTabs).toEqual([second.id, `~${first.id}`]);
  await expect.poll(() => useLiveRouteStore.getState().route.kind).toBe("chat");

  // Clicking the shown preview's thread again in the sidebar keeps it too.
  await open(first.id);
  await expect.poll(shownTabs).toEqual([second.id, `~${first.id}`]);
  const row = document.querySelector<HTMLElement>(
    `[data-thread-item="${ENVIRONMENT_ID}:${first.id}"]`,
  );
  await userEvent.click(page.elementLocator(row!));
  await expect.poll(shownTabs).toEqual([second.id, first.id]);

  // A double-click on the strip's empty space still opens a blank tab.
  strip().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await expect.poll(shownTabs).toEqual([second.id, first.id, "launcher"]);
});

it("keeps a preview tab once a message is sent from its chat", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("thread-send", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useLayoutStore.setState({ layout: createLayoutState() });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const previewFlags = () => allTabs().map((tab) => tab.preview === true);
  await expect.poll(previewFlags).toEqual([true]);

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Keep this tab{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  await expect.poll(previewFlags).toEqual([false]);

  // A draft's first message keeps its tab too, which the thread it becomes takes over.
  let launches = 0;
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, () => {
    launches += 1;
    return Effect.never;
  });
  const draftId = DraftId.make("draft-send");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-from-draft"),
    });
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });
  await expect.poll(previewFlags).toEqual([false, true]);
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("First message{Enter}");
  await vi.waitFor(() => expect(launches).toBe(1));
  await expect.poll(previewFlags).toEqual([false, false]);
});

it("offers the tab menu on right-click: keep, split, close, and the thread's own actions", async () => {
  await page.viewport(1400, 900);
  const first = threadWithHistory("thread-menu-first", 1);
  const second = threadWithHistory("thread-menu-second", 1);
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useLayoutStore.setState({ layout: createLayoutState() });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const stripTab = (index: number) =>
    page.elementLocator(document.querySelectorAll("[data-layout-pane-strip] [role='tab']")[index]!);
  const menuLabels = () =>
    [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].map((item) =>
      item.textContent?.trim(),
    );

  // A preview thread's tab: the layout's actions first, then the sidebar's thread actions.
  await expect.poll(() => allTabs().map((tab) => tab.preview === true)).toEqual([true]);
  await userEvent.click(stripTab(0), { button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "Keep open" })).toBeVisible();
  const labels = menuLabels();
  expect(labels.slice(0, 4)).toEqual(["Keep open", "Split right", "Split down", "Close"]);
  expect(labels).toContain("Pin thread");
  expect(labels.filter((label) => label === "Copy link")).toHaveLength(1);
  expect(labels).not.toContain("Close others");
  await page.getByRole("menuitem", { name: "Keep open" }).click();
  await expect.poll(() => allTabs().map((tab) => tab.preview === true)).toEqual([false]);
  // Rename edits the title in the chat's header.
  await userEvent.click(stripTab(0), { button: "right" });
  await page.getByRole("menuitem", { name: "Rename thread" }).click();
  await expect.element(page.getByRole("textbox", { name: "Thread title" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("textbox", { name: "Thread title" })).not.toBeInTheDocument();

  // With a sibling, the tab can move to a column of its own or close the others.
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: second.id },
  });
  await expect.poll(() => allTabs().length).toBe(2);
  await userEvent.click(stripTab(0), { button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "Close others" })).toBeVisible();
  expect(menuLabels()).not.toContain("Keep open");
  expect(menuLabels()).toContain("Move to a new column");
  await page.getByRole("menuitem", { name: "Split right" }).click();
  await expect.poll(columnKinds).toEqual([[["chat"]], [["chat"]]]);
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`);
});
