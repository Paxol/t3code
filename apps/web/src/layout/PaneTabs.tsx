import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import type { ContextMenuItem, ScopedThreadRef } from "@t3tools/contracts";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { type M, msg, useGT, useMessages } from "gt-react";
import {
  CircleDotIcon,
  MessageSquareIcon,
  PlusIcon,
  SquareDashedIcon,
  SquareTerminalIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { previewRuntimeTabId } from "../browser/previewRuntimeTabId";
import { canShareWithGuestAtom } from "../components/chat/guestShareAvailability";
import { previewBridge } from "../components/preview/previewBridge";
import { SurfaceIcon, surfaceTitle, tabMuteMenuItem } from "../components/RightPanelTabs";
import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import { contextMenuSourceOf } from "../contextMenuSource";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { useOpenSurfaceInMainView } from "../hooks/useOpenSurfaceInMainView";
import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
import { useTheme } from "../hooks/useTheme";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { readThreadPreviewState, useThreadPreviewState } from "../previewStateStore";
import { isPreviewFileSurface, useRightPanelStore } from "../rightPanelStore";
import { readProject, readThreadShell, useProject, useQuietThreadShell } from "../state/entities";
import { workspaceTitlebarClassNames } from "./layoutChrome";
import {
  allLayoutPanes,
  canCloseLayoutTab,
  findLayoutTab,
  moveLayoutTab,
  THREAD_TERMINAL_SURFACE_ID,
  type LayoutPane,
  type LayoutState,
  type LayoutSurfaceContent,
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

const EMPTY_LABELS: ReadonlyMap<string, string> = new Map();

export function PaneTabs(props: {
  readonly pane: LayoutPane;
  readonly focused: boolean;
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
        "flex shrink-0 items-center gap-0.5 border-b border-border/60 px-1.5",
        props.titlebar ? workspaceTitlebarClassNames(props.titlebar) : "h-9",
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
      {/* Hugs its tabs so the + follows the last one, and scrolls once they overflow. */}
      <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {pane.tabs.map((tab, index) => (
          <PaneTab
            key={tab.id}
            tab={tab}
            active={tab.id === pane.activeTabId}
            paneFocused={props.focused}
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
          <span aria-hidden className="h-4 w-0.5 shrink-0 rounded-full bg-primary" />
        ) : null}
      </div>
      <button
        type="button"
        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground [-webkit-app-region:no-drag]"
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
  readonly paneFocused: boolean;
  readonly dropBefore: boolean;
  readonly onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLDivElement>) => void;
};

type OpenTabMenu = (event: ReactMouseEvent) => void;

function PaneTab(props: PaneTabProps) {
  const { content } = props.tab;
  if (content.kind === "surface") return <SurfacePaneTab {...props} content={content} />;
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

function SurfacePaneTab(props: PaneTabProps & { readonly content: LayoutSurfaceContent }) {
  const { tab, content } = props;
  const router = useRouter();
  const m = useMessages();
  const openInMainView = useOpenSurfaceInMainView(content.threadRef);
  const openMenu: OpenTabMenu = (event) => {
    const own = surfaceTabMenu(content, m);
    const layoutItems = buildLayoutTabMenuItems(useLayoutStore.getState().layout, tab.id, m);
    showTabMenu(
      event,
      [
        ...own.items,
        ...layoutItems.map((item, index) =>
          index === 0 && own.items.length > 0 ? { ...item, separatorBefore: true } : item,
        ),
      ],
      (id) => {
        if (isLayoutTabMenuId(id)) runLayoutTabMenuAction(router, id, tab.id);
        else if (id === "open-in-main-view") {
          if (own.surface?.kind === "thread" || own.surface?.kind === "linked-thread") {
            openInMainView(own.surface);
          }
        } else own.run(id);
      },
    );
  };
  return <PaneTabView {...props} label={useSurfaceTabLabel(content)} onOpenMenu={openMenu} />;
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

type SurfaceTabMenuId = "open-in-main-view" | "keep-open" | "copy-path" | "toggle-mute";

/** A surface's own actions, as its tab in the right panel offers them. */
function surfaceTabMenu(content: LayoutSurfaceContent, m: M) {
  const { threadRef, surfaceId } = content;
  const surface =
    useRightPanelStore
      .getState()
      .byThreadKey[scopedThreadKey(threadRef)]?.surfaces.find((entry) => entry.id === surfaceId) ??
    null;
  const previewState = readThreadPreviewState(threadRef);
  const previewTabId =
    surface?.kind === "preview" && surface.resourceId
      ? (previewState.sessions[surface.resourceId]?.tabId ?? null)
      : null;
  const overlay = previewTabId ? (previewState.desktopByTabId[previewTabId] ?? null) : null;
  const items: ContextMenuItem<SurfaceTabMenuId>[] = [];
  if (surface?.kind === "thread" || surface?.kind === "linked-thread") {
    items.push({ id: "open-in-main-view", label: m(msg("Open in main view")) });
  }
  if (surface && isPreviewFileSurface(surface)) {
    items.push({ id: "keep-open", label: m(msg("Keep open")), icon: "pin" });
  }
  if (surface?.kind === "file" && surface.attachment === undefined) {
    items.push({ id: "copy-path", label: m(msg("Copy path")), icon: "copy" });
  }
  if (surface?.kind === "preview") {
    items.push({
      id: "toggle-mute",
      ...tabMuteMenuItem({ overlay, canResolveRuntimeTabId: true }, m),
    });
  }
  const run = (action: Exclude<SurfaceTabMenuId, "open-in-main-view">) => {
    if (action === "keep-open" && surface && isPreviewFileSurface(surface)) {
      useRightPanelStore.getState().keepFile(threadRef, surface.relativePath);
    } else if (action === "copy-path" && surface?.kind === "file" && !surface.attachment) {
      copySurfaceFilePath(threadRef, surface.relativePath, m);
    } else if (action === "toggle-mute" && previewTabId && overlay) {
      void previewBridge
        ?.setAudioMuted(
          previewRuntimeTabId(threadRef, previewState.serverEpoch, previewTabId),
          !overlay.audioMuted,
        )
        .catch(() => undefined);
    }
  };
  return { surface, items, run };
}

function copySurfaceFilePath(threadRef: ScopedThreadRef, relativePath: string, m: M): void {
  const thread = readThreadShell(threadRef);
  const draft = useComposerDraftStore.getState().getDraftThreadByRef(threadRef);
  const projectId = thread?.projectId ?? draft?.projectId ?? null;
  const project =
    projectId === null ? null : readProject(scopeProjectRef(threadRef.environmentId, projectId));
  const cwd = thread?.worktreePath ?? draft?.worktreePath ?? project?.workspaceRoot ?? null;
  void writeTextToClipboard(
    formatFilePathForClipboard(cwd ? resolveWorkspaceFilePath(relativePath, cwd) : relativePath),
  ).catch(() => toastManager.add({ type: "error", title: m(msg("Failed to copy path")) }));
}

function PaneTabView(props: {
  readonly onOpenMenu: OpenTabMenu;
  readonly label: TabLabel;
  readonly tab: LayoutTab;
  readonly active: boolean;
  readonly paneFocused: boolean;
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
        <span aria-hidden className="h-4 w-0.5 shrink-0 rounded-full bg-primary" />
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
          "group/tab relative flex h-6 max-w-44 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-md pr-1 pl-2 text-xs select-none [-webkit-app-region:no-drag]",
          active
            ? props.paneFocused
              ? "bg-accent text-foreground"
              : "bg-accent/60 text-foreground"
            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
      >
        <span className="relative flex shrink-0 items-center">{label.icon}</span>
        <span className={cn("truncate", tab.preview && "pe-0.5 italic")}>{label.title}</span>
        <button
          type="button"
          tabIndex={-1}
          aria-label={gt`Close ${{ title: label.title }}`}
          className={cn(
            "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-muted",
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
    case "surface":
      return { title: gt`Panel`, icon: <SquareDashedIcon className="size-3 shrink-0" /> };
  }
}

function useSurfaceTabLabel(content: LayoutSurfaceContent): TabLabel {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const surface = useRightPanelStore(
    (state) =>
      state.byThreadKey[scopedThreadKey(content.threadRef)]?.surfaces.find(
        (entry) => entry.id === content.surfaceId,
      ) ?? null,
  );
  const preview = useThreadPreviewState(content.threadRef);
  if (content.surfaceId === THREAD_TERMINAL_SURFACE_ID) {
    return { title: gt`Terminal`, icon: <SquareTerminalIcon className="size-3 shrink-0" /> };
  }
  if (!surface) return { title: gt`Panel`, icon: <SquareDashedIcon className="size-3 shrink-0" /> };
  return {
    title: surfaceTitle(surface, preview.sessions, EMPTY_LABELS),
    icon: (
      <SurfaceIcon
        surface={surface}
        previewUrl={null}
        previewCapturedUrl={null}
        theme={resolvedTheme}
        environmentId={content.threadRef.environmentId}
        pullRequestStatusSeed={undefined}
      />
    ),
  };
}
