import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { type M, msg, useGT, useMessages } from "gt-react";
import { CircleDotIcon, MessageSquareIcon, PlusIcon, SquareDashedIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { canShareWithGuestAtom } from "../components/chat/guestShareAvailability";
import { useComposerDraftStore } from "../composerDraftStore";
import { contextMenuSourceOf } from "../contextMenuSource";
import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { useProject, useQuietThreadShell } from "../state/entities";
import { workspaceTitlebarClassNames } from "./layoutChrome";
import {
  allLayoutPanes,
  canCloseLayoutTab,
  findLayoutTab,
  moveLayoutTab,
  type LayoutPane,
  type LayoutState,
  type LayoutTab,
} from "./layoutModel";
import {
  activateTabFromUser,
  closeOtherTabsFromUser,
  closeTabFromUser,
  keepTabFromUser,
  moveTabToNewColumnFromUser,
  openNewTab,
  requestThreadRename,
  splitTabFromUser,
} from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";
import { beginTabDrag, endTabDrag, readDraggedTabId } from "./tabDrag";

/** Leaves the title bar room above the tabs to drag the window by. */
const PANE_TAB_HEIGHT_CLASS = "h-[calc(var(--workspace-topbar-height)-0.75rem)]";

export function PaneTabs(props: {
  readonly pane: LayoutPane;
  readonly dimmed: boolean;
  readonly titlebar: { readonly first: boolean; readonly last: boolean } | null;
}) {
  const { pane } = props;
  const gt = useGT();
  const router = useRouter();
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const onDragOver = (event: DragEvent<HTMLElement>, index: number) => {
    if (readDraggedTabId(event) === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropIndex !== index) setDropIndex(index);
  };
  const onDrop = (event: DragEvent<HTMLElement>, index: number) => {
    const tabId = readDraggedTabId(event);
    setDropIndex(null);
    if (tabId === null) return;
    event.preventDefault();
    event.stopPropagation();
    const from = pane.tabs.findIndex((tab) => tab.id === tabId);
    // Dropping after itself in the same strip lands where it already is.
    const target = from >= 0 && from < index ? index - 1 : index;
    useLayoutStore
      .getState()
      .update((layout) =>
        moveLayoutTab(layout, tabId, { kind: "pane", paneId: pane.id, index: target }),
      );
    endTabDrag();
    activateTabFromUser(router, tabId);
  };

  return (
    <div
      role="tablist"
      aria-orientation="horizontal"
      data-layout-pane-strip=""
      className={cn(
        "relative flex shrink-0 items-end",
        props.titlebar
          ? workspaceTitlebarClassNames(props.titlebar)
          : "h-[calc(var(--workspace-topbar-height)-0.5rem)]",
      )}
      onDragOver={(event) => onDragOver(event, pane.tabs.length)}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropIndex(null);
      }}
      onDrop={(event) => onDrop(event, pane.tabs.length)}
      onDoubleClick={(event) => {
        if (event.target === event.currentTarget) openNewTab();
      }}
    >
      {pane.tabs[0]?.id === pane.activeTabId ? (
        // With no inline offset it sits at the strip's content start, after any title bar
        // inset: right under a first active tab, where it squares the pane's corner.
        <span aria-hidden className="pointer-events-none absolute top-full size-3.5 pane-surface" />
      ) : null}
      {/* Hugs its tabs so the + follows the last one, and scrolls once they overflow. Its
          padding keeps the active tab's feet inside the scroll clip. */}
      <div className="-mx-2.5 flex min-w-0 items-center gap-0.5 overflow-x-auto px-2.5 [scrollbar-width:none]">
        {pane.tabs.map((tab, index) => (
          <PaneTab
            key={tab.id}
            tab={tab}
            active={tab.id === pane.activeTabId}
            paneDimmed={props.dimmed}
            dropBefore={dropIndex === index}
            onDragOver={(event) => {
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              onDragOver(event, event.clientX > rect.left + rect.width / 2 ? index + 1 : index);
            }}
            onDrop={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              onDrop(event, event.clientX > rect.left + rect.width / 2 ? index + 1 : index);
            }}
          />
        ))}
        {dropIndex === pane.tabs.length ? (
          <span aria-hidden className="h-5 w-0.5 shrink-0 rounded-full bg-primary" />
        ) : null}
      </div>
      <button
        type="button"
        className={cn(
          "ms-0.5 flex w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground [-webkit-app-region:no-drag]",
          PANE_TAB_HEIGHT_CLASS,
        )}
        aria-label={gt`New tab`}
        onClick={() => {
          useLayoutStore.getState().update((layout) => ({ ...layout, focusedPaneId: pane.id }));
          openNewTab();
        }}
      >
        <PlusIcon className="size-3.5" />
      </button>
    </div>
  );
}

type PaneTabProps = {
  readonly tab: LayoutTab;
  readonly active: boolean;
  readonly paneDimmed: boolean;
  readonly dropBefore: boolean;
  readonly onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLDivElement>) => void;
};

type OpenTabMenu = (event: ReactMouseEvent) => void;

function PaneTab(props: PaneTabProps) {
  const { content } = props.tab;
  if (content.kind === "chat" && content.target.kind === "server") {
    return <ThreadPaneTab {...props} threadRef={content.target.threadRef} />;
  }
  return <BasicPaneTab {...props} />;
}

function BasicPaneTab(props: PaneTabProps) {
  const router = useRouter();
  const m = useMessages();
  const openMenu: OpenTabMenu = (event) =>
    showTabMenu(
      event,
      buildLayoutTabMenuItems(useLayoutStore.getState().layout, props.tab.id, m),
      (id) => runLayoutTabMenuAction(router, id, props.tab.id),
    );
  return <PaneTabView {...props} label={useTabLabel(props.tab)} onOpenMenu={openMenu} />;
}

/** A thread's tab: the layout's actions, then the thread actions its chat header offers. */
function ThreadPaneTab(props: PaneTabProps & { readonly threadRef: ScopedThreadRef }) {
  const { tab, threadRef } = props;
  const router = useRouter();
  const m = useMessages();
  const thread = useQuietThreadShell(threadRef);
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(threadRef.environmentId));
  const { openMenu } = useThreadActionMenu({
    threadRef,
    projectCwd: project?.workspaceRoot ?? null,
    onStartRename: () => {
      activateTabFromUser(router, tab.id);
      requestThreadRename(threadRef);
    },
    canShareWithGuest,
    leadingItems: () => buildLayoutTabMenuItems(useLayoutStore.getState().layout, tab.id, m),
    onLeadingAction: (id) => {
      if (isLayoutTabMenuId(id)) runLayoutTabMenuAction(router, id, tab.id);
    },
  });
  return (
    <PaneTabView
      {...props}
      label={useTabLabel(tab)}
      onOpenMenu={(event) => {
        event.preventDefault();
        openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
      }}
    />
  );
}

function showTabMenu<T extends string>(
  event: ReactMouseEvent,
  items: readonly ContextMenuItem<T>[],
  run: (id: T) => void,
): void {
  event.preventDefault();
  const api = readLocalApi();
  if (!api || items.length === 0) return;
  void api.contextMenu
    .show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event))
    .then((id) => {
      if (id !== null) run(id);
    });
}

type LayoutTabMenuId =
  | "layout:keep"
  | "layout:split-right"
  | "layout:split-down"
  | "layout:new-column"
  | "layout:close-tab"
  | "layout:close-other-tabs";

function isLayoutTabMenuId(id: string): id is LayoutTabMenuId {
  return id.startsWith("layout:");
}

/** The layout's actions on a tab, in the order and groups of the panes redesign's tab menu. */
function buildLayoutTabMenuItems(
  layout: LayoutState,
  tabId: string,
  m: M,
): ContextMenuItem<LayoutTabMenuId>[] {
  const location = findLayoutTab(layout, tabId);
  if (!location) return [];
  const hasSiblings = location.pane.tabs.length > 1;
  const items: ContextMenuItem<LayoutTabMenuId>[] = [
    ...(location.tab.preview
      ? [{ id: "layout:keep", label: m(msg("Keep open")), icon: "pin" } as const]
      : []),
    { id: "layout:split-right", label: m(msg("Split right")) },
    { id: "layout:split-down", label: m(msg("Split down")) },
  ];
  if (hasSiblings || allLayoutPanes(layout).length > 1) {
    items.push({ id: "layout:new-column", label: m(msg("Move to a new column")) });
  }
  // The redesign's "Copy link" sits here; a thread's own actions below already offer it.
  if (canCloseLayoutTab(layout, tabId)) {
    items.push({ id: "layout:close-tab", label: m(msg("Close")), separatorBefore: true });
  }
  if (hasSiblings) {
    items.push({ id: "layout:close-other-tabs", label: m(msg("Close others")) });
  }
  return items;
}

function runLayoutTabMenuAction(router: AnyRouter, action: LayoutTabMenuId, tabId: string): void {
  switch (action) {
    case "layout:keep":
      keepTabFromUser(tabId);
      return;
    case "layout:split-right":
      splitTabFromUser(router, tabId, "right");
      return;
    case "layout:split-down":
      splitTabFromUser(router, tabId, "down");
      return;
    case "layout:new-column":
      moveTabToNewColumnFromUser(router, tabId);
      return;
    case "layout:close-tab":
      closeTabFromUser(router, tabId);
      return;
    case "layout:close-other-tabs":
      closeOtherTabsFromUser(router, tabId);
      return;
  }
}

function PaneTabView(props: {
  readonly onOpenMenu: OpenTabMenu;
  readonly label: TabLabel;
  readonly tab: LayoutTab;
  readonly active: boolean;
  readonly paneDimmed: boolean;
  readonly dropBefore: boolean;
  readonly onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLDivElement>) => void;
}) {
  const { tab, active, label } = props;
  const gt = useGT();
  const router = useRouter();
  const close = (event: ReactMouseEvent) => {
    event.stopPropagation();
    closeTabFromUser(router, tab.id);
  };
  const tabRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the strip, once its tabs overflow, to show the tab that became active
  useEffect(() => {
    if (active) tabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <>
      {props.dropBefore ? (
        <span aria-hidden className="h-5 w-0.5 shrink-0 rounded-full bg-primary" />
      ) : null}
      <div
        ref={tabRef}
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        draggable
        data-layout-tab-id={tab.id}
        onDragStart={(event) => beginTabDrag(event, tab.id)}
        onDragEnd={() => endTabDrag()}
        onDragOver={props.onDragOver}
        onDrop={props.onDrop}
        onClick={() => activateTabFromUser(router, tab.id)}
        onContextMenu={props.onOpenMenu}
        onDoubleClick={() => {
          if (tab.preview) keepTabFromUser(tab.id);
        }}
        onAuxClick={(event) => {
          if (event.button === 1) close(event);
        }}
        onMouseDown={(event) => {
          // Middle-click would start autoscroll.
          if (event.button === 1) event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activateTabFromUser(router, tab.id);
          }
        }}
        className={cn(
          "group/tab relative flex max-w-60 min-w-0 shrink-0 cursor-pointer items-center gap-1.75 rounded-t-lg ps-2.5 pe-1.5 text-control select-none [-webkit-app-region:no-drag]",
          PANE_TAB_HEIGHT_CLASS,
          // An unfocused pane's labels step down a tier, so only the focused pane's tab reads strong.
          active
            ? cn("surface-pane-tab", props.paneDimmed ? "text-muted-foreground" : "text-foreground")
            : cn(
                "hover:bg-background/45 hover:text-foreground",
                props.paneDimmed ? "text-muted-foreground/70" : "text-muted-foreground",
              ),
        )}
      >
        <span className="relative flex shrink-0 items-center [&>img]:size-3.5 [&>svg]:size-3.5">
          {label.icon}
        </span>
        <span className={cn("truncate", tab.preview && "pe-0.5 italic")}>{label.title}</span>
        <button
          type="button"
          tabIndex={-1}
          aria-label={gt`Close ${{ title: label.title }}`}
          className={cn(
            "flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-accent",
            active ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100",
          )}
          onClick={close}
        >
          <XIcon className="size-3" />
        </button>
      </div>
    </>
  );
}

interface TabLabel {
  readonly title: string;
  readonly icon: React.ReactNode;
}

export function useTabLabel(tab: LayoutTab): TabLabel {
  const gt = useGT();
  const content = tab.content;
  const serverRef =
    content.kind === "chat" && content.target.kind === "server" ? content.target.threadRef : null;
  const shell = useQuietThreadShell(serverRef);
  const draftTitle = useComposerDraftStore((store) =>
    content.kind === "chat" && content.target.kind === "draft"
      ? store.getDraftSession(content.target.draftId)
        ? gt`New thread`
        : null
      : null,
  );
  switch (content.kind) {
    case "chat":
      return {
        title: shell?.title || draftTitle || gt`Thread`,
        icon: <MessageSquareIcon className="size-3 shrink-0" />,
      };
    case "pull-requests":
      return {
        title: gt`Pull requests`,
        icon: <PullRequestGlyph.pullRequest className="size-3 shrink-0" />,
      };
    case "issues":
      return { title: gt`Issues`, icon: <CircleDotIcon className="size-3 shrink-0" /> };
    case "launcher":
      return { title: gt`New tab`, icon: <SquareDashedIcon className="size-3 shrink-0" /> };
  }
}
