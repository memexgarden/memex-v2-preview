import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { TextQuoteAnchor } from "@/features/annotations/utils/anchoring-types";
import type { ContentPageSiteToolsLogic } from "@/features/webmcp/logic/content-page-site-tools-logic";

type HighlightPassages = ConstructorParameters<
  typeof ContentPageSiteToolsLogic
>[0]["highlightPassages"];

/** Highlights each passage that the page contains, and saves the highlight. */
export async function highlightPassages({
  passages,
  addHighlight,
  globalLogic,
}: Pick<Parameters<HighlightPassages>[0], "passages"> & {
  addHighlight: (
    range: Range,
  ) => ReturnType<
    ContentScriptGlobalUILogic["plugins"]["highlightAnchoring"]["addHighlight"]
  >;
  globalLogic: Pick<
    ContentScriptGlobalUILogic,
    "addContentEntitiesToCache" | "saveUnsavedContentEntity"
  >;
}): ReturnType<HighlightPassages> {
  const results = [];
  for (const passage of passages) {
    let range: Range;
    try {
      range = new TextQuoteAnchor(document.body, passage.exact, {
        prefix: passage.prefix,
        suffix: passage.suffix,
      }).toRange();
    } catch {
      results.push({
        exact: passage.exact,
        status: "not-found" as const,
      });
      continue;
    }

    const selector = await addHighlight(range);
    if (selector == null) {
      results.push({
        exact: passage.exact,
        status: "not-found" as const,
      });
      continue;
    }

    globalLogic.addContentEntitiesToCache([selector]);
    const savedSelector = await globalLogic.saveUnsavedContentEntity(selector);
    results.push({
      exact: passage.exact,
      selectorId: savedSelector?.id ?? selector.id,
      status: "highlighted" as const,
    });
  }
  return results;
}
