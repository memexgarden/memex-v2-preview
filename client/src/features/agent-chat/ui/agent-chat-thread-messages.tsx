import type { ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import { AgentChatSendMessageError } from "./agent-chat-thread-notices";
import { AgentChatTimelineRow } from "./agent-chat-timeline-row";
import { buildAgentChatTimelineRows } from "./agent-chat-timeline-rows";
import type { AgentChatViewModel } from "./agent-chat-view-model";
import type { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import { QueuedFollowUps } from "./queued-follow-ups";
import { loadThreadTimeline } from "./timeline/thread-timeline-loader";

// Only a running thread renders the timeline, so the empty composer does not
// load its code.
const ThreadTimeline = lazySurface(loadThreadTimeline);

/**
 * The thread's timeline with the draft composer below it, or floating over
 * its end when the timeline has rows.
 */
export const AgentChatThreadMessages = ({
  viewProps: props,
  state,
  logic,
  viewSource,
  viewModel,
  externalReferenceCounters,
  isInExternalTopBar,
  hasComposerSlot,
  shouldOverlayThreadComposer,
  renderUserComposer,
}: {
  viewProps: AgentChatViewProps;
  state: Readonly<AIChatState>;
  logic: AIChatLogic;
  viewSource: AIChatViewSourceSnapshot;
  viewModel: AgentChatViewModel;
  externalReferenceCounters: Record<string, number>;
  isInExternalTopBar: boolean;
  hasComposerSlot: boolean;
  shouldOverlayThreadComposer: boolean;
  renderUserComposer: (
    msg: AIChatState["messages"][number],
    index: number,
    isActiveDraftMessage: boolean,
  ) => ReactNode;
}) => {
  const {
    hasThreadTimelineRows,
    instantExecuteDraft,
    isAIChatReadOnly,
    isSidebarDisplay,
    shouldInsetThreadTimeline,
    threadTopInsetClassName,
    activeDraftMessage,
    lastMessageIndex,
    hasSendMessageError,
  } = viewModel;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {/* The draft alone has no rows,
                                            so an empty thread keeps the
                                            list's space without the list. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {hasThreadTimelineRows ? (
          <ThreadTimeline
            key={state.threadTimelineKey}
            threadLoadState={state.threadLoadState}
            findButtonHost={
              isInExternalTopBar ? props.externalTopBarActionsHost : undefined
            }
            rows={buildAgentChatTimelineRows({
              state,
              logic,
              viewSource,
              viewModel,
            })}
            targetMessageId={state.targetMessageId}
            disableAutoScroll={props.disableAutoScroll}
            footer={
              <QueuedFollowUps
                messages={state.queuedFollowUpMessages}
                canSteer={state.isStreaming && state.activeRunSupportsSteering}
                steeringMessageId={state.steeringQueuedFollowUpId}
                editingMessageId={state.editingQueuedFollowUpId}
                showAll={state.showAllQueuedFollowUps}
                className={isSidebarDisplay ? "px-1.5 sm:px-3" : undefined}
                onToggleShowAll={() =>
                  logic.followUpQueue.toggleShowAllQueuedFollowUps()
                }
                onSteer={(messageId) =>
                  void logic.followUpQueue
                    .steerQueuedFollowUpMessage(messageId)
                    .catch((error) =>
                      logic.followUpQueue.handleQueuedFollowUpSteeringError(
                        error,
                      ),
                    )
                }
                onEdit={(messageId) =>
                  logic.followUpQueue.beginQueuedFollowUpEdit(messageId)
                }
                onCancelEdit={() =>
                  logic.followUpQueue.cancelQueuedFollowUpEdit()
                }
                onRemove={(messageId) =>
                  logic.followUpQueue.removeQueuedFollowUpMessage(messageId)
                }
                onDrop={(event, targetId) =>
                  logic.followUpQueue.dropQueuedFollowUp(event, targetId)
                }
              />
            }
            bottomInset={
              shouldOverlayThreadComposer
                ? state.threadComposerOverlayHeight
                : 0
            }
            canQuote={!isAIChatReadOnly && state.threadId != null}
            onQuote={(messageId, text) =>
              logic.quoteAssistantMessage(messageId, text)
            }
            onScrolledChange={props.onMainContentScrolledChange}
            topInsetClassName={
              shouldInsetThreadTimeline ? threadTopInsetClassName : undefined
            }
            renderRow={(row, _rowIndex, findQuery, parts) => (
              <AgentChatTimelineRow
                row={row}
                findQuery={findQuery}
                parts={parts}
                viewProps={props}
                state={state}
                logic={logic}
                viewSource={viewSource}
                viewModel={viewModel}
                externalReferenceCounters={externalReferenceCounters}
                renderUserComposer={renderUserComposer}
              />
            )}
          />
        ) : null}
      </div>
      {activeDraftMessage ? (
        <div
          ref={
            shouldOverlayThreadComposer
              ? logic.setThreadComposerOverlayElement
              : undefined
          }
          className={cn(
            "px-3 pt-2 pb-3 sm:px-6",
            isSidebarDisplay && "px-1.5 sm:px-3",
            // As in T3 Code, the composer floats over the end of the timeline.
            shouldOverlayThreadComposer
              ? "pointer-events-none absolute inset-x-0 bottom-0 z-20"
              : "shrink-0",
          )}
        >
          <div
            className={cn(
              "pointer-events-auto flex flex-col gap-2",
              instantExecuteDraft != null && "hidden",
            )}
          >
            {!hasComposerSlot &&
              hasSendMessageError &&
              (shouldOverlayThreadComposer ? (
                <div className="rounded-xl bg-background">
                  <AgentChatSendMessageError
                    message={state.sendMessageError}
                    onDismiss={logic.dismissSendMessageError}
                  />
                </div>
              ) : (
                <AgentChatSendMessageError
                  message={state.sendMessageError}
                  onDismiss={logic.dismissSendMessageError}
                />
              ))}
            {!hasComposerSlot &&
              renderUserComposer(activeDraftMessage, lastMessageIndex, true)}
          </div>
        </div>
      ) : null}
    </div>
  );
};
