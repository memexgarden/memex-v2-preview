import type { ComponentProps } from "react";
import { DynamicComparisonPage } from "@/features/comparison/ui/dynamic-page";
import { getWebsiteDownloadInfo } from "@/features/onboarding/utils/download-target";

/** Gives the comparison page the download icon of the visitor's platform. */
export const AppComparisonPage = (
  props: Omit<ComponentProps<typeof DynamicComparisonPage>, "downloadIcon">,
) => (
  <DynamicComparisonPage
    {...props}
    downloadIcon={getWebsiteDownloadInfo().icon}
  />
);
