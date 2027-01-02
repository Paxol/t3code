import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import {
  filterVisibleThreadListThreads,
  isSentToAttention,
} from "@t3tools/client-runtime/state/thread-list";
import {
  effectiveSnoozed,
  isThreadWokeUnseen,
  threadWokeAt,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import {
  BellIcon,
  CheckIcon,
  DownloadIcon,
  LayersIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { type ChangeEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, isMacPlatform } from "~/lib/utils";
import { PROJECT_ICON_COLORS, projectIconColorClassName } from "~/projectIconColors";
import {
  activeProfileProjectKeys,
  ATTENTION_VIEW_ID,
  resolveProfilesImport,
  serializeProfilesExport,
  type SidebarProfile,
  useSidebarProfilesStore,
} from "~/sidebarProfilesStore";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { ProjectFavicon } from "../ProjectFavicon";
import { resolveThreadStatusPill } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { useComboboxFilter } from "../ui/combobox";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Menu, MenuItem, MenuPopup } from "../ui/menu";
import { Popover, PopoverPopup } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const profileInitialSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function profileInitial(name: string) {
  const first = profileInitialSegmenter.segment(name.trim()).containing(0);
  return first ? first.segment.toLocaleUpperCase() : "?";
}

// Horizontal travel that switches profile, and vertical travel that marks the gesture as a scroll.
const SWIPE_SWITCH_DISTANCE = 60;
const SWIPE_SCROLL_LOCK_DISTANCE = 30;
// A gap this long between wheel events ends the gesture, momentum included.
const SWIPE_IDLE_MS = 180;
const HUD_VISIBLE_MS = 550;
const HUD_FADE_MS = 200;

// Stack motion: the list follows the fingers a little, then the next profile's list slides in
// from the other side, growing as if dealt from a stack. Transforms only, no React renders.
const DRAG_MAX_OFFSET = 18;
const DRAG_MIN_SCALE = 0.985;
const DEAL_OFFSET = 28;
const DEAL_SCALE = 0.96;
const DEAL_MS = 260;
const SETTLE_MS = 160;
const STACK_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sidebarListOf(root: HTMLElement | null) {
  return (
    root
      ?.closest('[data-slot="sidebar"]')
      ?.querySelector<HTMLElement>('[data-sidebar="content"]') ?? null
  );
}

/** Moves the list with the swipe: `progress` runs from -1 to 1 toward a switch. */
function dragList(list: HTMLElement, progress: number) {
  const clamped = Math.max(-1, Math.min(1, progress));
  const scale = 1 - (1 - DRAG_MIN_SCALE) * Math.abs(clamped);
  list.style.transform = `translateX(${-clamped * DRAG_MAX_OFFSET}px) scale(${scale})`;
  list.style.opacity = String(1 - 0.2 * Math.abs(clamped));
}

/** Returns a dragged list to rest when the swipe falls short. */
function settleList(list: HTMLElement) {
  if (!list.style.transform) return;
  const from = { transform: list.style.transform, opacity: list.style.opacity };
  list.style.transform = "";
  list.style.opacity = "";
  list.animate([from, { transform: "none", opacity: 1 }], {
    duration: SETTLE_MS,
    easing: STACK_EASING,
  });
}

/** Slides the new profile's list in from the side the swipe came from. */
function dealList(list: HTMLElement, direction: 1 | -1) {
  list.style.transform = "";
  list.style.opacity = "";
  if (prefersReducedMotion()) return;
  list.animate(
    [
      {
        transform: `translateX(${direction * DEAL_OFFSET}px) scale(${DEAL_SCALE})`,
        opacity: 0.35,
      },
      { transform: "none", opacity: 1 },
    ],
    { duration: DEAL_MS, easing: STACK_EASING },
  );
}

export interface ProfileBadge {
  readonly dotClass: string;
  readonly pulse: boolean;
  readonly attention: number;
  readonly failed: number;
  readonly done: number;
  readonly working: number;
}

type BadgeKind = "attention" | "failed" | "done" | "working";
const BADGE_KIND_BY_LABEL = new Map<string, BadgeKind>([
  [msg("Pending Approval"), "attention"],
  [msg("Awaiting Input"), "attention"],
  [msg("Needs you"), "attention"],
  [msg("Guest Request"), "attention"],
  [msg("Failed"), "failed"],
  [msg("Plan Ready"), "done"],
  [msg("Completed"), "done"],
  [msg("Working"), "working"],
]);
const BADGE_RANK: Record<BadgeKind, number> = { attention: 4, failed: 3, done: 2, working: 1 };

const SENT_TO_ATTENTION_DOT = { dotClass: "bg-amber-500 dark:bg-amber-300/90", pulse: false };
const WOKE_DOT = { dotClass: "bg-info", pulse: false };

function resolveThreadBadge(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | null | undefined,
  now: string,
) {
  const pill = resolveThreadStatusPill({ thread: { ...thread, lastVisitedAt } });
  const kind = pill ? BADGE_KIND_BY_LABEL.get(pill.label) : undefined;
  if ((kind === undefined || kind === "working") && isSentToAttention(thread)) {
    return { pill: SENT_TO_ATTENTION_DOT, kind: "attention" as const };
  }
  // Like the row, which shows Woke only while the thread has no more urgent status.
  const woke =
    pill === null &&
    isThreadWokeUnseen({
      wokeAt: threadWokeAt(thread, { now }),
      settled: thread.settledOverride === "settled",
      lastVisitedAt,
      latestRunCompletedAt: null,
    });
  if (woke) return { pill: WOKE_DOT, kind: "attention" as const };
  return pill && kind ? { pill, kind } : null;
}

/**
 * The threads waiting on the user in any project: a request, a failure, a finished run or a snooze
 * wake they have not opened, or one they sent here themselves. Settled and snoozed threads are
 * already dealt with.
 */
export function resolveAttentionThreads(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly lastVisitedAt: (thread: EnvironmentThreadShell) => string | null | undefined;
  readonly now: string;
}): readonly EnvironmentThreadShell[] {
  const { now } = input;
  return filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  }).filter((thread) => {
    if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) return false;
    const badge = resolveThreadBadge(thread, input.lastVisitedAt(thread), now);
    return badge !== null && badge.kind !== "working";
  });
}

/**
 * Rolls the thread rows' status up per profile, keyed by profile id (null for All projects).
 * The badge takes the most urgent status: needs you, then failed, then done, then working.
 */
export function resolveProfileBadges(input: {
  readonly profiles: readonly SidebarProfile[];
  readonly projectGroups: readonly SidebarProjectSnapshot[];
  readonly threads: readonly EnvironmentThreadShell[];
  readonly isListed: (thread: EnvironmentThreadShell) => boolean;
  readonly lastVisitedAt: (thread: EnvironmentThreadShell) => string | null | undefined;
  readonly now: string;
}): ReadonlyMap<string | null, ProfileBadge> {
  const groupKeyByProject = new Map<string, string>();
  for (const group of input.projectGroups) {
    for (const ref of group.memberProjectRefs) {
      groupKeyByProject.set(`${ref.environmentId}:${ref.projectId}`, group.projectKey);
    }
  }
  const tallies = new Map<
    string | null,
    { best: BadgeKind | null; dotClass: string; pulse: boolean } & Record<BadgeKind, number>
  >();
  const add = (key: string | null, kind: BadgeKind, pill: { dotClass: string; pulse: boolean }) => {
    const tally = tallies.get(key) ?? {
      best: null,
      dotClass: "",
      pulse: false,
      attention: 0,
      failed: 0,
      done: 0,
      working: 0,
    };
    tally[kind] += 1;
    if (tally.best === null || BADGE_RANK[kind] > BADGE_RANK[tally.best]) {
      tally.best = kind;
      tally.dotClass = pill.dotClass;
      tally.pulse = pill.pulse;
    }
    tallies.set(key, tally);
  };
  const { now } = input;
  for (const thread of input.threads) {
    if (thread.archivedAt !== null || !input.isListed(thread)) continue;
    if (effectiveSnoozed(thread, { now })) continue;
    const badge = resolveThreadBadge(thread, input.lastVisitedAt(thread), now);
    if (badge === null) continue;
    const { kind, pill } = badge;
    add(null, kind, pill);
    const groupKey = groupKeyByProject.get(`${thread.environmentId}:${thread.projectId}`);
    if (groupKey === undefined) continue;
    for (const profile of input.profiles) {
      if (profile.projectKeys.includes(groupKey)) add(profile.id, kind, pill);
    }
  }
  return new Map([...tallies].map(([key, { best: _best, ...badge }]) => [key, badge] as const));
}

function downloadProfilesFile(contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "t3code-profiles.json";
  anchor.click();
  // Delay revocation so browsers can open the download stream.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** What the bar can switch to: a profile, the attention list, or null for "All projects". */
type SidebarView = SidebarProfile | typeof ATTENTION_VIEW_ID | null;

function sidebarViewId(view: SidebarView): string | null {
  return view === null || view === ATTENTION_VIEW_ID ? view : view.id;
}

type ProfileHud = {
  readonly key: number;
  readonly name: string;
  readonly view: SidebarView;
  readonly rect: { left: number; top: number; width: number; height: number };
  readonly leaving: boolean;
};

export interface SidebarProfileBarProps {
  readonly scopeGroups: readonly SidebarProjectSnapshot[];
  readonly badges: ReadonlyMap<string | null, ProfileBadge>;
  readonly attentionBadge: ProfileBadge | undefined;
  readonly projectFilterKeys: readonly string[];
  /** A filter chosen under one profile does not carry over to the next. */
  readonly onClearProjectFilter: () => void;
  readonly onActiveProfileEdited: () => void;
}

/**
 * Browser-style profile switcher pinned to the bottom of the sidebar. Each profile remembers a
 * set of projects; switching limits the sidebar to them. Double-click or right-click a profile
 * to edit it. "Needs attention" lists the threads waiting on the user across every project.
 */
export function SidebarProfileBar({
  scopeGroups,
  badges,
  attentionBadge,
  projectFilterKeys,
  onClearProjectFilter,
  onActiveProfileEdited,
}: SidebarProfileBarProps) {
  const gt = useGT();
  const profiles = useSidebarProfilesStore((store) => store.profiles);
  const activeProfileId = useSidebarProfilesStore((store) => store.activeProfileId);
  const setActiveProfileId = useSidebarProfilesStore((store) => store.setActiveProfileId);
  const createProfile = useSidebarProfilesStore((store) => store.createProfile);
  const [editing, setEditing] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const editingProfile = editing ? profiles.find((profile) => profile.id === editing.id) : null;
  const rootRef = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<ProfileHud | null>(null);

  const showHud = (view: SidebarView) => {
    const sidebar = rootRef.current?.closest('[data-slot="sidebar"]');
    if (!sidebar) return;
    const { left, top, width, height } = sidebar.getBoundingClientRect();
    setHud((current) => ({
      key: (current?.key ?? 0) + 1,
      name:
        view === null
          ? gt`All projects`
          : view === ATTENTION_VIEW_ID
            ? gt`Needs attention`
            : view.name,
      view,
      rect: { left, top, width, height },
      leaving: false,
    }));
  };

  const views: readonly SidebarView[] = [null, ATTENTION_VIEW_ID, ...profiles];
  const viewIndex = (id: string | null) => views.findIndex((view) => sidebarViewId(view) === id);

  // Clicks deal from the side of the chip picked; swipes pass the swipe's direction.
  const switchTo = (view: SidebarView, direction?: 1 | -1) => {
    const id = sidebarViewId(view);
    // Without a profile the sidebar can still be filtered; "All projects" then clears the filter.
    if (id === activeProfileId && (id !== null || projectFilterKeys.length === 0)) return;
    onClearProjectFilter();
    setActiveProfileId(id);
    showHud(view);
    const list = sidebarListOf(rootRef.current);
    if (list) {
      dealList(list, direction ?? (viewIndex(id) > viewIndex(activeProfileId) ? 1 : -1));
    }
  };

  // The wheel listener lives for the sidebar's lifetime; it steps with the latest profiles.
  const step = useStableCallback((direction: 1 | -1) => {
    // Wraps around: past the last profile comes "All projects", and before it the last profile.
    const next = views[(viewIndex(activeProfileId) + direction + views.length) % views.length];
    if (next !== undefined) switchTo(next, direction);
  });

  // Two-finger horizontal swipes over the sidebar cycle through profiles, one per gesture.
  // History swipe navigation skips the sidebar while this bar is mounted.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to trackpad wheel events on the sidebar element
  useEffect(() => {
    if (!isMacPlatform(navigator.platform)) return;
    const sidebar = rootRef.current?.closest<HTMLElement>('[data-slot="sidebar"]');
    if (!sidebar) return;
    let sumX = 0;
    let sumY = 0;
    let done = false;
    let idleTimer: number | undefined;
    const animate = !prefersReducedMotion();
    const reset = () => {
      const list = sidebarListOf(sidebar);
      if (list && !done) settleList(list);
      sumX = 0;
      sumY = 0;
      done = false;
    };
    // A new swipe can start while the last one's momentum is still streaming wheel events, so
    // the idle gap alone would swallow it. The desktop app reports when fingers touch down.
    const unsubscribeScrollBegin = window.desktopBridge?.onTrackpadScrollBegin(() => {
      window.clearTimeout(idleTimer);
      reset();
    });
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return;
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(reset, SWIPE_IDLE_MS);
      if (done) return;
      sumX += event.deltaX;
      sumY += event.deltaY;
      if (Math.abs(sumX) < 2 * Math.abs(sumY)) {
        if (Math.abs(sumY) >= SWIPE_SCROLL_LOCK_DISTANCE) {
          const list = sidebarListOf(sidebar);
          if (list) settleList(list);
          done = true;
        }
        return;
      }
      if (animate && Math.abs(sumX) < SWIPE_SWITCH_DISTANCE) {
        const list = sidebarListOf(sidebar);
        if (list) dragList(list, sumX / SWIPE_SWITCH_DISTANCE);
      }
      if (Math.abs(sumX) >= SWIPE_SWITCH_DISTANCE) {
        done = true;
        // Fingers moving left scroll right: go to the next profile, like turning a page.
        step(sumX > 0 ? 1 : -1);
      }
    };
    sidebar.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.clearTimeout(idleTimer);
      unsubscribeScrollBegin?.();
      sidebar.removeEventListener("wheel", onWheel);
    };
  }, [step]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- times the profile name overlay's fade and removal
  useEffect(() => {
    if (hud === null) return;
    const timer = window.setTimeout(
      () =>
        hud.leaving
          ? setHud((current) => (current?.key === hud.key ? null : current))
          : setHud((current) =>
              current?.key === hud.key ? { ...current, leaving: true } : current,
            ),
      hud.leaving ? HUD_FADE_MS : HUD_VISIBLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [hud]);

  const openEditor = (id: string, anchor: HTMLElement) => setEditing({ id, anchor });

  const importProfiles = useSidebarProfilesStore((store) => store.importProfiles);
  const [transferAnchor, setTransferAnchor] = useState<HTMLElement | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const activeProjectKeys = () => activeProfileProjectKeys(useSidebarProfilesStore.getState());
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    // The same file can be picked again.
    event.currentTarget.value = "";
    if (!file) return;
    const text = await settlePromise(() => file.text());
    const resolved =
      text._tag === "Failure"
        ? null
        : resolveProfilesImport(text.value, new Set(scopeGroups.map((group) => group.projectKey)));
    if (resolved === null || resolved.profiles.length === 0) {
      toastManager.add({
        type: "error",
        title: gt`Could not import profiles`,
        description: gt`No profiles were found in that file.`,
      });
      return;
    }
    const keysBefore = activeProjectKeys();
    importProfiles(resolved.profiles);
    // An import can replace the active profile's projects.
    if (activeProjectKeys() !== keysBefore) onActiveProfileEdited();
    const count = resolved.profiles.length;
    const title = gt`${plural(
      { count },
      { one: part`Imported ${{ count }} profile`, other: part`Imported ${{ count }} profiles` },
    )}`;
    toastManager.add(
      resolved.missing.length === 0
        ? { type: "success", title }
        : {
            type: "warning",
            title,
            description: gt`These projects are not available here and were left out: ${{ projects: resolved.missing.join(", ") }}`,
          },
    );
  };

  return (
    <div
      ref={rootRef}
      data-sidebar-profile-bar
      // Lines up with the sidebar rows and footer, which pad by the same inset.
      style={{ paddingInline: "var(--sidebar-content-inset)" }}
      className="flex shrink-0 items-center gap-1 overflow-x-auto pt-1.5 pb-0.5 [scrollbar-width:none]"
    >
      <ProfileChip
        label={gt`All projects`}
        active={activeProfileId === null}
        badge={activeProfileId === null ? undefined : badges.get(null)}
        className="text-muted-foreground"
        onClick={() => switchTo(null)}
        onMenu={setTransferAnchor}
      >
        <LayersIcon className="size-3.5" />
      </ProfileChip>
      <ProfileChip
        label={
          <span className="flex flex-col gap-0.5">
            <span>{gt`Needs attention`}</span>
            <BadgeSummary badge={attentionBadge} />
          </span>
        }
        ariaLabel={gt`Needs attention`}
        active={activeProfileId === ATTENTION_VIEW_ID}
        badge={activeProfileId === ATTENTION_VIEW_ID ? undefined : attentionBadge}
        className="text-muted-foreground"
        onClick={() => switchTo(ATTENTION_VIEW_ID)}
        onMenu={setTransferAnchor}
      >
        <BellIcon className="size-3.5" />
      </ProfileChip>
      {profiles.map((profile) => (
        <ProfileChip
          key={profile.id}
          label={
            <span className="flex flex-col gap-0.5">
              <span>{profile.name}</span>
              <BadgeSummary badge={badges.get(profile.id)} />
              <span className="text-muted-foreground">
                {gt`Double-click or right-click to edit`}
              </span>
            </span>
          }
          ariaLabel={profile.name}
          active={profile.id === activeProfileId}
          badge={profile.id === activeProfileId ? undefined : badges.get(profile.id)}
          className={projectIconColorClassName(profile.color)}
          tinted
          onClick={() => switchTo(profile)}
          onEdit={(anchor) => openEditor(profile.id, anchor)}
        >
          <span className="text-2xs leading-none font-semibold">
            {profileInitial(profile.name)}
          </span>
        </ProfileChip>
      ))}
      <ProfileChip
        label={
          <span className="flex flex-col gap-0.5">
            <span>{gt`New profile`}</span>
            <span className="text-muted-foreground">{gt`Right-click to import or export`}</span>
          </span>
        }
        ariaLabel={gt`New profile`}
        active={false}
        className="text-muted-foreground"
        onMenu={setTransferAnchor}
        onClick={(anchor) => {
          // Starting from "All projects" with a filter applied turns that filter into the profile.
          const profile = createProfile(activeProfileId === null ? projectFilterKeys : []);
          onClearProjectFilter();
          showHud(profile);
          openEditor(profile.id, anchor);
        }}
      >
        <PlusIcon className="size-3.5" />
      </ProfileChip>
      <Popover
        open={editingProfile != null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        {editingProfile && editing ? (
          <PopoverPopup side="top" align="start" anchor={editing.anchor} className="w-64">
            <ProfileEditor
              key={editingProfile.id}
              profile={editingProfile}
              isActive={editingProfile.id === activeProfileId}
              scopeGroups={scopeGroups}
              onClearProjectFilter={onClearProjectFilter}
              onActiveProfileEdited={onActiveProfileEdited}
              onDone={() => setEditing(null)}
            />
          </PopoverPopup>
        ) : null}
      </Popover>
      <Menu
        open={transferAnchor !== null}
        onOpenChange={(open) => {
          if (!open) setTransferAnchor(null);
        }}
      >
        <MenuPopup side="top" align="start" anchor={transferAnchor}>
          <MenuItem onClick={() => importInputRef.current?.click()}>
            <DownloadIcon />
            {gt`Import profiles…`}
          </MenuItem>
          <MenuItem
            disabled={profiles.length === 0}
            onClick={() =>
              downloadProfilesFile(
                serializeProfilesExport(
                  profiles,
                  new Map(scopeGroups.map((group) => [group.projectKey, group.displayName])),
                ),
              )
            }
          >
            <UploadIcon />
            {gt`Export profiles`}
          </MenuItem>
        </MenuPopup>
      </Menu>
      <input
        ref={importInputRef}
        accept=".json,application/json"
        hidden
        onChange={importFile}
        type="file"
      />
      {hud ? createPortal(<ProfileSwitchHud hud={hud} />, document.body) : null}
    </div>
  );
}

/** A brief, see-through name card centered on the sidebar after a switch. Never takes input. */
function ProfileSwitchHud({ hud }: { readonly hud: ProfileHud }) {
  const profile = hud.view === null || hud.view === ATTENTION_VIEW_ID ? null : hud.view;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed z-100 grid place-items-center"
      style={hud.rect}
    >
      <div
        key={hud.key}
        className={cn(
          "flex items-center gap-2 rounded-full border border-foreground/10 bg-popover/60 py-1.5 ps-1.5 pe-3.5 text-sm font-medium text-foreground shadow-lg backdrop-blur-md transition-[opacity,scale] duration-200 ease-out starting:scale-95 starting:opacity-0",
          hud.leaving && "scale-95 opacity-0",
        )}
      >
        <span
          className={cn(
            "grid size-6 place-items-center rounded-full",
            profile ? projectIconColorClassName(profile.color) : "text-muted-foreground",
          )}
          style={{ backgroundColor: "color-mix(in srgb, currentColor 18%, transparent)" }}
        >
          {profile ? (
            <span className="text-2xs leading-none font-semibold">
              {profileInitial(profile.name)}
            </span>
          ) : hud.view === ATTENTION_VIEW_ID ? (
            <BellIcon className="size-3.5" />
          ) : (
            <LayersIcon className="size-3.5" />
          )}
        </span>
        {hud.name}
      </div>
    </div>
  );
}

function BadgeSummary({ badge }: { readonly badge: ProfileBadge | undefined }) {
  const gt = useGT();
  if (!badge) return null;
  const parts = [
    badge.attention > 0 ? gt`${{ count: badge.attention }} need you` : null,
    badge.failed > 0 ? gt`${{ count: badge.failed }} failed` : null,
    badge.done > 0 ? gt`${{ count: badge.done }} done` : null,
    badge.working > 0 ? gt`${{ count: badge.working }} working` : null,
  ].filter((part) => part !== null);
  return <span className="text-muted-foreground">{parts.join(" · ")}</span>;
}

function ProfileChip(props: {
  readonly label: ReactNode;
  readonly badge?: ProfileBadge | undefined;
  readonly ariaLabel?: string;
  readonly active: boolean;
  readonly tinted?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
  readonly onClick: (anchor: HTMLElement) => void;
  readonly onEdit?: (anchor: HTMLElement) => void;
  /** Right-click, for the chips that have no editor. */
  readonly onMenu?: (anchor: HTMLElement) => void;
}) {
  const ariaLabel = props.ariaLabel ?? (typeof props.label === "string" ? props.label : undefined);
  return (
    <SharedTooltipTrigger
      label={props.label}
      side="top"
      render={
        <button
          type="button"
          aria-label={ariaLabel}
          aria-pressed={props.active}
          onClick={(event) => props.onClick(event.currentTarget)}
          onDoubleClick={props.onEdit ? (event) => props.onEdit?.(event.currentTarget) : undefined}
          onContextMenu={(event) => {
            const open = props.onEdit ?? props.onMenu;
            if (!open) return;
            event.preventDefault();
            open(event.currentTarget);
          }}
          className={cn(
            "relative grid size-6 shrink-0 place-items-center rounded-full outline-none transition-[box-shadow,background-color] duration-100",
            "hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            props.active && "ring-2 ring-inset ring-current",
            props.className,
          )}
          style={
            props.tinted
              ? { backgroundColor: "color-mix(in srgb, currentColor 16%, transparent)" }
              : undefined
          }
        />
      }
    >
      {props.children}
      {props.badge ? (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-sidebar",
            props.badge.dotClass,
            props.badge.pulse && "animate-pulse",
          )}
        />
      ) : null}
    </SharedTooltipTrigger>
  );
}

const PROJECT_LIST_VISIBLE_ROWS = 8;

function ProfileEditor(props: {
  readonly profile: SidebarProfile;
  readonly isActive: boolean;
  readonly scopeGroups: readonly SidebarProjectSnapshot[];
  readonly onClearProjectFilter: () => void;
  readonly onActiveProfileEdited: () => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const updateProfile = useSidebarProfilesStore((store) => store.updateProfile);
  const deleteProfile = useSidebarProfilesStore((store) => store.deleteProfile);
  const { profile } = props;
  const [name, setName] = useState(profile.name);
  const [projectQuery, setProjectQuery] = useState("");
  const projectFilter = useComboboxFilter();
  const projectNeedle = projectQuery.trim().normalize("NFC");
  const visibleProjects = props.scopeGroups.filter((project) =>
    projectFilter.contains(project.displayName.normalize("NFC"), projectNeedle),
  );

  const commitName = () => {
    const trimmed = name.trim();
    if (trimmed.length > 0) updateProfile(profile.id, { name: trimmed });
    else setName(profile.name);
  };

  const toggleProject = (key: string) => {
    const projectKeys = profile.projectKeys.includes(key)
      ? profile.projectKeys.filter((candidate) => candidate !== key)
      : [...profile.projectKeys, key];
    updateProfile(profile.id, { projectKeys });
    if (props.isActive) props.onActiveProfileEdited();
  };

  return (
    <div className="flex flex-col gap-3">
      <Input
        size="compact"
        aria-label={gt`Profile name`}
        value={name}
        autoFocus
        onChange={(event) => setName(event.currentTarget.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commitName();
            props.onDone();
          }
        }}
      />
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={gt`Profile color`}>
        {PROJECT_ICON_COLORS.map((entry) => (
          <button
            key={entry.value}
            type="button"
            role="radio"
            aria-checked={profile.color === entry.value}
            aria-label={messages(entry.label)}
            onClick={() => updateProfile(profile.id, { color: entry.value })}
            className={cn(
              "grid size-4 place-items-center rounded-full text-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              entry.swatchClassName,
            )}
          >
            {profile.color === entry.value ? (
              <CheckIcon className="size-2.5" strokeWidth={4} aria-hidden />
            ) : null}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">
          {profile.projectKeys.length === 0 ? gt`Projects (none yet)` : gt`Projects`}
        </span>
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden className="size-3.5" />
          </InputGroupAddon>
          {/* Native search inputs clear on Escape even during IME composition. */}
          <InputGroupInput
            type="text"
            role="searchbox"
            size="compact"
            aria-label={gt`Search projects`}
            placeholder={gt`Search projects...`}
            value={projectQuery}
            onChange={(event) => setProjectQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || projectQuery.length === 0) return;
              // The first Escape clears the search; the next one closes the editor.
              event.stopPropagation();
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              setProjectQuery("");
            }}
          />
        </InputGroup>
        <div
          className="-mx-1 flex flex-col overflow-y-auto"
          // The editor grows upward from its chip, so a list that shrank would move the search field.
          style={{
            height: `calc(var(--spacing) * ${7 * Math.min(props.scopeGroups.length, PROJECT_LIST_VISIBLE_ROWS)})`,
          }}
        >
          {visibleProjects.length === 0 && projectNeedle.length > 0 ? (
            <span className="px-1 py-1 text-sm text-muted-foreground">
              {gt`No matching projects.`}
            </span>
          ) : null}
          {visibleProjects.map((project) => {
            const checked = profile.projectKeys.includes(project.projectKey);
            return (
              <button
                key={project.projectKey}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => toggleProject(project.projectKey)}
                className="flex min-h-7 shrink-0 items-center gap-2 rounded-md px-1 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <ProjectFavicon
                  project={project}
                  fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
                  className="size-4 shrink-0"
                />
                <span className="min-w-0 flex-1 truncate">{project.displayName}</span>
                <CheckIcon
                  className={cn("size-3.5 shrink-0", checked ? "opacity-100" : "opacity-0")}
                />
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex items-center justify-between">
        <Button
          size="sm"
          variant="ghost-destructive"
          onClick={() => {
            if (props.isActive) props.onClearProjectFilter();
            deleteProfile(profile.id);
            props.onDone();
          }}
        >
          <Trash2Icon />
          {gt`Delete`}
        </Button>
        <Button size="sm" variant="outline" onClick={props.onDone}>
          {gt`Done`}
        </Button>
      </div>
    </div>
  );
}
