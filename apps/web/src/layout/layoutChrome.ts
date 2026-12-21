import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";

/**
 * A strip in the window's top row doubles as its title bar: it drags the window, clears the
 * sidebar controls at the left edge and the native window controls at the right.
 */
export function workspaceTitlebarClassNames(position: {
  readonly first: boolean;
  readonly last: boolean;
}): string {
  return cn(
    "h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)]",
    isElectron && "drag-region",
    position.first && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
    position.last && "wco:pr-(--workspace-native-controls-inset)",
  );
}
