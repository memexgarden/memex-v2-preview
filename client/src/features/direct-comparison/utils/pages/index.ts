import type { DirectComparisonPageConfig } from "../../types";
import { readwiseReaderPage } from "./readwise-reader";

// Give each comparison a folder here, then add its page to this array.
export const directComparisonPages: DirectComparisonPageConfig[] = [
  readwiseReaderPage,
];
