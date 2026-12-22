import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/page-interactions/types";
import {
  isEmptyJsonDoc,
  rewriteContentIdsInEditorContent,
  rewriteStoredReferenceIdsInOpenRouterContent,
} from "../ui/chat-content-helpers";

/**
 * Puts the stored ids of the references that the run hydrated into the
 * messages. Changes the array in place.
 */
export function rewriteHydratedReferenceIds(
  currentMessages: ChatMessageEntity[],
  hydratedReferenceIdMap: Record<string, string>,
): void {
  if (Object.keys(hydratedReferenceIdMap).length > 0) {
    for (let index = 0; index < currentMessages.length; index += 1) {
      const message = currentMessages[index];
      if (!message || isEmptyJsonDoc(message.content)) {
        continue;
      }

      currentMessages[index] = {
        ...message,
        content: rewriteContentIdsInEditorContent(
          message.content,
          hydratedReferenceIdMap,
        ),
        llmMessage: message.llmMessage
          ? {
              ...message.llmMessage,
              content: rewriteStoredReferenceIdsInOpenRouterContent(
                message.llmMessage.content,
                hydratedReferenceIdMap,
              ),
            }
          : message.llmMessage,
      };
    }
  }
}
