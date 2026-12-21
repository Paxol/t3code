import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  CircleDotIcon,
  FileDiffIcon,
  FilesIcon,
  Globe2Icon,
  LinkIcon,
  MessageSquarePlusIcon,
  SearchIcon,
  SmartphoneIcon,
  SquareTerminalIcon,
  TerminalIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { openCommandPalette } from "../commandPaletteBus";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { replaceLayoutTabContent, type LayoutTab } from "./layoutModel";
import {
  claimNextSurfaceFor,
  navigateToContent,
  resolveTargetThreadRef,
  useChatSurfaceActionsStore,
  useLiveRouteStore,
} from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";

/**
 * A blank tab. Picking a thread or page turns this tab into it; picking a surface of the
 * thread it came from opens that surface here.
 */
export function NewTabLauncher({ tab }: { tab: LayoutTab }) {
  const gt = useGT();
  const router = useRouter();
  const content = tab.content.kind === "launcher" ? tab.content : null;
  const contextRef = content?.context ? resolveTargetThreadRef(content.context) : null;
  const contextKey = contextRef ? scopedThreadKey(contextRef) : null;
  const liveThreadKey = useLiveRouteStore((state) => state.liveThreadKey);
  const actions = useChatSurfaceActionsStore((state) =>
    contextKey !== null && contextKey === liveThreadKey ? state.byThreadKey[contextKey] : undefined,
  );

  const focusThisTab = () =>
    useLayoutStore.getState().update((layout) => {
      const pane = layout.columns
        .flatMap((column) => column.panes)
        .find((entry) => entry.tabs.some((candidate) => candidate.id === tab.id));
      return pane ? { ...layout, focusedPaneId: pane.id } : layout;
    });
  const openPage = (kind: "pull-requests" | "issues") => {
    useLayoutStore.getState().update((layout) => replaceLayoutTabContent(layout, tab.id, { kind }));
    navigateToContent(router, { kind });
  };
  const openSurface = (action: (() => void) | undefined) => {
    if (!action || !contextRef) return;
    claimNextSurfaceFor(tab.id, contextRef);
    action();
  };

  return (
    <div className="scrollbar-gutter-both flex flex-1 flex-col items-center overflow-y-auto p-6">
      <div className="mt-[10vh] flex w-full max-w-md flex-col gap-6">
        <LauncherSection title={gt`Open`}>
          <LauncherItem
            icon={<MessageSquarePlusIcon />}
            label={gt`New thread`}
            hint="Ctrl+N"
            onClick={() => {
              focusThisTab();
              openCommandPalette({ open: "new-thread-in" });
            }}
          />
          <LauncherItem
            icon={<SearchIcon />}
            label={gt`Find a thread`}
            hint="Ctrl+K"
            onClick={() => {
              focusThisTab();
              openCommandPalette();
            }}
          />
          <LauncherItem
            icon={<PullRequestGlyph.pullRequest />}
            label={gt`Pull requests`}
            onClick={() => openPage("pull-requests")}
          />
          <LauncherItem
            icon={<CircleDotIcon />}
            label={gt`Issues`}
            onClick={() => openPage("issues")}
          />
        </LauncherSection>
        {contextRef ? (
          <LauncherSection title={gt`For this thread`}>
            {actions ? (
              <>
                <LauncherItem
                  icon={<SquareTerminalIcon />}
                  label={gt`Terminal`}
                  hint="Ctrl+J"
                  onClick={() => {
                    claimNextSurfaceFor(tab.id, contextRef);
                    useTerminalUiStateStore.getState().setTerminalOpen(contextRef, true);
                  }}
                />
                <LauncherItem
                  icon={<FileDiffIcon />}
                  label={gt`Diff`}
                  disabled={!actions.addDiff}
                  onClick={() => openSurface(actions.addDiff)}
                />
                <LauncherItem
                  icon={<FilesIcon />}
                  label={gt`Files`}
                  disabled={!actions.addFiles}
                  onClick={() => openSurface(actions.addFiles)}
                />
                <LauncherItem
                  icon={<Globe2Icon />}
                  label={gt`Browser`}
                  disabled={!actions.addBrowser}
                  onClick={() => openSurface(actions.addBrowser)}
                />
                <LauncherItem
                  icon={<TerminalIcon />}
                  label={gt`Another terminal`}
                  disabled={!actions.addTerminal}
                  onClick={() => openSurface(actions.addTerminal)}
                />
                <LauncherItem
                  icon={<LinkIcon />}
                  label={gt`Linked items`}
                  disabled={!actions.addPullRequests}
                  onClick={() => openSurface(actions.addPullRequests)}
                />
                <LauncherItem
                  icon={<SmartphoneIcon />}
                  label={gt`Device`}
                  disabled={!actions.addDevice}
                  onClick={() => openSurface(actions.addDevice)}
                />
              </>
            ) : (
              <p className="px-2 text-xs text-muted-foreground">
                <T>Show the thread to open its terminal, diff, files or browser here.</T>
              </p>
            )}
          </LauncherSection>
        ) : null}
      </div>
    </div>
  );
}

function LauncherSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function LauncherItem(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-sm text-foreground hover:bg-accent disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    >
      {props.icon}
      <span className="flex-1 truncate">{props.label}</span>
      {props.hint ? <kbd className="text-xs text-muted-foreground">{props.hint}</kbd> : null}
    </button>
  );
}
