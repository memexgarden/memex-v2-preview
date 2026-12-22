import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

/**
 * Loads the public profile of the signed-in user through the global Logic,
 * or else from the background and into the cache of the global Logic.
 */
export async function hydrateNotesCurrentUserProfile(params: {
  globalLogic: ExtUIContextType["globalLogic"];
  bgModules: Pick<ExtUIContextType["bgModules"], "userProfile">;
  signal: AbortSignal;
}): Promise<PublicUserProfile | null> {
  const { globalLogic, bgModules, signal } = params;
  const hydrate = (
    globalLogic as typeof globalLogic & {
      hydrateCurrentUserPublicProfile?: () => Promise<PublicUserProfile | null>;
    }
  ).hydrateCurrentUserPublicProfile;

  if (typeof hydrate === "function") {
    return hydrate.call(globalLogic);
  }

  const currentPublicProfile =
    await bgModules.userProfile?.fetchCurrentPublicProfile?.();
  if (!signal.aborted && currentPublicProfile) {
    globalLogic.cachePublicUserProfile?.(currentPublicProfile);
  }

  return currentPublicProfile ?? null;
}
