import { useEffect } from "react";
import { observePlayerButtonWrapper } from "./observe-player-button-wrapper";

export function PlayerButtonWrapperStyle({
  mountPoint,
}: {
  mountPoint?: HTMLElement | null;
}) {
  // Effect: MutationObserver on the YouTube player that hides the player button wrapper while the controls auto-hide.
  useEffect(() => {
    const wrapper = mountPoint?.parentElement;
    if (!wrapper) return;
    return observePlayerButtonWrapper(wrapper);
  }, [mountPoint]);
  return null;
}
