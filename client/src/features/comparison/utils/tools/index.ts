import type { ComparisonTool } from "../../types";
import aiAssistants from "./ai-assistants.json";
import bookmarkTools from "./bookmarks.json";
import noteTools from "./notes.json";
import webCaptureTools from "./web-capture.json";

export const comparisonTools = [
  ...webCaptureTools,
  ...bookmarkTools,
  ...noteTools,
  ...aiAssistants,
] as ComparisonTool[];
