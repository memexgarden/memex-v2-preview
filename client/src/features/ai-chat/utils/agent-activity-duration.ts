import type { AgentChatState } from "./agent-chat-state";

export function formatAgentActivityDuration(params: {
  run: AgentChatState["run"];
  activityStartedAt: AgentChatState["activityStartedAt"];
  activityCompletedAt: AgentChatState["activityCompletedAt"];
  events: AgentChatState["events"];
  nowMs: number;
  isWorking: boolean;
}): string {
  const runId = params.run?.id ?? params.events.at(-1)?.agentRunId;
  const runEvents = params.events.filter(
    (event) => !runId || event.agentRunId === runId,
  );
  const startedAt =
    params.activityStartedAt ??
    params.run?.startedAt ??
    runEvents.find(
      (event) =>
        event.eventType === "status" && event.payload.status === "running",
    )?.createdAt ??
    runEvents.find((event) => event.eventType === "user_message")?.createdAt ??
    runEvents[0]?.createdAt ??
    params.run?.createdAt;
  const parsedStartMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  const startMs = Number.isNaN(parsedStartMs) ? params.nowMs : parsedStartMs;
  const endMs = params.isWorking
    ? params.nowMs
    : Date.parse(
        params.activityCompletedAt ??
          params.run?.completedAt ??
          runEvents.findLast((event) => event.eventType === "completed")
            ?.createdAt ??
          params.run?.updatedAt ??
          runEvents.at(-1)?.createdAt ??
          params.run?.createdAt ??
          "",
      );
  const elapsedSeconds = Math.max(
    0,
    Math.floor(((Number.isNaN(endMs) ? params.nowMs : endMs) - startMs) / 1000),
  );
  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;

  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
