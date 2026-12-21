import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";

import type { RightPanelSurface } from "../rightPanelStore";
import { THREAD_TERMINAL_SURFACE_ID } from "./layoutModel";
import {
  publishChatSurfaceActions,
  useSurfaceSlotStore,
  type ChatSurfaceActions,
} from "./layoutRuntime";
import { useLayoutStore } from "./layoutStore";

/**
 * Renders the live chat's surfaces into the pane tabs that show them. Surfaces read the chat's
 * state (its project, scripts, composer), so they stay its children through portals.
 */
export function PaneSurfacePortals(props: {
  readonly threadRef: ScopedThreadRef;
  readonly surfaces: readonly RightPanelSurface[];
  readonly renderSurface: (surface: RightPanelSurface) => ReactNode;
  readonly renderTerminal: () => ReactNode;
  readonly actions: ChatSurfaceActions;
}) {
  const threadKey = scopedThreadKey(props.threadRef);
  const shown = useLayoutStore(
    useShallow((state) =>
      state.layout.columns
        .flatMap((column) => column.panes)
        .flatMap((pane) => {
          const tab = pane.tabs.find((entry) => entry.id === pane.activeTabId);
          return tab &&
            tab.content.kind === "surface" &&
            scopedThreadKey(tab.content.threadRef) === threadKey
            ? [`${tab.id}\n${tab.content.surfaceId}`]
            : [];
        }),
    ),
  );
  const slots = useSurfaceSlotStore((state) => state.byTabId);

  const { actions, threadRef } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes what this chat can open, for blank tabs of its thread
  useEffect(() => publishChatSurfaceActions(threadRef, actions), [threadRef, actions]);

  return shown.map((entry) => {
    const [tabId, surfaceId] = entry.split("\n") as [string, string];
    const slot = slots[tabId];
    if (!slot) return null;
    if (surfaceId === THREAD_TERMINAL_SURFACE_ID) {
      return createPortal(props.renderTerminal(), slot, tabId);
    }
    const surface = props.surfaces.find((candidate) => candidate.id === surfaceId);
    return surface ? createPortal(props.renderSurface(surface), slot, tabId) : null;
  });
}
