import { Effect } from "effect";
import { extractReferencesFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import { createMemexSourcePackets } from "@app/common/features/core/utils/ai/memex-source-packets";
import type { AiRuntimeSourcePacket } from "@app/common/features/ai-runtime/types";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/handlers/types";
import type { AIChatStreamRequest } from "../logic/types";
import { extractPlainTextFromEditorNode } from "./chat-message-helpers";

export function buildProviderSourcePackets(
  sources: AgentSource[],
  annotations: AgentSourceAnnotation[],
): Effect.Effect<AiRuntimeSourcePacket[], unknown> {
  if (!sources.length) return Effect.succeed([]);
  return Effect.tryPromise({
    try: () => createMemexSourcePackets({ sources, annotations }),
    catch: (error) => error,
  }).pipe(
    Effect.map((packets) =>
      packets.sort((left, right) => left.id.localeCompare(right.id)),
    ),
  );
}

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
