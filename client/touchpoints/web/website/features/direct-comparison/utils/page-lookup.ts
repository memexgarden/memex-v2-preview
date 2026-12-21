import type { DirectComparisonPageConfig } from "../types";
import { directComparisonPages } from "../pages";
export { directComparisonPages };
export const findDirectComparisonPage = (
  slug?: string,
): DirectComparisonPageConfig | undefined =>
  directComparisonPages.find((page) => page.slug === slug);
