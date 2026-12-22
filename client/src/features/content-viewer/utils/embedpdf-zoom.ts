import type {
  PluginRegistry,
  ViewportCapability,
  ZoomCapability,
} from "@embedpdf/react-pdf-viewer";
import { clampPdfZoomPercent } from "./pdf-zoom-percent";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";

type EmbedPdfPinchZoomState = {
  documentId: string;
  startDistance: number;
  startZoom: number;
  previousCenter: { x: number; y: number };
};

function getTouchDistance(touches: TouchList): number | null {
  if (touches.length < 2) {
    return null;
  }

  const first = touches[0];
  const second = touches[1];
  return Math.hypot(
    second.clientX - first.clientX,
    second.clientY - first.clientY,
  );
}

function getTouchZoomCenter(
  element: HTMLElement,
  touches: TouchList,
): { vx: number; vy: number } | null {
  if (touches.length < 2) {
    return null;
  }

  const first = touches[0];
  const second = touches[1];
  const elementRect = element.getBoundingClientRect();
  return {
    vx: (first.clientX + second.clientX) / 2 - elementRect.left,
    vy: (first.clientY + second.clientY) / 2 - elementRect.top,
  };
}

function getTouchClientCenter(
  touches: TouchList,
): { x: number; y: number } | null {
  if (touches.length < 2) {
    return null;
  }

  const first = touches[0];
  const second = touches[1];
  return {
    x: (first.clientX + second.clientX) / 2,
    y: (first.clientY + second.clientY) / 2,
  };
}

export function setupEmbedPdfPinchZoomGestures(params: {
  element: HTMLElement;
  zoom: ZoomCapability;
  viewport?: ViewportCapability | null;
  getIsNavigationLocked?: () => boolean;
  getDocumentId: () => string | null;
}): () => void {
  let pinchState: EmbedPdfPinchZoomState | null = null;

  const handleTouchStart = (event: TouchEvent) => {
    if (params.getIsNavigationLocked?.() === true) {
      pinchState = null;
      return;
    }

    const startDistance = getTouchDistance(event.touches);
    if (startDistance == null || startDistance <= 0) {
      pinchState = null;
      return;
    }

    const documentId = params.getDocumentId();
    if (!documentId) {
      pinchState = null;
      return;
    }

    const center = getTouchClientCenter(event.touches);
    if (!center) {
      pinchState = null;
      return;
    }

    pinchState = {
      documentId,
      startDistance,
      startZoom: params.zoom.forDocument(documentId).getState()
        .currentZoomLevel,
      previousCenter: center,
    };
  };

  const handleTouchMove = (event: TouchEvent) => {
    if (
      !pinchState ||
      event.touches.length < 2 ||
      params.getIsNavigationLocked?.() === true
    ) {
      return;
    }

    const currentDistance = getTouchDistance(event.touches);
    const center = getTouchZoomCenter(params.element, event.touches);
    const clientCenter = getTouchClientCenter(event.touches);
    if (
      currentDistance == null ||
      currentDistance <= 0 ||
      !center ||
      !clientCenter ||
      pinchState.startDistance <= 0
    ) {
      return;
    }

    if (event.cancelable) {
      event.preventDefault();
    }

    const nextZoom =
      clampPdfZoomPercent(
        pinchState.startZoom *
          (currentDistance / pinchState.startDistance) *
          100,
      ) / 100;
    params.zoom
      .forDocument(pinchState.documentId)
      .requestZoom(nextZoom, center);

    const viewportScope = params.viewport?.forDocument(pinchState.documentId);
    if (viewportScope) {
      const metrics = viewportScope.getMetrics();
      viewportScope.scrollTo({
        x: metrics.scrollLeft - (clientCenter.x - pinchState.previousCenter.x),
        y: metrics.scrollTop - (clientCenter.y - pinchState.previousCenter.y),
      });
    }
    pinchState.previousCenter = clientCenter;
  };

  const resetPinchState = () => {
    pinchState = null;
  };

  const touchStartOptions: AddEventListenerOptions = {
    passive: true,
  };
  const touchMoveOptions: AddEventListenerOptions = {
    passive: false,
  };
  const touchEndOptions: AddEventListenerOptions = {
    passive: true,
  };

  params.element.addEventListener("touchstart", handleTouchStart, {
    ...touchStartOptions,
  });
  params.element.addEventListener("touchmove", handleTouchMove, {
    ...touchMoveOptions,
  });
  params.element.addEventListener("touchend", resetPinchState, {
    ...touchEndOptions,
  });
  params.element.addEventListener("touchcancel", resetPinchState, {
    ...touchEndOptions,
  });

  return () => {
    resetPinchState();
    params.element.removeEventListener(
      "touchstart",
      handleTouchStart,
      touchStartOptions,
    );
    params.element.removeEventListener(
      "touchmove",
      handleTouchMove,
      touchMoveOptions,
    );
    params.element.removeEventListener(
      "touchend",
      resetPinchState,
      touchEndOptions,
    );
    params.element.removeEventListener(
      "touchcancel",
      resetPinchState,
      touchEndOptions,
    );
  };
}

export function applyEmbedPdfZoomPercent(
  registry: PluginRegistry | null,
  zoomPercent: number | null | undefined,
) {
  if (zoomPercent == null) {
    return;
  }

  const zoom = getEmbedPdfCapability<ZoomCapability>(registry, "zoom");
  zoom?.requestZoom(clampPdfZoomPercent(zoomPercent) / 100);
}
