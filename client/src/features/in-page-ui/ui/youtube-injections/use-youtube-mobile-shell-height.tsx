import { useEffect } from "react";
import type { YouTubeInjectionLogicState } from "./youtube-injection-types";
import type { YouTubeInjectionViewLogic } from "./youtube-injection-view-logic";

export const useYoutubeMobileShellHeight = ({
  state,
  isMobileInjection,
  viewLogic,
}: {
  state: YouTubeInjectionLogicState;
  isMobileInjection: boolean;
  viewLogic: YouTubeInjectionViewLogic;
}) => {
  const { containerRef } = viewLogic;

  // Effect: viewport listeners and animation frames that measure the mobile shell height below the injected UI.
  useEffect(() => {
    if (!isMobileInjection || !state.isInterfaceVisible || !state.mountPoint) {
      return;
    }

    const container = containerRef.current;
    if (!container) {
      return;
    }

    let animationFrame: number | null = null;

    const measure = () => {
      if (animationFrame != null) {
        window.cancelAnimationFrame(animationFrame);
      }

      animationFrame = window.requestAnimationFrame(() => {
        const viewportHeight =
          window.visualViewport?.height ?? window.innerHeight;
        const top = Math.max(0, container.getBoundingClientRect().top);
        const nextHeight = Math.max(240, viewportHeight - top);

        if (
          viewLogic.state.mobileShellHeight == null ||
          Math.abs(viewLogic.state.mobileShellHeight - nextHeight) >= 1
        )
          viewLogic.setMobileShellHeight(nextHeight);
      });
    };

    measure();

    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener("resize", measure);
    visualViewport?.addEventListener("scroll", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    window.addEventListener("scroll", measure, { passive: true });

    return () => {
      if (animationFrame != null) {
        window.cancelAnimationFrame(animationFrame);
      }
      visualViewport?.removeEventListener("resize", measure);
      visualViewport?.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      window.removeEventListener("scroll", measure);
    };
  }, [
    containerRef,
    isMobileInjection,
    state.isInterfaceVisible,
    state.mountPoint,
    viewLogic,
  ]);
};
