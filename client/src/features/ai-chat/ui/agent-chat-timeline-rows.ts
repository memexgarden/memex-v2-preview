import type { AgentChatViewModel } from "./agent-chat-view-model";
import type { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import { shouldSuppressErrorBodyMarkdown } from "./message-display";
import { getMessageMarkdown } from "./timeline/message-text";
import type { TimelineRow } from "./timeline/timeline-logic";
import { getInsufficientCreditsDisplayMessageFor } from "../utils/ai-chat-model-access";

/**
 * The rows of the thread timeline: the sent messages and, for an instant
 * execute, the draft and the reply that its send is about to add.
 */
export const buildAgentChatTimelineRows = ({
  state,
  logic,
  viewSource,
  viewModel,
}: {
  state: Readonly<AIChatState>;
  logic: AIChatLogic;
  viewSource: AIChatViewSourceSnapshot;
  viewModel: AgentChatViewModel;
}): TimelineRow[] => {
  const {
    instantExecuteDraft,
    instantExecuteDraftContent,
    instantExecuteAssistantRowId,
    lastMessageIndex,
    isStreamingMessage,
  } = viewModel;
  return state.messages.flatMap((message, index) => {
    if (
      instantExecuteDraft != null &&
      instantExecuteDraftContent != null &&
      message.id === instantExecuteDraft.id
    )
      return [
        {
          id: message.id,
          role: "user" as const,
          content: instantExecuteDraftContent,
          text: "",
        },
        ...(instantExecuteAssistantRowId == null
          ? []
          : [
              {
                id: instantExecuteAssistantRowId,
                role: "assistant" as const,
                content: {
                  type: "doc",
                  content: [],
                },
                text: "",
              },
            ]),
      ];
    if (index === lastMessageIndex && message.llmMessage == null) return [];
    const streaming = isStreamingMessage && index === state.messages.length - 2;
    const role =
      message.llmMessage?.role === "user"
        ? ("user" as const)
        : ("assistant" as const);
    const rawMarkdown = streaming
      ? (state.streamingMarkdown ?? "")
      : getMessageMarkdown(message);
    const displayedError =
      message.error && message.errorCode === "INSUFFICIENT_CREDITS"
        ? getInsufficientCreditsDisplayMessageFor(viewSource)
        : message.error;
    return [
      {
        id: message.id,
        role,
        content: message.content,
        text:
          !streaming &&
          role === "assistant" &&
          shouldSuppressErrorBodyMarkdown({
            text: rawMarkdown,
            error: message.error,
            displayedError,
          })
            ? ""
            : rawMarkdown,
      },
    ];
  });
};
