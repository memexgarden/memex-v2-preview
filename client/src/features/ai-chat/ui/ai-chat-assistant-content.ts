import type { JSONContent } from "@tiptap/core";
import { replacePromptReferencesWithStoredTokens } from "@app/common/features/core/utils/ai/reference-tokens";
import { convertMarkdownToEditorContent } from "../utils/markdown-to-editor-content";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { ensureReferenceCounterForRenderedContentId } from "./ai-chat-references";

export function buildAssistantContentFromMarkdown(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "getInputs"
    | "getState"
    | "resolveContentEntityByAnyId"
    | "setState"
  >,
  markdown: string,
  promptReferenceIdsByNumber?: ReadonlyMap<number, string>,
): JSONContent {
  const canonicalMarkdown = replacePromptReferencesWithStoredTokens(markdown, {
    getContentIdForRefNumber: (number) =>
      promptReferenceIdsByNumber?.get(number),
  });
  const hydrate = (node: JSONContent): JSONContent => {
    if (
      node.type === "memex-inline-reference" &&
      typeof node.attrs?.contentId === "string"
    ) {
      ensureReferenceCounterForRenderedContentId(ctx, node.attrs.contentId);
      const runtime = ctx
        .getInputs()
        .buildReferenceRuntime(
          { contentId: node.attrs.contentId },
          "assistant",
          ctx.deps.globalLogic,
          ctx.deps.services.runtimeConfig,
          "settled",
          undefined,
        );
      return {
        ...node,
        attrs: {
          ...runtime.attrs,
          referenceType: runtime.referenceType,
          renderType: "small",
        },
      };
    }
    return node.content
      ? { ...node, content: node.content.map(hydrate) }
      : node;
  };
  const content =
    convertMarkdownToEditorContent(canonicalMarkdown).map(hydrate);
  return {
    type: "doc",
    content: content.length ? content : [{ type: "paragraph" }],
  };
}
