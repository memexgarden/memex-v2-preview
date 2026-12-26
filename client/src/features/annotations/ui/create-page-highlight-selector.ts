import { Effect } from "effect";
import type { JSONContent } from "@tiptap/core";
import type { TextSelectorEntity } from "@app/common/features/page-interactions/types";
import type {
  HighlightAnchoringGlobalLogicPluginDependencies,
  HighlightAnchoringGlobalState,
} from "./highlight-anchoring-types";

/** Creates a text selector for a selection on the current page. */
export function createPageHighlightSelector({
  annotations,
  color,
  content,
  globalState,
  selection,
}: {
  annotations: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies["annotations"],
    "createHighlightSelector"
  >;
  color: number;
  content?: JSONContent;
  globalState: Pick<
    HighlightAnchoringGlobalState,
    "contentEntities" | "currentContentEntity" | "user"
  >;
  selection: Selection | Range;
}): Effect.Effect<TextSelectorEntity | null, unknown> {
  return Effect.gen(function* () {
    const currentContent = globalState.currentContentEntity
      ? globalState.contentEntities[globalState.currentContentEntity]
      : undefined;
    if (!currentContent) {
      return yield* Effect.fail(new Error("No current content found"));
    }

    const { id: contentId, external_id: externalId } = currentContent;
    if (!externalId) {
      return yield* Effect.fail(new Error("No external ID found"));
    }
    const userId = globalState.user?.id;
    if (!userId) {
      return yield* Effect.fail(new Error("No user ID found"));
    }

    const selector = yield* annotations.createHighlightSelector(
      selection,
      contentId,
      externalId,
      userId,
      color,
    );
    if (!selector) {
      return null;
    }

    if (content) {
      selector.content = content;
    }
    return selector;
  });
}
