import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Outlet, useMatches, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useLayoutEffect } from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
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
  subscribeSurfaceSync,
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
    const liveRef = route.kind === "chat" ? resolveTargetThreadRef(route.target) : null;
    useLiveRouteStore.setState({ route, liveThreadKey: liveRef ? scopedThreadKey(liveRef) : null });
    if (wasBlank && liveRef) applyDefaultPanes(liveRef);
    if (!restoredSession && route.kind === "other") {
      // Reopening the app at home brings back the tab that had focus.
      const focused = selectFocusedTab(useLayoutStore.getState().layout);
      if (focused && focused.content.kind !== "launcher" && focused.content.kind !== "surface") {
        navigateToContent(router, focused.content);
      }
    }
    restoredSession = true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the router into the layout store before paint, so the route's tab exists when the panes draw
  useLayoutEffect(() => syncRoute(routeKey), [routeKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the surface tabs to the right panel and terminal stores, and registers the layout shortcuts
  useEffect(() => {
    const unsubscribeSync = subscribeSurfaceSync();
    const unregisterShortcuts = registerLayoutShortcuts(router);
    return () => {
      unsubscribeSync();
      unregisterShortcuts();
    };
  }, [router]);

  const live =
    route.kind === "chat" ? (
      <ThreadRouteView target={route.target} background={modalOpen} />
    ) : route.kind === "other" || modalOpen ? null : (
      <Outlet />
    );

  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={modalOpen}
      data-layout-workspace=""
    >
      <SurfaceHost live={live} />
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
