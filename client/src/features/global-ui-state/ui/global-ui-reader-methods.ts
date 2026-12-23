import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import type { GlobalUIHost } from "./global-ui-host";
import type { GlobalUIParts } from "./global-ui-parts";
import type { UIThemePreference } from "@/features/ui-theme/utils/ui-theme-bootstrap";

/** The methods that the reader of the global UI Logic gives to the UI. */
export function createGlobalUIReaderMethods({
  parts,
  plugins,
}: {
  parts: GlobalUIParts;
  plugins: Pick<GlobalUIHost["plugins"], "settings">;
}) {
  return {
    hideFullScreenOverlay: () => parts.overlays.hideFullScreenOverlay(),
    handleAIProviderConnectionRequiredError: (error: unknown) =>
      parts.overlays.handleAIProviderConnectionRequiredError(error),
    getDefaultHighlightColor: () =>
      plugins.settings.state.settings?.highlightColors.localConfig.defaultColor,
    addContentEntitiesToCache: (entities: ContentEntity[]) =>
      parts.contentCache.addContentEntitiesToCache(entities),
    cachePublicUserProfiles: (profiles: PublicUserProfile[]) =>
      parts.publicProfiles.cachePublicUserProfiles(profiles),
    cachePublicUserProfile: (profile: PublicUserProfile) =>
      parts.publicProfiles.cachePublicUserProfile(profile),
    hydrateCurrentUserPublicProfile: () =>
      parts.publicProfiles.hydrateCurrentUserPublicProfile(),
  };
}

/** The method that the theme preference reader gives to the UI. */
export function createThemePreferenceReaderMethods(parts: GlobalUIParts) {
  return {
    setPreference: (preference: UIThemePreference) =>
      parts.preferences.setColorThemePreference(preference),
  };
}
