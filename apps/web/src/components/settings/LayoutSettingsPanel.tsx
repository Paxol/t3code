import { msg, useGT, useMessages } from "gt-react";
import { Fragment } from "react";
import { CheckIcon } from "lucide-react";

import {
  DEFAULT_LAYOUT_SETTINGS,
  useLayoutStore,
  type LayoutSettings,
} from "../../layout/layoutStore";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Keys as Windows and Linux show them; macOS uses Cmd for Ctrl. Tab commands follow Keybindings. */
const LAYOUT_SHORTCUTS = [
  ["Ctrl+T", msg("New tab in the focused pane (rightPanel.new)")],
  ["Ctrl+W", msg("Close the focused tab (rightPanel.close)")],
  ["Ctrl+Shift+T", msg("Reopen the last closed tab (view.reopenClosed)")],
  ["Ctrl+\\", msg("New pane to the right")],
  ["Ctrl+Shift+\\", msg("Split the focused pane down")],
  ["Ctrl+PageDown / Ctrl+PageUp", msg("Next or previous tab in the pane")],
  ["Ctrl+Alt+→ / Ctrl+Alt+←", msg("Next or previous pane")],
  ["Ctrl+J", msg("Show or hide the thread's terminal tab")],
  ["Ctrl+Alt+B", msg("Show or hide the thread's side pane tabs")],
  ["Ctrl+N", msg("New thread in the focused tab")],
] as const;

type ChoiceKey = "defaultPanes" | "terminalPlacement" | "sidePanePlacement" | "newTabPosition";

/** Settings › Layout: pane defaults, kept on this device. */
export function LayoutSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const settings = useLayoutStore((state) => state.settings);
  const setSettings = useLayoutStore((state) => state.setSettings);

  const choice = <K extends ChoiceKey>(
    key: K,
    label: string,
    options: ReadonlyArray<{ value: LayoutSettings[K]; label: string }>,
  ) => (
    <Select
      value={settings[key]}
      onValueChange={(value) => {
        const option = options.find((entry) => entry.value === value);
        if (option) setSettings({ [key]: option.value } as Partial<LayoutSettings>);
      }}
    >
      <SelectTrigger size="sm" className="w-auto min-w-0 max-w-full" aria-label={label}>
        <SelectValue>{options.find((option) => option.value === settings[key])?.label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="flex items-center justify-between gap-4">
              {option.label}
              {settings[key] === option.value && <CheckIcon aria-hidden="true" />}
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
  const reset = (key: keyof LayoutSettings, label: string) =>
    settings[key] !== DEFAULT_LAYOUT_SETTINGS[key] ? (
      <SettingResetButton
        ariaLabel={label}
        onClick={() => setSettings({ [key]: DEFAULT_LAYOUT_SETTINGS[key] })}
      />
    ) : null;

  return (
    <SettingsPageContainer>
      <SettingsSection title={gt`Panes`}>
        <SettingsRow
          {...setting("layout-panes")}
          devicePreference
          description={gt`Show the chat, its terminal, diff, files, browser, pull requests and issues as tabs in panes. Off, the terminal is a drawer under the chat and the rest share the right panel. Saved on this device.`}
          resetAction={reset("enabled", gt`Reset tabbed panes to default`)}
          control={
            <Switch
              checked={settings.enabled}
              onCheckedChange={(checked) => setSettings({ enabled: Boolean(checked) })}
              aria-label={gt`Tabbed panes`}
            />
          }
        />
        <SettingsRow
          {...setting("layout-default-panes")}
          devicePreference
          description={gt`What a thread opens with when it fills an empty window.`}
          resetAction={reset("defaultPanes", gt`Reset default panes to default`)}
          control={choice("defaultPanes", gt`Default panes`, [
            { value: "chat", label: gt`Chat` },
            { value: "chat-terminal", label: gt`Chat and terminal` },
            { value: "chat-side", label: gt`Chat and side pane` },
          ])}
        />
        <SettingsRow
          {...setting("layout-terminal-placement")}
          devicePreference
          description={gt`Where the thread's terminal opens.`}
          resetAction={reset("terminalPlacement", gt`Reset terminal placement to default`)}
          control={choice("terminalPlacement", gt`Terminal opens`, [
            { value: "attached-below", label: gt`Below the chat` },
            { value: "new-tab", label: gt`As a tab beside the chat` },
            { value: "new-column", label: gt`In a new column` },
          ])}
        />
        <SettingsRow
          {...setting("layout-side-pane-placement")}
          devicePreference
          description={gt`Where diffs, files, the browser, pull requests and devices open.`}
          resetAction={reset("sidePanePlacement", gt`Reset side pane placement to default`)}
          control={choice("sidePanePlacement", gt`Side pane opens`, [
            { value: "beside-chat", label: gt`Beside the chat` },
            { value: "new-tab", label: gt`As tabs beside the chat` },
            { value: "new-column", label: gt`In the last column` },
          ])}
        />
        <SettingsRow
          {...setting("layout-new-tab-position")}
          devicePreference
          description={gt`Where a new tab (Ctrl+T) goes in its pane.`}
          resetAction={reset("newTabPosition", gt`Reset new tab position to default`)}
          control={choice("newTabPosition", gt`New tabs open`, [
            { value: "after-current", label: gt`After the current tab` },
            { value: "end", label: gt`At the end` },
          ])}
        />
        <SettingsRow
          {...setting("layout-reset")}
          devicePreference
          description={gt`Close every tab and pane on this device. Threads and their panels are kept.`}
          control={
            <Button size="sm" variant="outline" onClick={() => useLayoutStore.getState().reset()}>
              {gt`Reset`}
            </Button>
          }
        />
      </SettingsSection>
      <SettingsSection title={gt`Shortcuts`}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 px-4 py-3 text-sm">
          {LAYOUT_SHORTCUTS.map(([keys, label]) => (
            <Fragment key={keys}>
              <dt>
                <kbd className="text-xs text-muted-foreground">{keys}</kbd>
              </dt>
              <dd>{m(label)}</dd>
            </Fragment>
          ))}
        </dl>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
