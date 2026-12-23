import { useContext, useSyncExternalStore } from "react";
import { IconsContext } from "@/features/core/ui/icons-context";
import {
  getLazyIconSources,
  getLazyIconsView,
} from "../utils/lazy-icon-sources";

export { IconsContext } from "@/features/core/ui/icons-context";

const subscribeToNothing = () => () => {};
const getNoVersion = () => 0;

export const useIcons = () => {
  const icons = useContext(IconsContext);
  const sources = getLazyIconSources(icons);
  const version = useSyncExternalStore(
    sources?.subscribe ?? subscribeToNothing,
    sources?.getVersion ?? getNoVersion,
    sources?.getVersion ?? getNoVersion,
  );
  return sources ? getLazyIconsView(icons, sources, version) : icons;
};
