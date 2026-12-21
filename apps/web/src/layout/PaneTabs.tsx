import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  CircleDotIcon,
  MessageSquareIcon,
  PlusIcon,
  SquareDashedIcon,
  SquareTerminalIcon,
  XIcon,
} from "lucide-react";
import { useState, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";

import { SurfaceIcon, surfaceTitle } from "../components/RightPanelTabs";
import { useComposerDraftStore } from "../composerDraftStore";
import { useTheme } from "../hooks/useTheme";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { cn } from "../lib/utils";
import { useThreadPreviewState } from "../previewStateStore";
import { useRightPanelStore } from "../rightPanelStore";
import { useQuietThreadShell } from "../state/entities";
import { workspaceTitlebarClassNames } from "./layoutChrome";
import {
  moveLayoutTab,
  THREAD_TERMINAL_SURFACE_ID,
  type LayoutPane,
  type LayoutSurfaceContent,
  type LayoutTab,
} from "./layoutModel";
import {
  activateTabFromUser,
  closeTabFromUser,
  keepTabFromUser,
  openNewTab,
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
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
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

function PaneTab(props: PaneTabProps) {
  return props.tab.content.kind === "surface" ? (
    <SurfacePaneTab {...props} content={props.tab.content} />
  ) : (
    <BasicPaneTab {...props} />
  );
}

function BasicPaneTab(props: PaneTabProps) {
  return <PaneTabView {...props} label={useTabLabel(props.tab)} />;
}

function SurfacePaneTab(props: PaneTabProps & { readonly content: LayoutSurfaceContent }) {
  return <PaneTabView {...props} label={useSurfaceTabLabel(props.content)} />;
}

function PaneTabView(props: {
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
  return (
    <>
      {props.dropBefore ? (
        <span aria-hidden className="h-4 w-0.5 shrink-0 rounded-full bg-primary" />
      ) : null}
      <div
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
