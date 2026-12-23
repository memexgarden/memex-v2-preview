import type {
  AgentRunApproval,
  AgentRunArtifact,
  AgentRunEvent,
  AgentRunTextArtifactPayload,
} from "@app/common/features/agent-runs/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type { AgentChatResolvedReference } from "./agent-chat-state";

export function getPayloadString(
  payload: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = payload[key];
  return typeof value === "string" ? value : undefined;
}

function getPayloadBoolean(
  payload: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const value = payload[key];
  return typeof value === "boolean" ? value : undefined;
}

function getPayloadRecord(
  payload: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const value = payload[key];
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function getPayloadContent(
  payload: Record<string, unknown>,
  key: string,
): JSONContent | undefined {
  const value = payload[key];
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as JSONContent)
    : undefined;
}

function getResolvedReferenceFromEvent(
  event: AgentRunEvent,
): AgentChatResolvedReference | undefined {
  if (
    event.eventType !== "reference_resolved" &&
    event.eventType !== "reference_saved"
  ) {
    return undefined;
  }

  const contentEntityId = getPayloadString(event.payload, "contentEntityId");
  if (!contentEntityId) {
    return undefined;
  }

  const contentEntity = getPayloadRecord(event.payload, "contentEntity") as
    ContentEntity | undefined;

  return {
    contentEntityId,
    clientReferenceId: getPayloadString(event.payload, "clientReferenceId"),
    kind: getPayloadString(event.payload, "kind"),
    status: event.eventType === "reference_saved" ? "saved" : "resolved",
    contentEntity,
    isNew: getPayloadBoolean(event.payload, "isNew"),
    eventId: event.id,
  };
}

function getResolvedReferenceLookupEntries(
  reference: AgentChatResolvedReference | undefined,
): Record<string, AgentChatResolvedReference> {
  if (!reference) {
    return {};
  }

  const entries: Record<string, AgentChatResolvedReference> = {
    [reference.contentEntityId]: reference,
  };
  if (reference.clientReferenceId) {
    entries[reference.clientReferenceId] = reference;
  }

  return entries;
}

export function getGroupedResolvedReferenceLookupEntries(
  event: AgentRunEvent,
): Record<string, AgentChatResolvedReference> {
  const grouped = event.payload.contentEntities;
  if (!Array.isArray(grouped)) {
    return getResolvedReferenceLookupEntries(
      getResolvedReferenceFromEvent(event),
    );
  }

  return grouped.reduce<Record<string, AgentChatResolvedReference>>(
    (entries, contentEntity) => {
      if (
        contentEntity == null ||
        typeof contentEntity !== "object" ||
        Array.isArray(contentEntity) ||
        !("id" in contentEntity) ||
        typeof contentEntity.id !== "string"
      ) {
        return entries;
      }
      entries[contentEntity.id] = {
        contentEntityId: contentEntity.id,
        status: "resolved",
        contentEntity: contentEntity as ContentEntity,
        eventId: event.id,
      };
      return entries;
    },
    {},
  );
}

function isJsonContent(value: unknown): value is JSONContent {
  return (
    value != null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

export function getArtifactTextPayload(
  artifact: AgentRunArtifact | undefined,
): AgentRunTextArtifactPayload | undefined {
  if (!artifact) {
    return undefined;
  }

  const payload = artifact.payload;
  if (typeof payload.text !== "string" || !isJsonContent(payload.contentJson)) {
    return undefined;
  }

  return {
    text: payload.text,
    contentJson: payload.contentJson,
  };
}

export function getPendingApproval(
  event: AgentRunEvent,
): AgentRunApproval | undefined {
  const approval = event.payload.approval;
  if (approval && typeof approval === "object" && !Array.isArray(approval)) {
    return approval as AgentRunApproval;
  }

  const approvalId = getPayloadString(event.payload, "approvalId");
  if (!approvalId) return undefined;

  return {
    id: approvalId,
    agentRunId: event.agentRunId,
    userId: event.userId,
    status: "pending",
    requestedActions: Array.isArray(event.payload.actions)
      ? (event.payload.actions as AgentRunApproval["requestedActions"])
      : [],
    approvedActionIds: [],
    rejectedActionIds: [],
    createdAt: event.createdAt,
  };
}

export function getArtifact(
  event: AgentRunEvent,
): AgentRunArtifact | undefined {
  const artifact = event.payload.artifact;
  if (artifact && typeof artifact === "object" && !Array.isArray(artifact)) {
    return artifact as AgentRunArtifact;
  }

  const artifactId = getPayloadString(event.payload, "artifactId");
  if (!artifactId) return undefined;

  return {
    id: artifactId,
    agentRunId: event.agentRunId,
    userId: event.userId,
    payload: event.payload,
    createdAt: event.createdAt,
  };
}
