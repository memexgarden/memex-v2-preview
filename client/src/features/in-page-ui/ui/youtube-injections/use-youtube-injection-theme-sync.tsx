import { useEffect } from "react";
import type { YouTubeInjectionLogicState } from "./youtube-injection-types";

export const useYoutubeInjectionThemeSync = ({
  state,
  isDark,
  actionBarFollowsYoutubeTheme,
  isOnYoutubePage,
}: {
  state: YouTubeInjectionLogicState;
  isDark: boolean;
  actionBarFollowsYoutubeTheme: boolean;
  isOnYoutubePage: boolean;
}) => {
  // Effect: "dark" class on the injected mount points in the host page, kept in step with the Memex theme or YouTube's own `dark` attribute. The player button always sits on YouTube's dark player controls, so it always gets the dark theme.
  useEffect(() => {
    const actionBarTargets = [
      state.mountPoint,
      state.mobileSpeedControlAnchor,
    ].filter((target): target is HTMLElement => target != null);
    state.playerButtonMountPoint?.classList.add("dark");
    const youtubeRoot = actionBarTargets[0]?.ownerDocument.documentElement;
    const syncTheme = () => {
      const isYoutubeDark = isOnYoutubePage
        ? (youtubeRoot?.hasAttribute("dark") ?? false)
        : isDark;
      for (const target of actionBarTargets) {
        target.classList.toggle(
          "dark",
          actionBarFollowsYoutubeTheme ? isYoutubeDark : isDark,
        );
      }
    };
    syncTheme();
    if (!isOnYoutubePage || !youtubeRoot) {
      return;
    }
    const observer = new MutationObserver(syncTheme);
    observer.observe(youtubeRoot, { attributeFilter: ["dark"] });
    return () => observer.disconnect();
  }, [
    state.mobileSpeedControlAnchor,
    state.mountPoint,
    state.playerButtonMountPoint,
    isDark,
    actionBarFollowsYoutubeTheme,
    isOnYoutubePage,
  ]);
};
