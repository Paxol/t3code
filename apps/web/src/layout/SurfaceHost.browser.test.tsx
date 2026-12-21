import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";
import { createLayoutState, type LayoutState } from "./layoutModel";
import { registerLayoutShortcuts } from "./layoutShortcuts";
import { useLayoutStore } from "./layoutStore";
import { SurfaceHost } from "./SurfaceHost";

function seed(layout: LayoutState) {
  useLayoutStore.setState({ layout });
}

/** HTML5 drag events as a browser sends them; Playwright's mouse drag does not start one here. */
async function drag(
  source: HTMLElement,
  target: HTMLElement | (() => HTMLElement | null),
  at: "start" | "bottom",
) {
  const dataTransfer = new DataTransfer();
  const fire = (element: HTMLElement, type: string) => {
    const rect = element.getBoundingClientRect();
    element.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer,
        clientX: rect.left + 2,
        clientY: at === "bottom" ? rect.bottom - 2 : rect.top + rect.height / 2,
      }),
    );
  };
  fire(source, "dragstart");
  // The drop zones render once the drag starts.
  const element = await vi.waitFor(() => {
    const found = typeof target === "function" ? target() : target;
    if (!found) throw new Error("drop target not rendered yet");
    return found;
  });
  fire(element, "dragenter");
  fire(element, "dragover");
  fire(element, "drop");
  fire(source, "dragend");
}

function freshLayout() {
  localStorage.clear();
  seed(createLayoutState());
}

describe("SurfaceHost", () => {
  it("adds, closes and reorders tabs, and opens and splits panes", async () => {
    freshLayout();
    await using screen = await render(
      <div style={{ display: "flex", height: 600, width: 1000 }}>
        <SurfaceHost page={null} modalOpen={false} />
      </div>,
      { router: "/" },
    );
    using _shortcuts = { [Symbol.dispose]: registerLayoutShortcuts(screen.router!) };

    await expect.element(page.getByRole("tab", { name: /New tab/ })).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Pull requests" })).toBeVisible();

    // The strip's + adds a second blank tab.
    await page.getByRole("button", { name: "New tab" }).click();
    expect(page.getByRole("tab").all()).toHaveLength(2);

    // ctrl+\ opens a pane to the right, ctrl+shift+\ splits it down.
    await userEvent.keyboard("{Control>}\\{/Control}");
    await expect.poll(() => document.querySelectorAll("[data-layout-pane]").length).toBe(2);
    await userEvent.keyboard("{Control>}{Shift>}\\{/Shift}{/Control}");
    await expect.poll(() => document.querySelectorAll("[data-layout-pane]").length).toBe(3);
    expect(useLayoutStore.getState().layout.columns.map((column) => column.panes.length)).toEqual([
      1, 2,
    ]);

    // Closing the only tab of a pane closes the pane.
    const focusedPaneId = useLayoutStore.getState().layout.focusedPaneId!;
    const closeButton = page
      .getByRole("tab")
      .filter({ has: page.getByRole("button") })
      .all()
      .find((tab) => tab.element().closest(`[data-layout-pane="${focusedPaneId}"]`));
    await closeButton!.getByRole("button").click();
    await expect.poll(() => document.querySelectorAll("[data-layout-pane]").length).toBe(2);

    // Dragging the first pane's second tab onto the second pane's tab moves it there.
    const panes = () => document.querySelectorAll("[data-layout-pane]");
    const firstPaneTabs = panes()[0]!.querySelectorAll<HTMLElement>('[role="tab"]');
    expect(firstPaneTabs).toHaveLength(2);
    await drag(firstPaneTabs[1]!, panes()[1]!.querySelector<HTMLElement>('[role="tab"]')!, "start");
    await expect
      .poll(() =>
        useLayoutStore.getState().layout.columns.map((column) => column.panes[0]!.tabs.length),
      )
      .toEqual([1, 2]);

    // Reordering inside a strip: the last tab dropped before the first.
    const secondPaneTabs = () =>
      Array.from(panes()[1]!.querySelectorAll<HTMLElement>('[role="tab"]')).map(
        (tab) => tab.dataset.layoutTabId,
      );
    const before = secondPaneTabs();
    await drag(
      panes()[1]!.querySelectorAll<HTMLElement>('[role="tab"]')[1]!,
      panes()[1]!.querySelectorAll<HTMLElement>('[role="tab"]')[0]!,
      "start",
    );
    await expect.poll(secondPaneTabs).toEqual([before[1], before[0]]);

    // Dropping a tab on the bottom of a pane splits it off below.
    await drag(
      panes()[1]!.querySelectorAll<HTMLElement>('[role="tab"]')[0]!,
      () => panes()[0]!.querySelector<HTMLElement>(".z-40"),
      "bottom",
    );
    await expect
      .poll(() => useLayoutStore.getState().layout.columns.map((column) => column.panes.length))
      .toEqual([2, 1]);
  });

  it("puts the + right after the last tab, and keeps it in view once the tabs overflow", async () => {
    freshLayout();
    await using _screen = await render(
      <div style={{ display: "flex", height: 400, width: 600 }}>
        <SurfaceHost page={null} modalOpen={false} />
      </div>,
      { router: "/" },
    );
    const strip = () => document.querySelector<HTMLElement>("[data-layout-pane-strip]")!;
    const plus = () => strip().querySelector<HTMLElement>("button[aria-label='New tab']")!;
    const tabs = () => strip().querySelectorAll<HTMLElement>("[role='tab']");
    const gapAfterLastTab = () =>
      plus().getBoundingClientRect().left -
      tabs()[tabs().length - 1]!.getBoundingClientRect().right;

    await expect.poll(() => tabs().length).toBe(1);
    await page.getByRole("button", { name: "New tab" }).click();
    await expect.poll(() => tabs().length).toBe(2);
    expect(gapAfterLastTab()).toBeGreaterThanOrEqual(0);
    expect(gapAfterLastTab()).toBeLessThan(8);
    // The rest of the strip stays empty, for dropping, double-clicking and dragging the window.
    expect(
      strip().getBoundingClientRect().right - plus().getBoundingClientRect().right,
    ).toBeGreaterThan(100);

    for (let count = 3; count <= 8; count += 1) {
      await page.getByRole("button", { name: "New tab" }).click();
      await expect.poll(() => tabs().length).toBe(count);
    }
    const scroller = tabs()[0]!.parentElement!;
    expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
    // The tab just opened scrolls into view.
    await expect
      .poll(() => tabs()[tabs().length - 1]!.getBoundingClientRect().right)
      .toBeLessThanOrEqual(scroller.getBoundingClientRect().right + 1);
    expect(plus().getBoundingClientRect().right).toBeLessThanOrEqual(
      strip().getBoundingClientRect().right,
    );
    await page.getByRole("button", { name: "New tab" }).click();
    await expect.poll(() => tabs().length).toBe(9);
  });

  it("persists the layout to local storage", async () => {
    freshLayout();
    await using _screen = await render(<SurfaceHost page={null} modalOpen={false} />, {
      router: "/",
    });
    useLayoutStore.getState().setSettings({ newTabPosition: "end" });
    const saved = JSON.parse(localStorage.getItem("t3code:layout:v1") ?? "{}") as {
      state?: { settings?: { newTabPosition?: string }; layout?: { columns?: unknown[] } };
    };
    expect(saved.state?.settings?.newTabPosition).toBe("end");
    expect(saved.state?.layout?.columns).toHaveLength(1);
  });
});
