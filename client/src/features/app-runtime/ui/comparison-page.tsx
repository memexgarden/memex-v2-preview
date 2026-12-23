import type { ComponentProps } from "react";
import { DynamicComparisonPage } from "@/features/comparison/ui/dynamic-page";
import { getWebsiteDownloadInfo } from "@/features/onboarding/utils/download-target";

/** Supplies the icon here, because the onboarding helper is private to its feature. */
export const AppComparisonPage = (
  props: Omit<ComponentProps<typeof DynamicComparisonPage>, "downloadIcon">,
) => (
  <DynamicComparisonPage
    {...props}
    downloadIcon={getWebsiteDownloadInfo().icon}
  />
);
