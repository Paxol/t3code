/**
 * Layout shortcuts. The 0.1.17 server owns keybindings.json and rejects commands it does not
 * know, so tab commands reuse the existing ones (rightPanel.new, rightPanel.close,
 * view.reopenClosed: still rebindable) and the pane chords are fixed here.
 */
import type { AnyRouter } from "@tanstack/react-router";

import { isMacPlatform } from "../lib/utils";
import { isTerminalFocused } from "../lib/terminalFocus";
import { registerCommands } from "../shortcuts/dispatcher";
import { focusAdjacentLayoutPane, focusAdjacentLayoutTab, selectFocusedTab } from "./layoutModel";
import {
  activateTabFromUser,
  closeTabFromUser,
  openNewPane,
  openNewTab,
  restoreClosedTabFromUser,
  splitFocusedPaneDown,
} from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";

function claim(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
}

/**
 * A thread's side panel has tabs of its own inside the thread's tab. With focus in it, the tab
 * commands are the panel's, which the chat handles as it does without panes.
 */
function sidePanelFocused(): boolean {
  return document.activeElement?.closest("[data-preview-panel-mode]") != null;
}

function focusTab(router: AnyRouter, change: typeof focusAdjacentLayoutTab, delta: 1 | -1) {
  const layout = useLayoutStore.getState().layout;
  const next = selectFocusedTab(change(layout, delta));
  if (next) activateTabFromUser(router, next.id);
}

function focusPane(router: AnyRouter, delta: 1 | -1) {
  const next = selectFocusedTab(focusAdjacentLayoutPane(useLayoutStore.getState().layout, delta));
  if (next) activateTabFromUser(router, next.id);
  const pane = document.querySelector<HTMLElement>(
    `[data-layout-pane="${CSS.escape(useLayoutStore.getState().layout.focusedPaneId ?? "")}"] [role="tab"][aria-selected="true"]`,
  );
  pane?.focus();
}

/** Fixed chords: mod+\ new pane, mod+shift+\ split down, mod+PageUp/PageDown tabs, mod+alt+←/→ panes. */
function onLayoutChord(router: AnyRouter, event: KeyboardEvent): boolean {
  const mac = isMacPlatform(navigator.platform);
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod || event.isComposing) return false;
  if (event.code === "Backslash" && !event.altKey) {
    // A terminal keeps ctrl+\ (SIGQUIT) on Windows and Linux.
    if (!mac && isTerminalFocused(document)) return false;
    claim(event);
    if (event.repeat) return true;
    if (event.shiftKey) splitFocusedPaneDown();
    else openNewPane();
    return true;
  }
  if ((event.key === "PageDown" || event.key === "PageUp") && !event.altKey && !event.shiftKey) {
    claim(event);
    focusTab(router, focusAdjacentLayoutTab, event.key === "PageDown" ? 1 : -1);
    return true;
  }
  if (
    (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
    event.altKey &&
    !event.shiftKey
  ) {
    claim(event);
    focusPane(router, event.key === "ArrowRight" ? 1 : -1);
    return true;
  }
  return false;
}

export function registerLayoutShortcuts(router: AnyRouter): () => void {
  return registerCommands(
    {
      "rightPanel.new": (event) => {
        if (sidePanelFocused()) return false;
        claim(event);
        if (!event.repeat) openNewTab();
      },
      "rightPanel.close": (event) => {
        const tab = selectFocusedTab(useLayoutStore.getState().layout);
        if (!tab || sidePanelFocused()) return false;
        claim(event);
        if (!event.repeat) closeTabFromUser(router, tab.id);
      },
      "view.reopenClosed": (event) => {
        if (event.repeat) {
          claim(event);
          return;
        }
        if (!restoreClosedTabFromUser(router)) return false;
        claim(event);
      },
    },
    {
      capture: true,
      // The pane's tabs exist whether or not a thread's panel is open.
      context: () => ({ rightPanelOpen: true }),
      onKeyDown: (event) => onLayoutChord(router, event),
    },
  );
}
