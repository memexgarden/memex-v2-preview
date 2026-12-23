import type { ReactNode } from "react";
import { MemexEditor } from "@/features/core/live/ui/ui-capabilities";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import { AgentChatMessageActions } from "./agent-chat-message-actions";
import { AgentChatMessageErrorAlert } from "./agent-chat-message-error-alert";
import { AgentChatReasoningAccordion } from "./agent-chat-reasoning-accordion";
import type { AgentChatViewModel } from "./agent-chat-view-model";
import type { AIChatLogic } from "./ai-chat-logic";
import { getAgentChatState } from "../utils/agent-chat-state";
import type {
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import { shouldSuppressErrorBodyMarkdown } from "./message-display";
import { SteeredMessagesList } from "./steered-messages-list";
import {
  TimelineMessageContent,
  TimelineMessageRow,
} from "./timeline/message-row";
import type { ThreadTimelineParts } from "./timeline/thread-timeline";
import type { TimelineRow } from "./timeline/timeline-logic";
import { getInsufficientCreditsDisplayMessageFor } from "../utils/ai-chat-model-access";

/** One row of the thread timeline: a sent message with its run activity. */
export const AgentChatTimelineRow = ({
  row,
  findQuery,
  parts,
  viewProps,
  state,
  logic,
  viewSource,
  viewModel,
  externalReferenceCounters,
  renderUserComposer,
}: {
  row: TimelineRow;
  findQuery: string;
  parts: ThreadTimelineParts;
  viewProps: AgentChatViewProps;
  state: Readonly<AIChatState>;
  logic: AIChatLogic;
  viewSource: AIChatViewSourceSnapshot;
  viewModel: AgentChatViewModel;
  externalReferenceCounters: Record<string, number>;
  renderUserComposer: (
    msg: AIChatState["messages"][number],
    index: number,
    isActiveDraftMessage: boolean,
  ) => ReactNode;
}) => {
  const {
    instantExecuteDraft,
    instantExecuteAssistantRowId,
    instantExecuteReadContentIds,
    optimisticReadContentIds,
    isStreamingMessage,
    latestCompletedAssistantMessageId,
    isSidebarDisplay,
    isAIChatReadOnly,
    isAnonymousAuthBlocked,
  } = viewModel;
  // The rows of an instant execute stand for the
  // messages its send is about to add.
  const isInstantExecuteRow =
    instantExecuteDraft != null &&
    (row.id === instantExecuteDraft.id ||
      row.id === instantExecuteAssistantRowId);
  const index = isInstantExecuteRow
    ? -1
    : state.messages.findIndex((message) => message.id === row.id);
  const msg: (typeof state.messages)[number] | undefined = isInstantExecuteRow
    ? {
        id: row.id,
        content: row.content,
      }
    : state.messages[index];
  if (!msg) return null;
  const isUser = row.role === "user";
  const streaming =
    (isInstantExecuteRow && !isUser) ||
    (isStreamingMessage && index === state.messages.length - 2);
  const reasoning = streaming
    ? state.streamingReasoning
    : state.reasoningByMessageId[String(msg.id)];
  const reasoningKey = "reasoning:" + msg.id;
  const note = state.responseNotesByMessageId[String(msg.id)];
  const showActivity =
    streaming ||
    (!isStreamingMessage && msg.id === latestCompletedAssistantMessageId);
  const displayedError =
    msg.error && msg.errorCode === "INSUFFICIENT_CREDITS"
      ? getInsufficientCreditsDisplayMessageFor(viewSource)
      : msg.error;
  const hideAssistantBody =
    !isUser &&
    !streaming &&
    shouldSuppressErrorBodyMarkdown({
      text: row.text,
      error: msg.error,
      displayedError,
    });
  return (
    <TimelineMessageRow
      id={`message-${msg.id}`}
      align={isUser ? "end" : "start"}
      className={cn(
        isSidebarDisplay && "px-1.5 sm:px-3",
        isUser && "pb-0",
        !isUser && (showActivity || index > 0) && "pt-1",
      )}
      data-message-role={row.role}
      data-assistant-response-state={
        isUser
          ? undefined
          : msg.error
            ? "error"
            : streaming
              ? "streaming"
              : "complete"
      }
    >
      <TimelineMessageContent>
        {isUser &&
        !isInstantExecuteRow &&
        state.editModes[String(msg.id)] === "edit" &&
        !isAIChatReadOnly ? (
          renderUserComposer(msg, index, false)
        ) : (
          <div
            className={cn(
              "min-w-0",
              isUser &&
                "ml-auto w-fit max-w-4/5 rounded-2xl bg-muted px-3 py-2 text-sm leading-relaxed",
            )}
          >
            {!isUser && showActivity ? (
              <parts.AgentRunActivity
                agentChat={getAgentChatState(state)}
                activityNowMs={state.agentActivityNowMs}
                isStreaming={streaming}
                hasAnswerText={row.text.trim().length > 0}
                isHistoryExpanded={state.isAgentActivityHistoryExpanded}
                expandedSectionIds={state.expandedAgentActivitySectionIds}
                optimisticReadContentIds={
                  isInstantExecuteRow
                    ? instantExecuteReadContentIds
                    : streaming
                      ? optimisticReadContentIds
                      : []
                }
                isTranscribingPostVideo={
                  streaming && state.transcribingPostVideoPreparationId != null
                }
                approvalActionSelections={state.approvalActionSelections}
                decidingApprovalIds={state.decidingApprovalIds}
                onApprove={(approval) =>
                  void logic.approveSelectedAgentActions(approval)
                }
                onReject={(approval) =>
                  void logic.rejectAgentApproval(approval)
                }
                onToggleAction={logic.toggleAgentApprovalAction}
                onToggleHistory={logic.toggleAgentActivityHistory}
                onToggleSection={logic.toggleAgentActivitySection}
              />
            ) : null}
            {reasoning ? (
              <AgentChatReasoningAccordion
                reasoning={reasoning}
                reasoningKey={reasoningKey}
                isExpanded={Boolean(
                  state.expandedAgentActivitySectionIds[reasoningKey],
                )}
                streaming={streaming}
                counters={externalReferenceCounters}
                ChatMarkdown={parts.ChatMarkdown}
                onToggle={() => logic.toggleAgentActivitySection(reasoningKey)}
              />
            ) : null}
            {msg.error ? (
              <AgentChatMessageErrorAlert
                displayedError={displayedError}
                errorCode={msg.errorCode}
                isAIChatReadOnly={isAIChatReadOnly}
                logic={logic}
                viewSource={viewSource}
              />
            ) : null}
            {!isUser ? (
              <SteeredMessagesList
                messages={
                  state.steeredMessagesByMessageId[String(msg.id)] ?? []
                }
              />
            ) : null}
            {hideAssistantBody ? null : (
              <div data-chat-message-body="">
                {isUser ? (
                  <MemexEditor
                    key={isInstantExecuteRow ? "instant-execute" : "sent"}
                    editorId={
                      isInstantExecuteRow
                        ? `instant-execute-preview-${msg.id}`
                        : logic.getEditorCacheId(String(msg.id))
                    }
                    content={msg.content}
                    type="user"
                    editable={false}
                    context="agent-chat"
                    externalReferenceCounters={externalReferenceCounters}
                    highlightQuery={findQuery}
                    onConfirm={() => {}}
                    onCancel={() => {}}
                  />
                ) : (
                  <parts.ChatMarkdown
                    text={row.text}
                    content={msg.content}
                    counters={externalReferenceCounters}
                    findQuery={findQuery}
                    streaming={streaming}
                    citationSource={!streaming ? msg.id : undefined}
                  />
                )}
              </div>
            )}
          </div>
        )}
        {!streaming && !msg.error ? (
          <AgentChatMessageActions
            msg={msg}
            isUser={isUser}
            isAIChatReadOnly={isAIChatReadOnly}
            isEditing={state.editModes[String(msg.id)] === "edit"}
            note={note}
            logic={logic}
          />
        ) : null}
        {!isUser &&
        isAnonymousAuthBlocked &&
        viewProps.readOnly !== true &&
        msg.id === latestCompletedAssistantMessageId ? (
          <Alert role="status" className="mt-2">
            <AlertTitle>Search &amp; share your summaries.</AlertTitle>
            <AlertDescription>For free, forever.</AlertDescription>
            <AlertAction>
              <Button
                onClick={() => window.location.assign(getMemexUrl("/auth"))}
              >
                Sign up
              </Button>
            </AlertAction>
          </Alert>
        ) : null}
      </TimelineMessageContent>
    </TimelineMessageRow>
  );
};
