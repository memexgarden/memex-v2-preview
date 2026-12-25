import { extractReferencesFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import type { AIChatStreamRequest } from "../logic/types";
import { extractPlainTextFromEditorNode } from "./chat-message-helpers";

export function getAgentPrompt(request: AIChatStreamRequest): string {
  const prompt = extractPlainTextFromEditorNode(request.editorContentJson)
    .trim()
    .replace(/^User Request:\s*/i, "");
  return prompt || "Continue.";
}

export function getAgentSelectedContentIds(
  request: AIChatStreamRequest,
): string[] {
  const { referenceContentIds } = extractReferencesFromTiptapJSON({
    content: request.editorContentJson.content ?? [],
  });
  const unsavedReferenceIds = new Set(
    request.unsavedReferences?.map(
      (reference) => reference.clientReferenceId,
    ) ?? [],
  );
  return [
    ...new Set([
      ...referenceContentIds.filter(
        (contentId) => !unsavedReferenceIds.has(contentId),
      ),
      ...(request.additionalSelectedContentIds ?? []),
    ]),
  ];
}
