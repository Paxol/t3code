import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Outlet, useMatches, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useLayoutEffect } from "react";

import { SidebarInset } from "../components/ui/sidebar";
import { useRightPanelStore } from "../rightPanelStore";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import { countLayoutTabs, selectFocusedTab } from "./layoutModel";
import {
  navigateToContent,
  resolveTargetThreadRef,
  routeContentKey,
  showRouteInLayout,
  useLiveRouteStore,
  type LayoutRouteContent,
} from "./layoutRuntime";
import { registerLayoutShortcuts } from "./layoutShortcuts";
import { useLayoutStore } from "./layoutStore";
import { SurfaceHost } from "./SurfaceHost";

const PAGE_PATHS: Record<string, "pull-requests" | "issues"> = {
  "/pull-requests": "pull-requests",
  "/issues": "issues",
};

/** Routes the panes show; any other page (Workflows, a linked thread…) still owns the window. */
export function useLayoutRoute(shownTarget: ThreadRouteTarget | null): LayoutRouteContent | null {
  const pathname = useMatches({ select: (matches) => matches.at(-1)?.pathname ?? "" });
  if (shownTarget) return { kind: "chat", target: shownTarget };
  const page = PAGE_PATHS[pathname];
  if (page) return { kind: page };
  // Home shows the tabs; its blank tab offers what home's automatic new draft used to.
  return pathname === "/" ? { kind: "other" } : null;
}

let restoredSession = false;

export function LayoutWorkspace(props: {
  readonly route: LayoutRouteContent;
  readonly modalOpen: boolean;
}) {
  const { route, modalOpen } = props;
  const router = useRouter();
  const routeKey = routeContentKey(route);

  // Takes the key so the effect below re-runs exactly when the route changes.
  const syncRoute = useEffectEvent((_routeKey: string) => {
    const previous = useLiveRouteStore.getState().route;
    const store = useLayoutStore.getState();
    const wasBlank =
      countLayoutTabs(store.layout) === 1 &&
      selectFocusedTab(store.layout)?.content.kind === "launcher";
    store.update((layout) => showRouteInLayout(layout, route, previous));
    useLiveRouteStore.setState({ route, ready: true });
    const shownRef = route.kind === "chat" ? resolveTargetThreadRef(route.target) : null;
    if (wasBlank && shownRef) applyDefaultPanes(shownRef);
    if (!restoredSession && route.kind === "other") {
      // Reopening the app at home brings back the tab that had focus.
      const focused = selectFocusedTab(useLayoutStore.getState().layout);
      if (focused && focused.content.kind !== "launcher") {
        navigateToContent(router, focused.content);
      }
    }
    restoredSession = true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the router into the layout store before paint, so the route's tab exists when the panes draw
  useLayoutEffect(() => syncRoute(routeKey), [routeKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a later mount starts over from a saved focus that its route may not match
  useLayoutEffect(() => () => useLiveRouteStore.setState({ ready: false }), []);
  // The panes draw once the layout has taken in the route, so no chat mounts in the wrong role.
  const ready = useLiveRouteStore((state) => state.ready);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the layout shortcuts on the window
  useEffect(() => registerLayoutShortcuts(router), [router]);

  // Only the route can draw the Pull requests or Issues page; every pane draws its own chat.
  const page = route.kind === "chat" || route.kind === "other" || modalOpen ? null : <Outlet />;

  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={modalOpen}
      data-layout-workspace=""
    >
      {ready ? <SurfaceHost page={page} modalOpen={modalOpen} /> : null}
    </SidebarInset>
  );
}

function applyDefaultPanes(threadRef: ScopedThreadRef) {
  const { defaultPanes } = useLayoutStore.getState().settings;
  if (defaultPanes === "chat-terminal") {
    useTerminalUiStateStore.getState().setTerminalOpen(threadRef, true);
  } else if (defaultPanes === "chat-side") {
    useRightPanelStore.getState().show(threadRef);
  }
}
