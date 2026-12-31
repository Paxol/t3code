import type { ProjectIconColor } from "@t3tools/contracts/project";
import { create } from "zustand";

import { PROJECT_ICON_COLORS } from "./projectIconColors";

/**
 * Browser-style sidebar profiles. A profile is a named, colored set of project scope keys. The
 * active one limits the sidebar to its projects; the project filter narrows that further and is
 * stored apart, so filtering never edits a profile. Stored per browser like the filter.
 */
export interface SidebarProfile {
  readonly id: string;
  readonly name: string;
  readonly color: ProjectIconColor;
  readonly projectKeys: readonly string[];
}

/**
 * Stored as the active profile id while the sidebar lists the threads that need attention. No
 * profile has this id, so the project scope reads as "All projects".
 */
export const ATTENTION_VIEW_ID = "attention";

export type ImportedProfile = Pick<SidebarProfile, "name" | "color" | "projectKeys">;

interface PersistedProfiles {
  readonly profiles: readonly SidebarProfile[];
  readonly activeProfileId: string | null;
}

interface SidebarProfilesStore extends PersistedProfiles {
  readonly createProfile: (projectKeys: readonly string[]) => SidebarProfile;
  readonly updateProfile: (
    id: string,
    patch: Partial<Pick<SidebarProfile, "name" | "color" | "projectKeys">>,
  ) => void;
  readonly deleteProfile: (id: string) => void;
  /** Adds the project to the target and takes it out of the active profile, if that holds it. */
  readonly sendProjectToProfile: (projectKey: string, targetId: string) => void;
  /** A profile already here under an imported name takes the imported color and projects. */
  readonly importProfiles: (imported: ReadonlyArray<ImportedProfile>) => void;
  readonly setActiveProfileId: (id: string | null) => void;
}

const STORAGE_KEY = "t3code:sidebar-profiles:v1";
// Each tab keeps its own project scope (uiStateStore), so it keeps the profile that scope mirrors.
const TAB_ACTIVE_PROFILE_KEY = "t3code:sidebar-active-profile:v1";
const COLOR_VALUES = new Set<string>(PROJECT_ICON_COLORS.map((entry) => entry.value));
// Skip gray so new profiles get a visible color first.
const NEW_PROFILE_COLORS = PROJECT_ICON_COLORS.map((entry) => entry.value).filter(
  (color) => color !== "gray",
);

function knownActiveId(profiles: readonly SidebarProfile[], id: unknown): string | null {
  if (id === ATTENTION_VIEW_ID) return ATTENTION_VIEW_ID;
  return profiles.find((profile) => profile.id === id)?.id ?? null;
}

function readPersisted(): PersistedProfiles {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { profiles: [], activeProfileId: null };
    const parsed = JSON.parse(raw) as Partial<PersistedProfiles>;
    const profiles = (Array.isArray(parsed.profiles) ? parsed.profiles : []).flatMap((entry) => {
      if (!entry || typeof entry.id !== "string" || typeof entry.name !== "string") return [];
      return [
        {
          id: entry.id,
          name: entry.name,
          color: COLOR_VALUES.has(entry.color) ? entry.color : "gray",
          projectKeys: Array.isArray(entry.projectKeys)
            ? entry.projectKeys.filter((key: unknown): key is string => typeof key === "string")
            : [],
        } satisfies SidebarProfile,
      ];
    });
    return { profiles, activeProfileId: knownActiveId(profiles, parsed.activeProfileId) };
  } catch {
    return { profiles: [], activeProfileId: null };
  }
}

function writeTabActiveProfileId(id: string | null) {
  try {
    window.sessionStorage.setItem(TAB_ACTIVE_PROFILE_KEY, JSON.stringify(id));
  } catch {}
}

// The shared copy seeds new tabs and app launches, where sessionStorage starts empty.
function readInitial(): PersistedProfiles {
  const shared = readPersisted();
  try {
    const raw = window.sessionStorage.getItem(TAB_ACTIVE_PROFILE_KEY);
    if (raw !== null) {
      const id: unknown = JSON.parse(raw);
      return {
        profiles: shared.profiles,
        activeProfileId: knownActiveId(shared.profiles, id),
      };
    }
  } catch {}
  writeTabActiveProfileId(shared.activeProfileId);
  return shared;
}

function writePersisted(state: PersistedProfiles) {
  writeTabActiveProfileId(state.activeProfileId);
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ profiles: state.profiles, activeProfileId: state.activeProfileId }),
    );
  } catch {
    // Storage can be unavailable (private mode, quota); profiles then last for the session.
  }
}

function sameKeys(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

const EXPORT_TYPE = "t3code-sidebar-profiles";

/**
 * An export carries no ids. Each project keeps the name it had, so an instance that lacks the
 * project can say which one it left out.
 */
export function serializeProfilesExport(
  profiles: readonly SidebarProfile[],
  projectNameByKey: ReadonlyMap<string, string>,
): string {
  return JSON.stringify(
    {
      type: EXPORT_TYPE,
      version: 1,
      profiles: profiles.map((profile) => ({
        name: profile.name,
        color: profile.color,
        projects: profile.projectKeys.map((key) => ({
          key,
          name: projectNameByKey.get(key) ?? key,
        })),
      })),
    },
    null,
    2,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Reads an export against the projects this instance has. Projects it lacks are left out of
 * their profiles and returned by name. Null means the text is not a profiles export.
 */
export function resolveProfilesImport(
  text: string,
  availableKeys: ReadonlySet<string>,
): {
  readonly profiles: ReadonlyArray<ImportedProfile>;
  readonly missing: readonly string[];
} | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.type !== EXPORT_TYPE || !Array.isArray(parsed.profiles)) {
    return null;
  }
  const missing = new Set<string>();
  const profiles = parsed.profiles.flatMap((entry: unknown): ImportedProfile[] => {
    if (!isRecord(entry) || typeof entry.name !== "string" || entry.name.trim() === "") return [];
    const projectKeys = new Set<string>();
    for (const project of Array.isArray(entry.projects) ? entry.projects : []) {
      if (!isRecord(project) || typeof project.key !== "string") continue;
      if (availableKeys.has(project.key)) projectKeys.add(project.key);
      else missing.add(typeof project.name === "string" ? project.name : project.key);
    }
    return [
      {
        name: entry.name.trim(),
        color: PROJECT_ICON_COLORS.find((color) => color.value === entry.color)?.value ?? "gray",
        projectKeys: [...projectKeys],
      },
    ];
  });
  return { profiles, missing: [...missing] };
}

/**
 * The profiles a project can be sent to: every profile but the active one. A profile that already
 * holds the project is still a target while the active profile holds it too, since sending then
 * takes it out of the active one.
 */
export function profileSendTargets(
  state: PersistedProfiles,
  projectKey: string,
): ReadonlyArray<{ id: string; name: string; checked: boolean; disabled: boolean }> {
  const activeHolds =
    state.profiles
      .find((profile) => profile.id === state.activeProfileId)
      ?.projectKeys.includes(projectKey) ?? false;
  return state.profiles
    .filter((profile) => profile.id !== state.activeProfileId)
    .map((profile) => {
      const checked = profile.projectKeys.includes(projectKey);
      return { id: profile.id, name: profile.name, checked, disabled: checked && !activeHolds };
    });
}

/** The active profile's projects, or null under "All projects" and "Needs attention". */
export function activeProfileProjectKeys(state: PersistedProfiles): readonly string[] | null {
  return (
    state.profiles.find((profile) => profile.id === state.activeProfileId)?.projectKeys ?? null
  );
}

export const useSidebarProfilesStore = create<SidebarProfilesStore>((set, get) => {
  const commit = (next: PersistedProfiles) => {
    set(next);
    writePersisted(next);
  };
  return {
    ...(typeof window === "undefined" ? { profiles: [], activeProfileId: null } : readInitial()),
    createProfile: (projectKeys) => {
      const { profiles } = get();
      let number = profiles.length + 1;
      while (profiles.some((profile) => profile.name === `Profile ${number}`)) number += 1;
      const profile: SidebarProfile = {
        id: `profile-${Date.now().toString(36)}-${profiles.length}`,
        name: `Profile ${number}`,
        color: NEW_PROFILE_COLORS[profiles.length % NEW_PROFILE_COLORS.length] ?? "blue",
        projectKeys: [...projectKeys],
      };
      commit({ profiles: [...profiles, profile], activeProfileId: profile.id });
      return profile;
    },
    updateProfile: (id, patch) => {
      const { profiles, activeProfileId } = get();
      let changed = false;
      const next = profiles.map((profile) => {
        if (profile.id !== id) return profile;
        const updated = { ...profile, ...patch };
        if (
          updated.name === profile.name &&
          updated.color === profile.color &&
          sameKeys(updated.projectKeys, profile.projectKeys)
        ) {
          return profile;
        }
        changed = true;
        return updated;
      });
      if (changed) commit({ profiles: next, activeProfileId });
    },
    deleteProfile: (id) => {
      const { profiles, activeProfileId } = get();
      commit({
        profiles: profiles.filter((profile) => profile.id !== id),
        activeProfileId: activeProfileId === id ? null : activeProfileId,
      });
    },
    sendProjectToProfile: (projectKey, targetId) => {
      const { profiles, activeProfileId } = get();
      if (!profiles.some((profile) => profile.id === targetId)) return;
      commit({
        profiles: profiles.map((profile) => {
          const holds = profile.projectKeys.includes(projectKey);
          if (profile.id === targetId) {
            return holds
              ? profile
              : { ...profile, projectKeys: [...profile.projectKeys, projectKey] };
          }
          if (profile.id === activeProfileId && holds) {
            return {
              ...profile,
              projectKeys: profile.projectKeys.filter((key) => key !== projectKey),
            };
          }
          return profile;
        }),
        activeProfileId,
      });
    },
    importProfiles: (imported) => {
      const { profiles, activeProfileId } = get();
      const next = [...profiles];
      for (const entry of imported) {
        const index = next.findIndex((profile) => profile.name === entry.name);
        const existing = next[index];
        if (existing) next[index] = { ...existing, ...entry };
        else next.push({ id: `profile-${Date.now().toString(36)}-${next.length}`, ...entry });
      }
      commit({ profiles: next, activeProfileId });
    },
    setActiveProfileId: (id) => {
      const { profiles, activeProfileId } = get();
      if (id === activeProfileId) return;
      commit({ profiles, activeProfileId: id });
    },
  };
});
