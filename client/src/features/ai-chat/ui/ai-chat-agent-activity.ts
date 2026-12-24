import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SteeredMessage } from "./steered-messages";
import { withLocalReferenceDisplayTitleFallback } from "@/features/core/utils/reference-display-title";
import {
  applyAgentRunStreamMessage,
  getAgentChatState,
  type AgentChatState,
} from "../utils/agent-chat-state";
import type {
  AgentRunApproval,
  AgentRunEvent,
  AgentRunStreamMessage,
} from "@app/common/features/agent-runs/types";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { cacheContentEntities } from "./ai-chat-references";

export type AIChatAgentActivityContext = Pick<
  AIChatOperationContext,
  "getState" | "setState"
>;

type AgentApprovalContext = Pick<
  AIChatOperationContext,
  "deps" | "fields" | "getSignal" | "getState" | "setState"
>;

export function toggleAgentActivityHistory(
  ctx: AIChatAgentActivityContext,
): void {
  ctx.setState({
    isAgentActivityHistoryExpanded:
      !ctx.getState().isAgentActivityHistoryExpanded,
  });
}

export function toggleAgentActivitySection(
  ctx: AIChatAgentActivityContext,
  sectionId: string,
): void {
  ctx.setState({
    expandedAgentActivitySectionIds: {
      ...ctx.getState().expandedAgentActivitySectionIds,
      [sectionId]: !ctx.getState().expandedAgentActivitySectionIds[sectionId],
    },
  });
}

function isAgentActivityRunning(
  ctx: Pick<AIChatOperationContext, "getState">,
  agentChat: AgentChatState,
  isStreaming: boolean = ctx.getState().isStreaming,
): boolean {
  return (
    isStreaming ||
    agentChat.connectionStatus === "starting" ||
    agentChat.connectionStatus === "streaming" ||
    agentChat.connectionStatus === "reconnecting"
  );
}

export function syncAgentActivityClock(
  ctx: Pick<
    AIChatOperationContext,
    "fields" | "getSignal" | "getState" | "setState"
  >,
  agentChat: AgentChatState,
  isStreaming: boolean = ctx.getState().isStreaming,
): void {
  if (ctx.getSignal().aborted) return;
  const isRunning = isAgentActivityRunning(ctx, agentChat, isStreaming);

  if (!isRunning) {
    if (ctx.fields.agentActivityClock != null) {
      cancelAnimationFrame(ctx.fields.agentActivityClock);
      ctx.fields.agentActivityClock = null;
    }
    return;
  }

  if (ctx.fields.agentActivityClock != null) {
    return;
  }

  ctx.fields.agentActivityClock = requestAnimationFrame(() => {
    ctx.fields.agentActivityClock = null;
    if (
      !isAgentActivityRunning(ctx, ctx.getState(), ctx.getState().isStreaming)
    ) {
      return;
    }

    const nowMs = Date.now();
    if (
      Math.floor(nowMs / 1000) !==
      Math.floor(ctx.getState().agentActivityNowMs / 1000)
    ) {
      ctx.setState({ agentActivityNowMs: nowMs });
    }
    syncAgentActivityClock(ctx, ctx.getState());
  });
}

export function completeAgentActivity(
  agentChat: AgentChatState,
  nowMs: number,
): AgentChatState {
  if (
    !agentChat.activityStartedAt ||
    agentChat.activityCompletedAt ||
    agentChat.connectionStatus === "waiting_for_input" ||
    agentChat.connectionStatus === "waiting_for_approval" ||
    agentChat.connectionStatus === "waiting_for_billing"
  ) {
    return agentChat;
  }

  return {
    ...agentChat,
    activityCompletedAt: new Date(nowMs).toISOString(),
  };
}

export function approveSelectedAgentActions(
  ctx: AgentApprovalContext,
  approval: AgentRunApproval,
): Promise<void> {
  return runBoundaryEffect(
    decideAgentApproval(
      ctx,
      approval,
      getSelectedApprovalActionIds(ctx, approval),
    ),
  );
}

export function rejectAgentApproval(
  ctx: AgentApprovalContext,
  approval: AgentRunApproval,
): Promise<void> {
  return runBoundaryEffect(decideAgentApproval(ctx, approval, []));
}

export function toggleAgentApprovalAction(
  ctx: AIChatAgentActivityContext,
  params: {
    approval: AgentRunApproval;
    actionId: string;
    isSelected: boolean;
  },
): void {
  const selectedActionIds = new Set(
    getSelectedApprovalActionIds(ctx, params.approval),
  );
  if (params.isSelected) {
    selectedActionIds.add(params.actionId);
  } else {
    selectedActionIds.delete(params.actionId);
  }

  ctx.setState({
    approvalActionSelections: {
      ...ctx.getState().approvalActionSelections,
      [params.approval.id]: [...selectedActionIds],
    },
  });
}

export function applyAgentStreamMessage(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getSignal" | "getState" | "setState"
  >,
  message: AgentRunStreamMessage,
): void {
  if (message.heartbeat) {
    return;
  }

  const agentChat = applyAgentRunStreamMessage(
    getAgentChatState(ctx.getState()),
    message,
  );
  const hasStartedNewRun =
    agentChat.run?.id != null && agentChat.run.id !== ctx.getState().run?.id;
  const references = [
    ...(message.referenceContext?.contentEntities ?? []),
    ...(message.event ? getReferenceEntitiesFromAgentEvent(message.event) : []),
  ];
  if (references.length) {
    cacheContentEntities(
      ctx,
      references.map(withLocalReferenceDisplayTitleFallback),
    );
  }

  syncAgentActivityClock(ctx, agentChat);
  ctx.setState({
    ...getAgentChatState(agentChat),
    agentActivityNowMs: Date.now(),
    ...(hasStartedNewRun
      ? {
          isAgentActivityHistoryExpanded: false,
          expandedAgentActivitySectionIds: {},
        }
      : {}),
  });
}

/** The decision has no page signal: it finishes also after the chat closes. */
function decideAgentApproval(
  ctx: AgentApprovalContext,
  approval: AgentRunApproval,
  approvedActionIds: string[],
): Effect.Effect<void> {
  return Effect.suspend(() => {
    if (ctx.getState().decidingApprovalIds[approval.id]) return Effect.void;

    const executionId = ctx.fields.providerApprovalExecutionIds.get(
      approval.id,
    );
    if (!executionId) {
      ctx.setState({
        threadLoadError:
          "This approval is no longer active. Start a new chat to continue.",
      });
      return Effect.void;
    }

    ctx.setState({
      decidingApprovalIds: {
        ...ctx.getState().decidingApprovalIds,
        [approval.id]: true,
      },
    });
    // The user can open another chat or close this one before the answer.
    const isShown = () =>
      !ctx.getSignal().aborted &&
      ctx
        .getState()
        .pendingApprovals.some((pending) => isSameApproval(pending, approval));
    const withoutDecision = () => {
      const { [approval.id]: _decision, ...decidingApprovalIds } =
        ctx.getState().decidingApprovalIds;
      return decidingApprovalIds;
    };

    return Effect.tryPromise({
      try: () =>
        ctx.deps.bgModules.aiExecutions.decideApproval(
          executionId,
          approval.id,
          {
            decision: approvedActionIds.includes(approval.id)
              ? "approved"
              : "rejected",
          },
        ),
      catch: (error) => error,
    }).pipe(
      Effect.match({
        onSuccess: () => {
          ctx.fields.providerApprovalExecutionIds.delete(approval.id);
          if (!isShown()) return;
          const { [approval.id]: _selection, ...approvalActionSelections } =
            ctx.getState().approvalActionSelections;
          ctx.setState({
            approvalActionSelections,
            decidingApprovalIds: withoutDecision(),
            connectionStatus: "streaming",
            pendingApprovals: ctx
              .getState()
              .pendingApprovals.filter(
                (pending) => !isSameApproval(pending, approval),
              ),
          });
        },
        onFailure: (error) => {
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "AI chat approval decision failed",
              errorClass: "red",
            },
          });
          if (!isShown()) return;
          ctx.setState({
            decidingApprovalIds: withoutDecision(),
            threadLoadError:
              error instanceof Error ? error.message : String(error),
          });
        },
      }),
    );
  });
}

function isSameApproval(
  first: AgentRunApproval,
  second: AgentRunApproval,
): boolean {
  return first.id === second.id && first.agentRunId === second.agentRunId;
}

function getSelectedApprovalActionIds(
  ctx: Pick<AIChatOperationContext, "getState">,
  approval: AgentRunApproval,
): string[] {
  const selectedActionIds =
    ctx.getState().approvalActionSelections[approval.id];
  if (selectedActionIds) {
    return selectedActionIds.filter((actionId) =>
      approval.requestedActions.some((action) => action.actionId === actionId),
    );
  }

  return approval.requestedActions.map((action) => action.actionId);
}

function getReferenceEntityFromAgentEvent(
  event: AgentRunEvent,
): ContentEntity | undefined {
  const contentEntity = event.payload.contentEntity;
  return contentEntity != null &&
    typeof contentEntity === "object" &&
    !Array.isArray(contentEntity) &&
    "id" in contentEntity
    ? (contentEntity as ContentEntity)
    : undefined;
}

function getReferenceEntitiesFromAgentEvent(
  event: AgentRunEvent,
): ContentEntity[] {
  const grouped = event.payload.contentEntities;
  if (Array.isArray(grouped)) {
    return grouped.filter(
      (entity): entity is ContentEntity =>
        entity != null &&
        typeof entity === "object" &&
        !Array.isArray(entity) &&
        "id" in entity,
    );
  }
  const reference = getReferenceEntityFromAgentEvent(event);
  return reference ? [reference] : [];
}

/** Shows a steer inside the reply it was sent into, as it streams. */
export function addSteeredMessage(
  ctx: AIChatAgentActivityContext,
  assistantMessageId: string,
  message: SteeredMessage,
): void {
  const steers =
    ctx.getState().steeredMessagesByMessageId[assistantMessageId] ?? [];
  if (steers.some((steer) => steer.id === message.id)) return;
  ctx.setState({
    steeredMessagesByMessageId: {
      ...ctx.getState().steeredMessagesByMessageId,
      [assistantMessageId]: [...steers, message],
    },
  });
}
