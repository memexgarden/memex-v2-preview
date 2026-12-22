import { applyHideScrollbars } from "@/features/core/utils/hide-scrollbars";
import type { ScrollbarPreferenceReader } from "@/features/settings/types";

export function bindScrollbarPreference(
  settings: ScrollbarPreferenceReader,
  target: Element = document.documentElement,
): () => void {
  let applied: boolean | undefined;
  const sync = () => {
    const hidden =
      settings.state.settings?.hideScrollbars.config.enabled === true;
    if (applied === hidden) return;
    applied = hidden;
    applyHideScrollbars(hidden, target);
  };
  const unsubscribe = settings.subscribe(sync);
  sync();
  return unsubscribe;
}
