import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";

export const MobileBottomSheetPortal = lazySurface(
  async () => (await import("./ui")).MobileBottomSheetPortal,
);
