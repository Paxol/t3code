import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Fragment, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import {
  findLayoutTab,
  moveLayoutTab,
  resizeLayoutColumns,
  resizeLayoutPanes,
  targetKey,
  type LayoutColumn,
  type LayoutPane,
  type LayoutTab,
  type LayoutTabDestination,
} from "./layoutModel";
import {
  activateTabFromUser,
  focusPaneFromUser,
  navigateToContent,
  PaneHostedContext,
  registerSurfaceSlot,
  resolveTargetThreadRef,
  useLiveRouteStore,
  type LayoutRouteContent,
} from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";
import { NewTabLauncher } from "./NewTabLauncher";
import { PaneTabs, useTabLabel } from "./PaneTabs";
import { endTabDrag, readDraggedTabId, useTabDragStore } from "./tabDrag";

/** Inside a pane the strip owns the title bar, so headers below it need no window insets. */
const PANE_BODY_STYLE = {
  "--workspace-titlebar-content-left": "var(--workspace-gutter-start)",
  "--workspace-native-controls-inset": "var(--workspace-gutter-end)",
} as CSSProperties;

function liveTabId(panes: readonly LayoutPane[], route: LayoutRouteContent): string | null {
  for (const pane of panes) {
    for (const tab of pane.tabs) {
      if (isLiveTab(tab, route)) return tab.id;
    }
  }
  return null;
}

function isLiveTab(tab: LayoutTab, route: LayoutRouteContent): boolean {
  if (route.kind === "other") return false;
  if (route.kind === "chat") {
    return tab.content.kind === "chat" && targetKey(tab.content.target) === targetKey(route.target);
  }
  return tab.content.kind === route.kind;
}

/**
 * Draws the columns and panes. `live` is what the route renders (the thread's chat, or the
 * Pull requests or Issues page); it mounts in the tab that shows the route, hidden while
 * another tab of that pane is active, so its surfaces keep rendering.
 */
export function SurfaceHost({ live }: { live: ReactNode }) {
  const layout = useLayoutStore((state) => state.layout);
  const route = useLiveRouteStore((state) => state.route);
  const panes = layout.columns.flatMap((column) => column.panes);
  const hostTabId = liveTabId(panes, route);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  return (
    <div
      ref={setContainer}
      data-layout-host=""
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      {layout.columns.map((column, columnIndex) => (
        <Fragment key={column.id}>
          {columnIndex > 0 ? (
            <ResizeHandle
              orientation="vertical"
              onResize={(clientX) => {
                if (!container) return;
                const rect = container.getBoundingClientRect();
                const before = layout.columns
                  .slice(0, columnIndex - 1)
                  .reduce((sum, entry) => sum + entry.width, 0);
                const share = (clientX - rect.left) / rect.width - before;
                useLayoutStore
                  .getState()
                  .update((current) => resizeLayoutColumns(current, columnIndex - 1, share));
              }}
            />
          ) : null}
          <ColumnView
            column={column}
            first={columnIndex === 0}
            last={columnIndex === layout.columns.length - 1}
            focusedPaneId={layout.focusedPaneId}
            multiplePanes={panes.length > 1}
            hostTabId={hostTabId}
            live={live}
          />
        </Fragment>
      ))}
      {hostTabId === null && live !== null ? (
        // Until a tab takes the route (one render), keep it mounted out of sight.
        <div hidden>
          <PaneHostedContext value>{live}</PaneHostedContext>
        </div>
      ) : null}
    </div>
  );
}

function ColumnView(props: {
  readonly column: LayoutColumn;
  readonly first: boolean;
  readonly last: boolean;
  readonly focusedPaneId: string | null;
  readonly multiplePanes: boolean;
  readonly hostTabId: string | null;
  readonly live: ReactNode;
}) {
  const { column } = props;
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  return (
    <div
      ref={setElement}
      data-layout-column={column.id}
      className="flex min-h-0 min-w-0 flex-col"
      style={{ flex: `${column.width} 1 0px` }}
    >
      {column.panes.map((pane, paneIndex) => (
        <Fragment key={pane.id}>
          {paneIndex > 0 ? (
            <ResizeHandle
              orientation="horizontal"
              onResize={(_clientX, clientY) => {
                if (!element) return;
                const rect = element.getBoundingClientRect();
                const before = column.panes
                  .slice(0, paneIndex - 1)
                  .reduce((sum, entry) => sum + entry.size, 0);
                const share = (clientY - rect.top) / rect.height - before;
                useLayoutStore
                  .getState()
                  .update((current) => resizeLayoutPanes(current, column.id, paneIndex - 1, share));
              }}
            />
          ) : null}
          <PaneView
            pane={pane}
            focused={props.multiplePanes && pane.id === props.focusedPaneId}
            titlebar={paneIndex === 0 ? { first: props.first, last: props.last } : null}
            hostTabId={props.hostTabId}
            live={props.live}
          />
        </Fragment>
      ))}
    </div>
  );
}

function PaneView(props: {
  readonly pane: LayoutPane;
  readonly focused: boolean;
  readonly titlebar: { readonly first: boolean; readonly last: boolean } | null;
  readonly hostTabId: string | null;
  readonly live: ReactNode;
}) {
  const { pane } = props;
  const router = useRouter();
  const dragging = useTabDragStore((state) => state.draggingTabId !== null);
  return (
    <section
      data-layout-pane={pane.id}
      data-focused={props.focused || undefined}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col",
        props.focused &&
          "after:pointer-events-none after:absolute after:inset-0 after:z-30 after:border after:border-primary/25",
      )}
      style={{ flex: `${pane.size} 1 0px` }}
      onPointerDownCapture={() => focusPaneFromUser(router, pane.id)}
      onFocusCapture={() => focusPaneFromUser(router, pane.id)}
    >
      <PaneTabs pane={pane} focused={props.focused} titlebar={props.titlebar} />
      <div className="relative min-h-0 flex-1" style={PANE_BODY_STYLE}>
        {pane.tabs.map((tab) => {
          const active = tab.id === pane.activeTabId;
          const hostsLive = tab.id === props.hostTabId;
          if (!active && !hostsLive) return null;
          return (
            <div
              key={tab.id}
              role="tabpanel"
              className={cn("absolute inset-0 flex min-h-0 min-w-0 flex-col", !active && "hidden")}
            >
              {hostsLive ? (
                <PaneHostedContext value>
                  <div className="flex min-h-0 flex-1 flex-col [&>main]:h-full! [&>main]:min-h-0 [&>main]:m-0! [&>main]:rounded-none! [&>main]:shadow-none!">
                    {props.live}
                  </div>
                </PaneHostedContext>
              ) : (
                <TabBody tab={tab} onShow={() => navigateToContent(router, tab.content)} />
              )}
            </div>
          );
        })}
        {dragging ? <DropZones paneId={pane.id} /> : null}
      </div>
    </section>
  );
}

function TabBody({ tab, onShow }: { tab: LayoutTab; onShow: () => void }) {
  const liveThreadKey = useLiveRouteStore((state) => state.liveThreadKey);
  const content = tab.content;
  if (content.kind === "launcher") return <NewTabLauncher tab={tab} />;
  if (content.kind === "surface" && liveThreadKey === scopedThreadKey(content.threadRef)) {
    return (
      <div
        ref={(element) => {
          registerSurfaceSlot(tab.id, element);
          return () => registerSurfaceSlot(tab.id, null);
        }}
        data-layout-surface-slot={tab.id}
        className="flex min-h-0 flex-1 flex-col"
      />
    );
  }
  return <StandIn tab={tab} onShow={onShow} />;
}

/** A tab whose content draws through a route that is not live: one click brings it live. */
function StandIn({ tab, onShow }: { tab: LayoutTab; onShow: () => void }) {
  const gt = useGT();
  const label = useTabLabel(tab);
  const content = tab.content;
  const missing =
    content.kind === "chat" &&
    content.target.kind === "draft" &&
    resolveTargetThreadRef(content.target) === null;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        {label.icon}
        <span className="max-w-64 truncate">
          {content.kind === "surface" ? gt`Panel of another thread` : label.title}
        </span>
      </div>
      {missing ? (
        <p className="text-xs text-muted-foreground">
          <T>This draft is gone.</T>
        </p>
      ) : (
        <Button size="sm" variant="outline" onClick={onShow}>
          {content.kind === "surface" ? <T>Show its thread</T> : <T>Show</T>}
        </Button>
      )}
    </div>
  );
}

type DropSide = "left" | "right" | "down" | "center";

/** Dropping a tab on a pane's edge splits it off that side; the middle moves it into the pane. */
function DropZones({ paneId }: { paneId: string }) {
  const router = useRouter();
  const [side, setSide] = useState<DropSide | null>(null);
  const sideAt = (event: DragEvent<HTMLDivElement>): DropSide => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    if (y > 0.7) return "down";
    if (x < 0.25) return "left";
    if (x > 0.75) return "right";
    return "center";
  };
  return (
    <div
      className="absolute inset-0 z-40"
      onDragOver={(event) => {
        if (readDraggedTabId(event) === null) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const next = sideAt(event);
        if (next !== side) setSide(next);
      }}
      onDragLeave={() => setSide(null)}
      onDrop={(event) => {
        const tabId = readDraggedTabId(event);
        const dropSide = sideAt(event);
        setSide(null);
        endTabDrag();
        if (tabId === null) return;
        event.preventDefault();
        const destination: LayoutTabDestination =
          dropSide === "center"
            ? { kind: "pane", paneId }
            : { kind: "split", paneId, side: dropSide };
        useLayoutStore.getState().update((layout) => moveLayoutTab(layout, tabId, destination));
        if (findLayoutTab(useLayoutStore.getState().layout, tabId))
          activateTabFromUser(router, tabId);
      }}
    >
      {side ? (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute rounded-md border-2 border-primary/60 bg-primary/10",
            side === "center" && "inset-2",
            side === "left" && "inset-y-2 left-2 w-[calc(50%-0.5rem)]",
            side === "right" && "inset-y-2 right-2 w-[calc(50%-0.5rem)]",
            side === "down" && "inset-x-2 bottom-2 h-[calc(50%-0.5rem)]",
          )}
        />
      ) : null}
    </div>
  );
}

function ResizeHandle(props: {
  readonly orientation: "vertical" | "horizontal";
  readonly onResize: (clientX: number, clientY: number) => void;
}) {
  const vertical = props.orientation === "vertical";
  return (
    <div
      role="separator"
      aria-orientation={props.orientation}
      className={cn(
        "relative z-20 shrink-0 bg-border/60 hover:bg-primary/40 active:bg-primary/60",
        "before:absolute before:content-['']",
        vertical
          ? "w-px cursor-col-resize before:inset-y-0 before:-inset-x-1"
          : "h-px cursor-row-resize before:inset-x-0 before:-inset-y-1",
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const move = (moveEvent: PointerEvent) =>
          props.onResize(moveEvent.clientX, moveEvent.clientY);
        const end = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", end);
          handle.removeEventListener("pointercancel", end);
          document.body.style.removeProperty("cursor");
        };
        document.body.style.cursor = vertical ? "col-resize" : "row-resize";
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end);
        handle.addEventListener("pointercancel", end);
      }}
    />
  );
}
