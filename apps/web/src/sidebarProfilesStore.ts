import type { ProjectIconColor } from "@t3tools/contracts";
import { create } from "zustand";

import { PROJECT_ICON_COLORS } from "./projectIconColors";

/**
 * Browser-style sidebar profiles. A profile is a named, colored set of project scope keys;
 * switching profiles sets the sidebar's project scope. Stored per browser like the scope itself.
 */
export interface SidebarProfile {
  readonly id: string;
  readonly name: string;
  readonly color: ProjectIconColor;
  readonly projectKeys: readonly string[];
}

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
  readonly setActiveProfileId: (id: string | null) => void;
}

const STORAGE_KEY = "t3code:sidebar-profiles:v1";
const COLOR_VALUES = new Set<string>(PROJECT_ICON_COLORS.map((entry) => entry.value));
// Skip gray so new profiles get a visible color first.
const NEW_PROFILE_COLORS = PROJECT_ICON_COLORS.map((entry) => entry.value).filter(
  (color) => color !== "gray",
);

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
    const activeProfileId = profiles.some((profile) => profile.id === parsed.activeProfileId)
      ? (parsed.activeProfileId ?? null)
      : null;
    return { profiles, activeProfileId };
  } catch {
    return { profiles: [], activeProfileId: null };
  }
}

function writePersisted(state: PersistedProfiles) {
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

export const useSidebarProfilesStore = create<SidebarProfilesStore>((set, get) => {
  const commit = (next: PersistedProfiles) => {
    set(next);
    writePersisted(next);
  };
  return {
    ...(typeof window === "undefined" ? { profiles: [], activeProfileId: null } : readPersisted()),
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
    setActiveProfileId: (id) => {
      const { profiles, activeProfileId } = get();
      if (id === activeProfileId) return;
      commit({ profiles, activeProfileId: id });
    },
  };
});
