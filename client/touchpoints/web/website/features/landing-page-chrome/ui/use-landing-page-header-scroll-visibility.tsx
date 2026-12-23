import { useEffect } from "react";
import {
  getLandingPageChromeActiveSectionId,
  getLandingPageChromeHeaderVisible,
} from "./landing-page-chrome-logic";

export function useLandingPageHeaderScrollVisibility({
  heroHeaderVisible,
  setIsAutoHeroHeaderVisible,
}: {
  heroHeaderVisible: boolean | undefined;
  setIsAutoHeroHeaderVisible: (isVisible: boolean) => void;
}): void {
  const windowHeaderHideThresholdRatio = 0.1;
  const landingViewportHeaderHideThresholdRatio = 0.3;
  // Effect: Track header visibility on scroll and rebind the listener when the landing viewport mounts.
  useEffect(() => {
    if (heroHeaderVisible != null) {
      return;
    }
    const getLandingViewport = () =>
      typeof document === "undefined"
        ? null
        : document.querySelector<HTMLElement>(
            '[data-landing-scroll-viewport="true"]',
          );
    let scrollTarget: HTMLElement | Window | null = null;
    const updateVisibility = () => {
      const landingViewport = getLandingViewport();
      if (landingViewport != null) {
        const sections = Array.from(
          landingViewport.querySelectorAll<HTMLElement>(
            '[data-landing-section="true"]',
          ),
        ).map((section) => ({
          id: section.id,
          top: section.offsetTop,
          height: section.offsetHeight,
        }));
        if (sections.length === 0) {
          setIsAutoHeroHeaderVisible(
            landingViewport.scrollTop <=
              Math.max(1, landingViewport.clientHeight) *
                landingViewportHeaderHideThresholdRatio,
          );
          return;
        }
        const activeSectionId = getLandingPageChromeActiveSectionId({
          sections,
          scrollTop: landingViewport.scrollTop,
          viewportHeight: landingViewport.clientHeight,
        });
        setIsAutoHeroHeaderVisible(
          getLandingPageChromeHeaderVisible({
            activeSectionId,
            scrollTop: landingViewport.scrollTop,
            viewportHeight: landingViewport.clientHeight,
          }),
        );
        return;
      }
      const viewportHeight =
        typeof window === "undefined" ? 900 : Math.max(1, window.innerHeight);
      const shouldShow =
        window.scrollY <= viewportHeight * windowHeaderHideThresholdRatio;
      setIsAutoHeroHeaderVisible(shouldShow);
    };
    const bindScrollTarget = () => {
      const nextScrollTarget = getLandingViewport() ?? window;
      if (scrollTarget === nextScrollTarget) {
        updateVisibility();
        return;
      }
      scrollTarget?.removeEventListener("scroll", updateVisibility);
      scrollTarget = nextScrollTarget;
      scrollTarget.addEventListener("scroll", updateVisibility, {
        passive: true,
      });
      updateVisibility();
    };
    bindScrollTarget();
    const mutationObserver =
      typeof MutationObserver === "undefined" ||
      typeof document === "undefined" ||
      document.body == null
        ? null
        : new MutationObserver(bindScrollTarget);
    mutationObserver?.observe(document.body, {
      childList: true,
      subtree: true,
    });
    return () => {
      mutationObserver?.disconnect();
      scrollTarget?.removeEventListener("scroll", updateVisibility);
    };
  }, [
    heroHeaderVisible,
    landingViewportHeaderHideThresholdRatio,
    setIsAutoHeroHeaderVisible,
    windowHeaderHideThresholdRatio,
  ]);
}
