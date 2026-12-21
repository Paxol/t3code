/**
 * The pane layout and its Settings › Layout defaults. Both are kept per device in local storage:
 * the 0.1.17 server neither validates nor round-trips layout settings, so nothing goes over the
 * wire.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../lib/storage";
import {
  closeLayoutTab,
  createLayoutState,
  decodePersistedLayoutState,
  type LayoutState,
} from "./layoutModel";

export type LayoutTerminalPlacement = "attached-below" | "new-tab" | "new-column";
export type LayoutSidePanePlacement = "beside-chat" | "new-tab" | "new-column";
export type LayoutNewTabPosition = "after-current" | "end";
export type LayoutDefaultPanes = "chat" | "chat-terminal" | "chat-side";

export interface LayoutSettings {
  /** Off restores the single chat with a terminal drawer and a right panel. */
  enabled: boolean;
  /** What a chat opens with when it fills an empty window. */
  defaultPanes: LayoutDefaultPanes;
  terminalPlacement: LayoutTerminalPlacement;
  sidePanePlacement: LayoutSidePanePlacement;
  newTabPosition: LayoutNewTabPosition;
}

export const DEFAULT_LAYOUT_SETTINGS: LayoutSettings = {
  enabled: true,
  defaultPanes: "chat",
  terminalPlacement: "attached-below",
  sidePanePlacement: "beside-chat",
  newTabPosition: "after-current",
};

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}

function decodeLayoutSettings(value: unknown): LayoutSettings {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const d = DEFAULT_LAYOUT_SETTINGS;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : d.enabled,
    defaultPanes: oneOf(
      record.defaultPanes,
      ["chat", "chat-terminal", "chat-side"],
      d.defaultPanes,
    ),
    terminalPlacement: oneOf(
      record.terminalPlacement,
      ["attached-below", "new-tab", "new-column"],
      d.terminalPlacement,
    ),
    sidePanePlacement: oneOf(
      record.sidePanePlacement,
      ["beside-chat", "new-tab", "new-column"],
      d.sidePanePlacement,
    ),
    newTabPosition: oneOf(record.newTabPosition, ["after-current", "end"], d.newTabPosition),
  };
}

interface LayoutStoreState {
  layout: LayoutState;
  settings: LayoutSettings;
  update: (change: (layout: LayoutState) => LayoutState) => void;
  closeTab: (tabId: string) => void;
  setSettings: (patch: Partial<LayoutSettings>) => void;
  reset: () => void;
}

const LAYOUT_STORAGE_KEY = "t3code:layout:v1";

export const useLayoutStore = create<LayoutStoreState>()(
  persist(
    (set) => ({
      layout: createLayoutState(),
      settings: DEFAULT_LAYOUT_SETTINGS,
      update: (change) =>
        set((state) => {
          const layout = change(state.layout);
          return layout === state.layout ? state : { layout };
        }),
      closeTab: (tabId) => set((state) => ({ layout: closeLayoutTab(state.layout, tabId) })),
      setSettings: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),
      reset: () => set({ layout: createLayoutState() }),
    }),
    {
      name: LAYOUT_STORAGE_KEY,
      // 2: tabs carry `preview`.
      version: 2,
      migrate: (persisted, version) =>
        version < 2 && persisted && typeof persisted === "object"
          ? { ...persisted, previewActiveChats: true }
          : persisted,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
      partialize: (state) => ({ layout: state.layout, settings: state.settings }),
      merge: (persisted, current) => {
        const record =
          persisted && typeof persisted === "object" ? (persisted as Record<string, unknown>) : {};
        return {
          ...current,
          layout: decodePersistedLayoutState(record.layout, {
            previewActiveChats: record.previewActiveChats === true,
          }),
          settings: decodeLayoutSettings(record.settings),
        };
      },
    },
  ),
);
