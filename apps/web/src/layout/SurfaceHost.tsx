import { useRouter } from "@tanstack/react-router";
import { T } from "gt-react";
import {
  Fragment,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from "react";

import type { ChatComposerHandle } from "../components/chat/ChatComposer";
import { ThreadRouteView } from "../components/ThreadRouteView";
import { Button } from "../components/ui/button";
import { ComposerHandleContext, useComposerHandleContext } from "../composerHandleContext";
import { cn } from "../lib/utils";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  findLayoutTab,
  moveLayoutTab,
  resizeLayoutColumns,
  resizeLayoutPanes,
  selectFocusedPane,
  type LayoutColumn,
  type LayoutPane,
  type LayoutTab,
  type LayoutTabDestination,
} from "./layoutModel";
import {
  activateTabFromUser,
  focusPaneFromUser,
  leavePaneChat,
  navigateToContent,
  PaneChatContext,
  useLiveRouteStore,
} from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";
import { NewTabLauncher } from "./NewTabLauncher";
import { PaneTabs, useTabLabel } from "./PaneTabs";
import { endTabDrag, readDraggedTabId, useTabDragStore } from "./tabDrag";

/**
 * A pane's body is a window of its own to what it draws: the strip above owns the title bar, so
 * headers need no window insets, and corner controls sit in the pane's corner.
 */
const PANE_BODY_STYLE = {
  "--workspace-titlebar-content-left": "var(--workspace-gutter-start)",
  "--workspace-native-controls-inset": "var(--workspace-gutter-end)",
  "--workspace-controls-top": "0px",
  "--workspace-controls-right": "0.75rem",
} as CSSProperties;

/** The canvas between panes and around them: the resize handles' size and the host's padding. */
const PANE_GAP_PX = 8;

/** Fits a route view, which draws as the window's `main`, to the pane. */
const PANE_FILL_CLASS =
  "flex min-h-0 flex-1 flex-col [&>main]:h-full! [&>main]:min-h-0 [&>main]:m-0! [&>main]:rounded-none! [&>main]:shadow-none!";

/**
 * Draws the columns and panes. Every pane draws the chat of its shown tab, with that thread's
 * panels and terminal inside the tab; the focused pane's is in the foreground. `page` is the
 * Pull requests or Issues page, which only the route can draw: it mounts in its tab.
 */
export function SurfaceHost(props: { readonly page: ReactNode; readonly modalOpen: boolean }) {
  const layout = useLayoutStore((state) => state.layout);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const multiplePanes =
    layout.columns.reduce((count, column) => count + column.panes.length, 0) > 1;
  const focusedPaneId = selectFocusedPane(layout)?.id ?? null;

  return (
    <div
      ref={setContainer}
      data-layout-host=""
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-(--app-chrome-background) surface-grain px-2 pb-2"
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
                // The padding on both sides and every handle take their width from the columns.
                const content = rect.width - (layout.columns.length + 1) * PANE_GAP_PX;
                const handleCenter = rect.left + (columnIndex + 0.5) * PANE_GAP_PX;
                const share = (clientX - handleCenter) / content - before;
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
            focusedPaneId={focusedPaneId}
            multiplePanes={multiplePanes}
            page={props.page}
            modalOpen={props.modalOpen}
          />
        </Fragment>
      ))}
    </div>
  );
}

function ColumnView(props: {
  readonly column: LayoutColumn;
  readonly first: boolean;
  readonly last: boolean;
  readonly focusedPaneId: string | null;
  readonly multiplePanes: boolean;
  readonly page: ReactNode;
  readonly modalOpen: boolean;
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
                const content = rect.height - (column.panes.length - 1) * PANE_GAP_PX;
                const handleCenter = rect.top + (paneIndex - 0.5) * PANE_GAP_PX;
                const share = (clientY - handleCenter) / content - before;
                useLayoutStore
                  .getState()
                  .update((current) => resizeLayoutPanes(current, column.id, paneIndex - 1, share));
              }}
            />
          ) : null}
          <PaneView
            pane={pane}
            focused={pane.id === props.focusedPaneId}
            multiplePanes={props.multiplePanes}
            titlebar={paneIndex === 0 ? { first: props.first, last: props.last } : null}
            page={props.page}
            modalOpen={props.modalOpen}
          />
        </Fragment>
      ))}
    </div>
  );
}

function PaneView(props: {
  readonly pane: LayoutPane;
  readonly focused: boolean;
  readonly multiplePanes: boolean;
  readonly titlebar: { readonly first: boolean; readonly last: boolean } | null;
  readonly page: ReactNode;
  readonly modalOpen: boolean;
}) {
  const { pane, focused } = props;
  const router = useRouter();
  const dragging = useTabDragStore((state) => state.draggingTabId !== null);
  const shown = pane.tabs.find((tab) => tab.id === pane.activeTabId);
  return (
    <section
      data-layout-pane={pane.id}
      data-focused={(focused && props.multiplePanes) || undefined}
      // Clips the active tab's outer foot where the tab meets the pane's edge.
      className="relative flex min-h-0 min-w-0 flex-col overflow-clip"
      style={{ flex: `${pane.size} 1 0px` }}
      onPointerDownCapture={() => focusPaneFromUser(router, pane.id)}
      onFocusCapture={() => focusPaneFromUser(router, pane.id)}
    >
      <PaneTabs pane={pane} dimmed={props.multiplePanes && !focused} titlebar={props.titlebar} />
      <div
        className="relative min-h-0 flex-1 overflow-clip rounded-pane pane-surface"
        style={PANE_BODY_STYLE}
      >
        {shown ? (
          <div
            // Keyed so a tab's view is its own: switching tabs never hands it to another thread.
            key={shown.id}
            role="tabpanel"
            className="absolute inset-0 flex min-h-0 min-w-0 flex-col"
          >
            <TabBody
              tab={shown}
              paneFocused={focused}
              page={props.page}
              modalOpen={props.modalOpen}
            />
          </div>
        ) : null}
        {dragging ? <DropZones paneId={pane.id} /> : null}
      </div>
    </section>
  );
}

function TabBody(props: {
  readonly tab: LayoutTab;
  readonly paneFocused: boolean;
  readonly page: ReactNode;
  readonly modalOpen: boolean;
}) {
  const { tab } = props;
  const router = useRouter();
  const content = tab.content;
  const onRoute = useLiveRouteStore((state) => state.route.kind === content.kind);
  if (content.kind === "launcher") return <NewTabLauncher tab={tab} />;
  if (content.kind === "chat") {
    return (
      <PaneChat
        tabId={tab.id}
        target={content.target}
        foreground={props.paneFocused}
        modalOpen={props.modalOpen}
      />
    );
  }
  return onRoute ? (
    <div className={PANE_FILL_CLASS}>{props.page}</div>
  ) : (
    <StandIn tab={tab} onShow={() => navigateToContent(router, content)} />
  );
}

/**
 * A pane's chat. The focused pane's has the window's composer handle, which the sidebar and
 * command palette reach; a standby one keeps a handle of its own for its panels, and stays out
 * of the window's area focus (F6, focus recovery) until its pane has focus.
 */
function PaneChat(props: {
  readonly tabId: string;
  readonly target: ThreadRouteTarget;
  readonly foreground: boolean;
  readonly modalOpen: boolean;
}) {
  const { tabId, foreground } = props;
  const windowComposer = useComposerHandleContext();
  const ownComposer = useRef<ChatComposerHandle | null>(null);
  return (
    <PaneChatContext value={foreground ? "foreground" : "standby"}>
      <ComposerHandleContext value={foreground ? windowComposer : ownComposer}>
        <div
          className={PANE_FILL_CLASS}
          data-workspace-unavailable={foreground ? undefined : "true"}
        >
          <ThreadRouteView
            target={props.target}
            background={props.modalOpen}
            standby={!foreground}
            onLeave={(to) => leavePaneChat(tabId, to)}
          />
        </div>
      </ComposerHandleContext>
    </PaneChatContext>
  );
}

/** A page tab the route does not show: pages draw through the route, so one click brings it. */
function StandIn({ tab, onShow }: { tab: LayoutTab; onShow: () => void }) {
  const label = useTabLabel(tab);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        {label.icon}
        <span className="max-w-64 truncate">{label.title}</span>
      </div>
      <Button size="sm" variant="outline" onClick={onShow}>
        <T>Show</T>
      </Button>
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
        "relative z-20 shrink-0",
        "before:absolute before:content-[''] after:absolute after:rounded-full after:opacity-0 after:content-['']",
        "after:bg-foreground/30 hover:after:opacity-100 active:after:bg-foreground/50 active:after:opacity-100",
        vertical
          ? "w-2 cursor-col-resize before:inset-y-0 before:-inset-x-1 after:start-[calc(50%-1px)] after:top-[calc(var(--workspace-topbar-height)+0.875rem)] after:bottom-3.5 after:w-0.5"
          : "h-2 cursor-row-resize before:inset-x-0 before:-inset-y-1 after:inset-x-3.5 after:top-[calc(50%-1px)] after:h-0.5",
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
