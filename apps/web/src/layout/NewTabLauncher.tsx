import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleDotIcon, MessageSquarePlusIcon, SearchIcon } from "lucide-react";
import type { ReactNode } from "react";

import { openCommandPalette } from "../commandPaletteBus";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { replaceLayoutTabContent, type LayoutTab } from "./layoutModel";
import { navigateToContent } from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";

/** A blank tab. Picking a thread or page turns this tab into it. */
export function NewTabLauncher({ tab }: { tab: LayoutTab }) {
  const gt = useGT();
  const router = useRouter();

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
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-sm text-foreground hover:bg-accent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    >
      {props.icon}
      <span className="flex-1 truncate">{props.label}</span>
      {props.hint ? <kbd className="text-xs text-muted-foreground">{props.hint}</kbd> : null}
    </button>
  );
}
