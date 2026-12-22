import { lazy } from "react";
import { MemexEditorContext } from "@/features/editor/ui/contexts";
import {
  hslToRgb,
  parseRgb,
  rgbToHsl,
} from "@/features/annotations/utils/color-utils";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import { lazyCreditPrices } from "@/ui-scripts/lazy-ui-modules";
import type { ExtUICapabilities } from "@/ui-scripts/ui-capabilities";

const HighlightingTooltip = lazy(() =>
  import("@/features/in-page-ui/ui/highlighting-tooltip").then((module) => ({
    default: module.HighlightingTooltip,
  })),
);
const YouTubeInjection = lazy(() =>
  import("@/features/in-page-ui/ui/youtube-injections").then((module) => ({
    default: module.YouTubeInjection,
  })),
);
// The tag picker opens it from a tag's menu.
const AutoTaggingManagerOverlay = lazySurface(
  async () =>
    (await import("@/features/auto-tagging/ui")).AutoTaggingManagerOverlay,
);

// The credits overlay of a self-hosted server shows them.
const SelfHostedCreditPrices = lazySurface(
  async () => (await lazyCreditPrices.load()).SelfHostedCreditPrices,
);

/**
 * The app UI the mobile page helper renders on a third-party page: the
 * tooltip, the YouTube tools and the in-page overlays. The sidebar, search,
 * agent chat, account menu and the Kindle and Obsidian surfaces live in the
 * sidebar view, so this runtime does not bundle them, and nothing it renders
 * reads them.
 */
export function createPageHelperUICapabilities(
  overlays: Pick<
    ExtUICapabilities["inPageUi"],
    "fullScreenOverlayRegistry" | "TagPicker"
  >,
): ExtUICapabilities {
  const capabilities: Pick<ExtUICapabilities, "autoTagging"> & {
    annotations: Pick<ExtUICapabilities["annotations"], "colorUtils">;
    editor: Pick<ExtUICapabilities["editor"], "MemexEditorContext">;
    entitlements: Pick<
      ExtUICapabilities["entitlements"],
      "SelfHostedCreditPrices"
    >;
    inPageUi: Omit<
      ExtUICapabilities["inPageUi"],
      "Sidebar" | "SaveNotification"
    >;
  } = {
    editor: { MemexEditorContext },
    inPageUi: {
      HighlightingTooltip,
      YouTubeInjection,
      ...overlays,
    },
    entitlements: { SelfHostedCreditPrices },
    autoTagging: { ManagerOverlay: AutoTaggingManagerOverlay },
    annotations: { colorUtils: { hslToRgb, parseRgb, rgbToHsl } },
  };
  return capabilities as ExtUICapabilities;
}
