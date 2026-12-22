import { Effect } from "effect";
import type { HighlightElement } from "@/features/annotations/utils/highlighter";
import type { AnnotationsServiceInterface } from "./types";

// TODO: Fully implement this
export class AnnotationHighlightingTestService implements AnnotationsServiceInterface {
  renderHighlights: AnnotationsServiceInterface["renderHighlights"] = () =>
    Effect.succeed(new Map<string, HighlightElement[]>());
  renderOneHighlight: AnnotationsServiceInterface["renderOneHighlight"] = () =>
    Effect.succeed(null);
  renderHighlightRange: AnnotationsServiceInterface["renderHighlightRange"] =
    () => {
      return [];
    };
  styleHighlights: AnnotationsServiceInterface["styleHighlights"] = () => {};
  createHighlightSelector: AnnotationsServiceInterface["createHighlightSelector"] =
    async () => {
      return null;
    };
  removeHighlights: AnnotationsServiceInterface["removeHighlights"] = () => {};
  setHighlightFocus: AnnotationsServiceInterface["setHighlightFocus"] =
    () => {};
  selectHighlight: AnnotationsServiceInterface["selectHighlight"] = () => {
    return null;
  };
  scrollToHighlights: AnnotationsServiceInterface["scrollToHighlights"] =
    () => {};
  refreshHighlightColor: AnnotationsServiceInterface["refreshHighlightColor"] =
    () => {};
  applyColorToHighlight: AnnotationsServiceInterface["applyColorToHighlight"] =
    () => {};
  findHighlightsByContentId: AnnotationsServiceInterface["findHighlightsByContentId"] =
    () => {
      return [];
    };
}
