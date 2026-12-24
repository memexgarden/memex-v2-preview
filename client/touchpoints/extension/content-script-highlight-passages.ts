import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { TextQuoteAnchor } from "@/features/annotations/utils/anchoring-types";
import type { ContentPageSiteToolsLogic } from "@/features/webmcp/logic/content-page-site-tools-logic";

type HighlightPassages = ConstructorParameters<
  typeof ContentPageSiteToolsLogic
>[0]["highlightPassages"];

/**
 * Highlights each passage that the page contains, and saves the highlight. An
 * accepted request finishes in the given order, also after the tools unmount.
 */
export function highlightPassages({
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
  return runCacheRead(
    Effect.forEach(passages, ({ exact, prefix, suffix }) =>
      Effect.gen(function* () {
        const notFound = { exact, status: "not-found" as const };
        const range = yield* Effect.try({
          try: () =>
            new TextQuoteAnchor(document.body, exact, {
              prefix,
              suffix,
            }).toRange(),
          catch: (error) => error,
        }).pipe(Effect.catch(() => Effect.succeed(null)));
        if (range == null) return notFound;

        const selector = yield* cacheRead(async () => addHighlight(range));
        if (selector == null) return notFound;

        const savedSelector = yield* cacheRead(async () => {
          globalLogic.addContentEntitiesToCache([selector]);
          return globalLogic.saveUnsavedContentEntity(selector);
        });
        return {
          exact,
          selectorId: savedSelector?.id ?? selector.id,
          status: "highlighted" as const,
        };
      }),
    ),
  );
}
