const LOAD_MORE_TRIGGER_AVAILABLE_SCREEN_RATIO = 0.25;

export const isLoadMoreSentinelNearVisibleArea = (
  sentinel: HTMLElement | null,
  scrollContainer: HTMLElement | null,
): boolean => {
  if (!sentinel) {
    return false;
  }
  const sentinelRect = sentinel.getBoundingClientRect();
  let visibleTop = 0;
  let visibleBottom = window.innerHeight;
  if (scrollContainer) {
    const scrollContainerRect = scrollContainer.getBoundingClientRect();
    visibleTop = Math.max(visibleTop, scrollContainerRect.top);
    visibleBottom = Math.min(visibleBottom, scrollContainerRect.bottom);
  }
  if (visibleBottom <= visibleTop) {
    return false;
  }
  const availableScreenHeight = visibleBottom - visibleTop;
  const triggerDistancePx =
    availableScreenHeight * LOAD_MORE_TRIGGER_AVAILABLE_SCREEN_RATIO;
  return (
    sentinelRect.top <= visibleBottom + triggerDistancePx &&
    sentinelRect.bottom >= visibleTop - triggerDistancePx
  );
};
