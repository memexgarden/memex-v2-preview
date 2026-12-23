import type { ComparisonPageConfig } from "../../types";
import knowledgeBasePages from "./knowledge-bases.json";
import noteTakingPages from "./note-taking.json";
import webReadingPages from "./web-reading.json";

// The website routes and the sitemap list the pages in this order.
export const comparisonPages = [
  ...webReadingPages,
  ...knowledgeBasePages,
  ...noteTakingPages,
] as ComparisonPageConfig[];
