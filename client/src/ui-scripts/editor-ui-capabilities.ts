import {
  MemexEditorContext,
  MemexReferenceEmbedModeContext,
} from "@/features/editor/ui/contexts";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import {
  getBrowserDeviceInfoSnapshot,
  getDefaultBrowserDeviceInfo,
  subscribeToBrowserDeviceInfo,
} from "@/features/ui-environment/device-info";
import { resolveSelectorHighlightColorValue } from "@/features/annotation-colors/highlight-colors";
import { lazyTagPicker } from "./lazy-ui-modules";
import type { ExtUICapabilities } from "./ui-capabilities";

const TagPicker = lazySurface(
  async () => (await lazyTagPicker.load()).TagPicker,
);

export const editorUICapabilities: ExtUICapabilities["editor"] = {
  MemexEditorContext,
  MemexReferenceEmbedModeContext,
  TagPicker,
  browserDeviceInfo: {
    subscribe: subscribeToBrowserDeviceInfo,
    getSnapshot: getBrowserDeviceInfoSnapshot,
    getServerSnapshot: getDefaultBrowserDeviceInfo,
  },
  resolveSelectorHighlightColorValue,
};
