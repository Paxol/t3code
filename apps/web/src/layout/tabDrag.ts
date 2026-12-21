/** Native drag and drop for layout tabs: the dragged tab id travels in a private MIME type. */
import type { DragEvent } from "react";
import { create } from "zustand";

const TAB_MIME = "application/x-t3code-layout-tab";

export const useTabDragStore = create<{ draggingTabId: string | null }>(() => ({
  draggingTabId: null,
}));

export function beginTabDrag(event: DragEvent<HTMLElement>, tabId: string): void {
  event.dataTransfer.setData(TAB_MIME, tabId);
  event.dataTransfer.effectAllowed = "move";
  useTabDragStore.setState({ draggingTabId: tabId });
}

export function endTabDrag(): void {
  useTabDragStore.setState({ draggingTabId: null });
}

/** The dragged tab, or null when the drag carries something else (files, text). */
export function readDraggedTabId(event: DragEvent<HTMLElement>): string | null {
  if (!event.dataTransfer.types.includes(TAB_MIME)) return null;
  // Browsers hide drag data until drop; the store knows the tab meanwhile.
  return event.dataTransfer.getData(TAB_MIME) || useTabDragStore.getState().draggingTabId;
}

export function isTabDragActive(): boolean {
  return useTabDragStore.getState().draggingTabId !== null;
}
