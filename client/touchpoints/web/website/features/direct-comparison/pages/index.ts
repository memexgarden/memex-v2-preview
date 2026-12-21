import type { DirectComparisonPageConfig } from "../types";
import readwiseReaderPage from "./readwise-reader.json";

// Import one JSON file per comparison here, then add it to this array.
export const directComparisonPages: DirectComparisonPageConfig[] = [
  readwiseReaderPage as DirectComparisonPageConfig,
];
