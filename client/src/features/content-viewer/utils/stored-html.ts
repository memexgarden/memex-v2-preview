import { LANDING_DEMO_DEFAULT_SLUG } from "@app/common/features/demo-mode/types";

/** The landing demo shows static pages, so it reads no stored HTML. */
export function needsStoredHtml(demoId: string | null | undefined): boolean {
  return demoId !== LANDING_DEMO_DEFAULT_SLUG;
}
