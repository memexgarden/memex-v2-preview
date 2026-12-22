import type {
  AgentRun,
  AgentRunApproval,
  AgentRunArtifact,
  AgentRunEvent,
  AgentRunStreamMessage,
} from "@app/common/features/agent-runs/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/types/tiptap-json-content";
import {
  getArtifact,
  getArtifactTextPayload,
  getGroupedResolvedReferenceLookupEntries,
  getPayloadContent,
  getPayloadString,
  getPendingApproval,
} from "./agent-run-event-payload";

export type AgentChatConnectionStatus =
  | "idle"
  | "starting"
  | "streaming"
  | "reconnecting"
  | "waiting_for_input"
  | "waiting_for_approval"
  | "waiting_for_billing"
  | "cost_capture_failed"
  | "completed"
  | "error";

export type AgentChatTimelineItem =
  | {
      id: string;
      type: "user_message";
      text: string;
      content?: JSONContent;
      event: AgentRunEvent;
    }
  | {
      id: string;
      type: "assistant_message";
      text: string;
      content: JSONContent;
    }
  | {
      id: string;
      type: "progress";
      event: AgentRunEvent;
    }
  | {
      id: string;
      type: "tool_call";
      event: AgentRunEvent;
    }
  | {
      id: string;
      type: "reference";
      event: AgentRunEvent;
    }
  | {
      id: string;
      type: "approval";
      event: AgentRunEvent;
    }
  | {
      id: string;
      type: "artifact";
      event: AgentRunEvent;
    }
  | {
      id: string;
      type: "status";
      event: AgentRunEvent;
    }
  | {
      id: string;
      type: "error";
      event: AgentRunEvent;
    };

export interface AgentChatState {
  run?: AgentRun;
  /** Local send time, retained while the runtime creates the authoritative run. */
  activityStartedAt?: string;
  /** Local completion time for the active view; persisted runtime time is used after reload. */
  activityCompletedAt?: string;
  connectionStatus: AgentChatConnectionStatus;
  events: AgentRunEvent[];
  timeline: AgentChatTimelineItem[];
  assistantText: string;
  assistantTextByRunId: Record<string, string>;
  seenEventIds: Record<string, boolean>;
  lastEventIndexByRunId: Record<string, number>;
  lastEventIndex: number;
  sessionStreamCursor?: string;
  pendingApprovals: AgentRunApproval[];
  artifacts: AgentRunArtifact[];
  resolvedReferencesById: Record<string, AgentChatResolvedReference>;
  error?: string;
}

export interface AgentChatResolvedReference {
  contentEntityId: string;
  clientReferenceId?: string;
  kind?: string;
  status: "resolved" | "saved";
  contentEntity?: ContentEntity;
  isNew?: boolean;
  eventId: string;
}

export function createInitialAgentChatState(): AgentChatState {
  return {
    connectionStatus: "idle",
    events: [],
    timeline: [],
    assistantText: "",
    assistantTextByRunId: {},
    seenEventIds: {},
    lastEventIndexByRunId: {},
    lastEventIndex: 0,
    sessionStreamCursor: undefined,
    pendingApprovals: [],
    artifacts: [],
    resolvedReferencesById: {},
  };
}

export function getAgentChatState(
  state: Readonly<AgentChatState>,
): AgentChatState {
  return {
    run: state.run,
    activityStartedAt: state.activityStartedAt,
    activityCompletedAt: state.activityCompletedAt,
    connectionStatus: state.connectionStatus,
    events: state.events,
    timeline: state.timeline,
    assistantText: state.assistantText,
    assistantTextByRunId: state.assistantTextByRunId,
    seenEventIds: state.seenEventIds,
    lastEventIndexByRunId: state.lastEventIndexByRunId,
    lastEventIndex: state.lastEventIndex,
    sessionStreamCursor: state.sessionStreamCursor,
    pendingApprovals: state.pendingApprovals,
    artifacts: state.artifacts,
    resolvedReferencesById: state.resolvedReferencesById,
    error: state.error,
  };
}

/**
 * The agent chat state after a send fails. A send that failed before its
 * run started leaves the status at 'starting', which keeps the activity row
 * "Working", so the status changes to 'error'.
 */
export function getFailedSendAgentChatState(
  state: Readonly<AgentChatState>,
): AgentChatState {
  return state.connectionStatus === "starting" && state.run == null
    ? { ...getAgentChatState(state), connectionStatus: "error" }
    : getAgentChatState(state);
}

export function isAgentChatAcceptingPrompt(
  status: AgentChatConnectionStatus,
  pendingApprovals: AgentRunApproval[],
): boolean {
  return (
    pendingApprovals.length === 0 &&
    status !== "starting" &&
    status !== "streaming" &&
    status !== "reconnecting" &&
    status !== "waiting_for_approval" &&
    status !== "waiting_for_billing" &&
    status !== "cost_capture_failed"
  );
}

function getLaterIsoTimestamp(
  left: string | undefined,
  right: string | undefined,
): string | undefined {
  if (!left) return right;
  if (!right) return left;
  return Date.parse(right) > Date.parse(left) ? right : left;
}

function getRunCursor(run: AgentRun): string {
  return run.updatedAt || run.createdAt;
}

function isRunAtOrAfterCurrent(
  currentRun: AgentRun | undefined,
  nextRun: AgentRun,
): boolean {
  if (!currentRun) {
    return true;
  }

  return (
    Date.parse(getRunCursor(nextRun)) >= Date.parse(getRunCursor(currentRun))
  );
}

function isCurrentRunEvent(
  state: AgentChatState,
  event: AgentRunEvent,
): boolean {
  return !state.run || state.run.id === event.agentRunId;
}

function createTextContent(text: string): JSONContent {
  const paragraphs = text.split(/\n{2,}/).map((paragraph) => paragraph.trim());
  return {
    type: "doc",
    content: paragraphs.filter(Boolean).map((paragraph) => ({
      type: "paragraph",
      content: [
        {
          type: "text",
          text: paragraph,
        },
      ],
    })),
  };
}

function getProgressTextForRun(state: AgentChatState, runId: string): string {
  return state.events
    .filter(
      (event) =>
        event.agentRunId === runId &&
        event.eventType === "message_delta" &&
        event.payload.kind !== "response" &&
        event.payload.kind !== "response_reset",
    )
    .map((event) => getPayloadString(event.payload, "text") ?? "")
    .join("");
}

function getFinalArtifactText(params: {
  text: string;
  progressText: string;
}): string {
  const finalText =
    params.progressText && params.text.startsWith(params.progressText)
      ? params.text.slice(params.progressText.length).trimStart()
      : "";

  return finalText || params.text;
}

function getConnectionStatusFromRunStatus(
  status: unknown,
): AgentChatConnectionStatus | undefined {
  switch (status) {
    case "queued":
      return "starting";
    case "running":
      return "streaming";
    case "waiting_for_input":
      return "waiting_for_input";
    case "waiting_for_approval":
      return "waiting_for_approval";
    case "waiting_for_billing":
      return "waiting_for_billing";
    case "cost_capture_failed":
      return "cost_capture_failed";
    case "completed":
      return "completed";
    case "failed":
    case "cancelled":
      return "error";
    default:
      return undefined;
  }
}

function appendTimelineItem(
  state: AgentChatState,
  item: AgentChatTimelineItem,
): AgentChatState {
  return {
    ...state,
    timeline: [...state.timeline, item],
  };
}

function replaceAssistantMessageForRun(
  state: AgentChatState,
  runId: string,
  text: string,
  options: {
    content?: JSONContent;
  } = {},
): AgentChatState {
  const itemId = `assistant-message:${runId}`;
  const existingIndex = state.timeline.findIndex((item) => item.id === itemId);
  const assistantItem: AgentChatTimelineItem = {
    id: itemId,
    type: "assistant_message",
    text,
    content: options.content ?? createTextContent(text),
  };

  if (existingIndex < 0) {
    return {
      ...state,
      timeline: [...state.timeline, assistantItem],
    };
  }

  return {
    ...state,
    timeline: state.timeline.map((item, index) =>
      index === existingIndex ? assistantItem : item,
    ),
  };
}

function hasPendingApproval(
  state: AgentChatState,
  approval: AgentRunApproval | undefined,
): boolean {
  return (
    approval != null &&
    state.pendingApprovals.some(
      (pendingApproval) => pendingApproval.id === approval.id,
    )
  );
}

function hasArtifact(
  state: AgentChatState,
  artifact: AgentRunArtifact | undefined,
): boolean {
  return (
    artifact != null &&
    state.artifacts.some((existing) => existing.id === artifact.id)
  );
}

function isReplayOnlyEvent(event: AgentRunEvent): boolean {
  return (
    event.id.startsWith("snapshot-") || event.id.startsWith("session-replay-")
  );
}

export function applyAgentRunEvent(
  state: AgentChatState,
  event: AgentRunEvent,
): AgentChatState {
  if (state.seenEventIds[event.id]) {
    return state;
  }

  const shouldAdvanceEventCursor = !isReplayOnlyEvent(event);
  let next: AgentChatState = {
    ...state,
    events: [...state.events, event],
    seenEventIds: {
      ...state.seenEventIds,
      [event.id]: true,
    },
    lastEventIndex: shouldAdvanceEventCursor
      ? event.eventIndex
      : state.lastEventIndex,
    lastEventIndexByRunId: shouldAdvanceEventCursor
      ? {
          ...state.lastEventIndexByRunId,
          [event.agentRunId]: event.eventIndex,
        }
      : state.lastEventIndexByRunId,
    sessionStreamCursor: shouldAdvanceEventCursor
      ? getLaterIsoTimestamp(state.sessionStreamCursor, event.createdAt)
      : state.sessionStreamCursor,
  };

  switch (event.eventType) {
    case "activity":
      return next;
    case "user_message":
      return appendTimelineItem(next, {
        id: event.id,
        type: "user_message",
        text: getPayloadString(event.payload, "text") ?? "",
        content: getPayloadContent(event.payload, "editorContentJson"),
        event,
      });
    case "message_delta":
      if (
        event.payload.kind === "response" ||
        event.payload.kind === "response_reset"
      ) {
        return next;
      }
      return appendTimelineItem(next, {
        id: event.id,
        type: "progress",
        event,
      });
    case "tool_call_started":
    case "tool_call_completed":
      return appendTimelineItem(next, {
        id: event.id,
        type: "tool_call",
        event,
      });
    case "reference_resolved":
    case "reference_saved": {
      return appendTimelineItem(
        {
          ...next,
          resolvedReferencesById: {
            ...next.resolvedReferencesById,
            ...getGroupedResolvedReferenceLookupEntries(event),
          },
        },
        {
          id: event.id,
          type: "reference",
          event,
        },
      );
    }
    case "input_requested": {
      const question =
        getPayloadString(event.payload, "question") ??
        "Could you clarify what you want extracted?";
      return replaceAssistantMessageForRun(
        {
          ...next,
          ...(isCurrentRunEvent(next, event)
            ? { connectionStatus: "waiting_for_input" }
            : {}),
        },
        event.agentRunId,
        question,
      );
    }
    case "approval_requested": {
      const approval = getPendingApproval(event);
      if (hasPendingApproval(next, approval)) {
        return next;
      }
      const shouldUpdateConnectionStatus = isCurrentRunEvent(next, event);
      return appendTimelineItem(
        {
          ...next,
          ...(shouldUpdateConnectionStatus
            ? { connectionStatus: "waiting_for_approval" }
            : {}),
          pendingApprovals: approval
            ? [...next.pendingApprovals, approval]
            : next.pendingApprovals,
        },
        {
          id: event.id,
          type: "approval",
          event,
        },
      );
    }
    case "approval_decision": {
      const pendingApprovals = next.pendingApprovals.filter(
        (approval) =>
          approval.id !== getPayloadString(event.payload, "approvalId"),
      );
      return appendTimelineItem(
        {
          ...next,
          ...(isCurrentRunEvent(next, event)
            ? {
                connectionStatus:
                  pendingApprovals.length > 0
                    ? "waiting_for_approval"
                    : "reconnecting",
              }
            : {}),
          pendingApprovals,
        },
        {
          id: event.id,
          type: "approval",
          event,
        },
      );
    }
    case "artifact_created": {
      const artifact = getArtifact(event);
      const artifactAlreadyStored = hasArtifact(next, artifact);
      const rawArtifactTextPayload = getArtifactTextPayload(artifact);
      const progressText = getProgressTextForRun(next, event.agentRunId);
      const artifactText = rawArtifactTextPayload
        ? getFinalArtifactText({
            text: rawArtifactTextPayload.text,
            progressText,
          })
        : undefined;
      const artifactTextPayload =
        rawArtifactTextPayload && artifactText != null
          ? {
              ...rawArtifactTextPayload,
              text: artifactText,
              ...(artifactText !== rawArtifactTextPayload.text
                ? { contentJson: createTextContent(artifactText) }
                : {}),
            }
          : undefined;
      next = {
        ...next,
        artifacts:
          artifact && !artifactAlreadyStored
            ? [...next.artifacts, artifact]
            : next.artifacts,
      };
      if (artifactTextPayload) {
        next = replaceAssistantMessageForRun(
          next,
          event.agentRunId,
          artifactTextPayload.text,
          {
            content: artifactTextPayload.contentJson,
          },
        );
      }
      if (artifactAlreadyStored) {
        return next;
      }
      return appendTimelineItem(next, {
        id: event.id,
        type: "artifact",
        event,
      });
    }
    case "completed":
      return appendTimelineItem(
        {
          ...next,
          ...(isCurrentRunEvent(next, event)
            ? { connectionStatus: "completed" }
            : {}),
        },
        {
          id: event.id,
          type: "status",
          event,
        },
      );
    case "error":
      return appendTimelineItem(
        {
          ...next,
          ...(isCurrentRunEvent(next, event)
            ? {
                connectionStatus: "error",
                error:
                  getPayloadString(event.payload, "message") ??
                  "Agent run failed",
              }
            : {}),
        },
        {
          id: event.id,
          type: "error",
          event,
        },
      );
    case "status": {
      const connectionStatus = getConnectionStatusFromRunStatus(
        event.payload.status,
      );
      return appendTimelineItem(
        {
          ...next,
          ...(connectionStatus && isCurrentRunEvent(next, event)
            ? { connectionStatus }
            : {}),
        },
        {
          id: event.id,
          type: "status",
          event,
        },
      );
    }
    default:
      return appendTimelineItem(next, {
        id: event.id,
        type: "status",
        event,
      });
  }
}

export function applyAgentRunStreamMessage(
  state: AgentChatState,
  message: AgentRunStreamMessage,
): AgentChatState {
  if (message.heartbeat) {
    return state;
  }

  const shouldUseRun =
    message.run != null && isRunAtOrAfterCurrent(state.run, message.run);
  let next =
    shouldUseRun && message.run
      ? {
          ...state,
          run: message.run,
          activityStartedAt:
            state.activityStartedAt ??
            message.run.startedAt ??
            message.run.createdAt,
          connectionStatus:
            getConnectionStatusFromRunStatus(message.run.status) ??
            state.connectionStatus,
          sessionStreamCursor: getLaterIsoTimestamp(
            getLaterIsoTimestamp(
              state.sessionStreamCursor,
              message.run.createdAt,
            ),
            message.run.updatedAt,
          ),
        }
      : state;

  if (message.event) {
    next = applyAgentRunEvent(next, message.event);
  }

  if (message.referenceContext) {
    const resolvedReferencesById = {
      ...next.resolvedReferencesById,
    };
    for (const contentEntity of message.referenceContext.contentEntities) {
      resolvedReferencesById[contentEntity.id] = {
        contentEntityId: contentEntity.id,
        status: "resolved",
        contentEntity,
        eventId: `stream:${message.referenceContext.runId}:${contentEntity.id}`,
      };
    }
    next = { ...next, resolvedReferencesById };
  }

  return next;
}
