import type { JSONContent } from "@tiptap/core";
import type { TextSelectorEntity } from "@app/common/features/page-interactions/types";
import type {
  HighlightAnchoringGlobalLogicPluginDependencies,
  HighlightAnchoringGlobalState,
} from "./highlight-anchoring-types";

/** Creates a text selector for a selection on the current page. */
export async function createPageHighlightSelector({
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
}): Promise<TextSelectorEntity | null> {
  const currentContent = globalState.currentContentEntity
    ? globalState.contentEntities[globalState.currentContentEntity]
    : undefined;
  if (!currentContent) {
    throw new Error("No current content found");
  }

  const { id: contentId, external_id: externalId } = currentContent;
  if (!externalId) {
    throw new Error("No external ID found");
  }
  const userId = globalState.user?.id;
  if (!userId) {
    throw new Error("No user ID found");
  }

  const selector = await annotations.createHighlightSelector(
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
}
