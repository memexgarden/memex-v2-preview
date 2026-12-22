import { useEffect } from "react";
import { observeResize } from "@/features/core/logic/observe-resize";
import type { YouTubeInjectionLogicState } from "./youtube-injection-types";
import type { YouTubeInjectionViewLogic } from "./youtube-injection-view-logic";

export const useYoutubeActionBarZoomFit = ({
  state,
  isMobileInjection,
  isSaved,
  viewLogic,
}: {
  state: YouTubeInjectionLogicState;
  isMobileInjection: boolean;
  isSaved: boolean;
  viewLogic: YouTubeInjectionViewLogic;
}) => {
  const { containerRef, actionBarFrameRef, actionBarRef } = viewLogic;

  // Effect: resize observer and animation frames that fit the mobile action bar's zoom to the width of its host page mount point.
  useEffect(() => {
    if (!isMobileInjection) {
      return;
    }

    const frame = actionBarFrameRef.current;
    const actionBar = actionBarRef.current;
    const mountPoint = state.mountPoint;
    if (!frame || !actionBar || !mountPoint) {
      return;
    }
    const widthReference = mountPoint.parentElement ?? mountPoint;

    let animationFrame: number | null = null;
    const controller = new AbortController();

    const getAvailableWidth = () => {
      const candidateWidths = [
        widthReference.getBoundingClientRect().width,
        widthReference.clientWidth,
        mountPoint.getBoundingClientRect().width,
        mountPoint.clientWidth,
        containerRef.current?.getBoundingClientRect().width ?? 0,
      ].filter((width) => width > 0);

      if (candidateWidths.length === 0) {
        return (
          window.visualViewport?.width ??
          document.documentElement.clientWidth ??
          window.innerWidth
        );
      }

      return Math.max(...candidateWidths);
    };

    const measure = () => {
      if (controller.signal.aborted) {
        return;
      }
      if (animationFrame != null) {
        window.cancelAnimationFrame(animationFrame);
      }

      animationFrame = window.requestAnimationFrame(() => {
        const availableWidth = getAvailableWidth();
        if (availableWidth <= 0) {
          return;
        }

        const previousZoom = frame.style.getPropertyValue(
          "--memex-youtube-action-bar-zoom",
        );
        frame.style.setProperty("--memex-youtube-action-bar-zoom", "1");
        const requiredWidth = actionBar.scrollWidth;

        if (previousZoom) {
          frame.style.setProperty(
            "--memex-youtube-action-bar-zoom",
            previousZoom,
          );
        } else {
          frame.style.removeProperty("--memex-youtube-action-bar-zoom");
        }

        const nextZoom =
          requiredWidth > 0 ? Math.min(1, availableWidth / requiredWidth) : 1;

        if (Math.abs(viewLogic.state.actionBarZoom - nextZoom) >= 0.005)
          viewLogic.setActionBarZoom(nextZoom);
      });
    };

    measure();

    const fontReady = document.fonts?.ready;
    void fontReady?.then(measure);

    const unobserveResize = observeResize(
      [widthReference, mountPoint, actionBar],
      measure,
    );

    return () => {
      controller.abort();
      if (animationFrame != null) {
        window.cancelAnimationFrame(animationFrame);
      }
      unobserveResize();
    };
  }, [
    actionBarFrameRef,
    actionBarRef,
    containerRef,
    isMobileInjection,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- these states change the width of the action bar
    isSaved,
    state.loadTranscriptState,
    state.mountPoint,
    state.takeSnapshotLoadState,
    viewLogic,
  ]);
};
