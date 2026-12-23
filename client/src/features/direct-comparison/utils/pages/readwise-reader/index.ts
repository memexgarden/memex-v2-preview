import type { DirectComparisonPageConfig } from "../../../types";
import directComparisonSections from "./direct-comparison-sections.json";
import featureTableSections from "./feature-table-sections.json";
import overviewSections from "./overview-sections.json";
import page from "./page.json";
import strengthsAndPricingSections from "./strengths-and-pricing-sections.json";

export const readwiseReaderPage = {
  ...page,
  sections: [
    ...overviewSections,
    ...featureTableSections,
    ...strengthsAndPricingSections,
    ...directComparisonSections,
  ],
} as DirectComparisonPageConfig;
