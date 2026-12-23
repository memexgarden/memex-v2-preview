import { lazySurface } from "@/features/core/ui/lazy-surface";

export const MobileBottomSheetPortal = lazySurface(
  async () => (await import("./")).MobileBottomSheetPortal,
);
