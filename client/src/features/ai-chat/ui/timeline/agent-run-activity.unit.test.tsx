// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type {
  AgentRunEvent,
  AgentRunEventType,
} from "@app/common/features/agent-runs/types";
import {
  applyAgentRunEvent,
  createInitialAgentChatState,
  type AgentChatState,
} from "../../utils/agent-chat-state";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { lazyMarkdownContent } from "@/features/core/live/ui/lazy-ui-modules";
import { AgentRunActivity } from "./agent-run-activity";

// The chat view loads the markdown text with itself.
beforeAll(async () => {
  await lazyMarkdownContent.load();
});
afterEach(cleanup);

const STARTED_AT = Date.parse("2026-12-22T09:00:00.000Z");

/** Applies the events of one run, one second apart. */
function runState(
  events: [AgentRunEventType, Record<string, unknown>][],
): AgentChatState {
  return events
    .map(([eventType, payload], index): AgentRunEvent => ({
      id: `event-${index + 1}`,
      agentRunId: "run-1",
      userId: "user-1",
      eventIndex: index + 1,
      eventType,
      payload,
      createdAt: new Date(STARTED_AT + index * 1000).toISOString(),
    }))
    .reduce(applyAgentRunEvent, createInitialAgentChatState());
}

function renderActivity(
  agentChat: AgentChatState,
  options: { isStreaming?: boolean; nowMs?: number } = {},
) {
  renderInApp(
    <AgentRunActivity
      agentChat={agentChat}
      activityNowMs={options.nowMs ?? STARTED_AT}
      isStreaming={options.isStreaming ?? false}
      hasAnswerText={false}
      isHistoryExpanded
      expandedSectionIds={{ "event-1": true }}
      optimisticReadContentIds={[]}
      isTranscribingPostVideo={false}
      approvalActionSelections={{}}
      decidingApprovalIds={{}}
      onApprove={() => {}}
      onReject={() => {}}
      onToggleAction={() => {}}
      onToggleHistory={() => {}}
      onToggleSection={() => {}}
    />,
  );
  const activity = screen.getByTestId("agent-chat-activity");
  return {
    text: activity.textContent,
    stages: [...activity.querySelectorAll("[aria-label]")].map((element) =>
      element.getAttribute("aria-label"),
    ),
  };
}

describe("AgentRunActivity", () => {
  it.each([
    ["mcp__memex__read", "tags.search", "Search Tags"],
    // The provider's own file tool also takes a path.
    ["Read", "notes.txt", "Read"],
  ])("names a %s call with the path %s", (toolName, path, name) => {
    const { stages } = renderActivity(
      runState([
        [
          "tool_call_started",
          { toolCallId: "call-1", toolName, input: { path, input: {} } },
        ],
        ["tool_call_completed", { toolCallId: "call-1" }],
      ]),
    );

    expect(stages).toEqual([expect.stringMatching(new RegExp(`^${name}`))]);
  });

  it("names a finished tool call after its action and shows two inputs", () => {
    const { stages } = renderActivity(
      runState([
        [
          "tool_call_started",
          {
            toolCallId: "call-1",
            toolName: "execute_action",
            actionTitle: "Execute action",
            input: {
              actionId: "tags.create_tag",
              input: {
                limit: 5,
                tagName: "  Machine   learning ",
                name: "ML",
              },
            },
          },
        ],
        ["tool_call_completed", { toolCallId: "call-1" }],
      ]),
    );

    expect(stages).toEqual([
      "Create Tag Tags, tags.create_tag · tagName: Machine learning · name: ML: Done",
    ]);
  });

  it("matches each result to its own call and shows a failure", () => {
    const { stages } = renderActivity(
      runState([
        [
          "tool_call_started",
          { toolCallId: "a", toolName: "search", input: { query: "x" } },
        ],
        [
          "tool_call_started",
          {
            toolCallId: "b",
            toolName: "get_content_entities",
            input: { queries: ["one", "two", "three"] },
          },
        ],
        ["tool_call_completed", { toolCallId: "b", ok: false }],
        ["tool_call_completed", { toolCallId: "a" }],
      ]),
    );

    expect(stages).toEqual([
      "Search, search · query: x: Done",
      "Get Content Entities, get_content_entities · queries: one, two, …: Failed",
    ]);
  });

  it("shows the running tool call and the time since the run started", () => {
    const { stages, text } = renderActivity(
      runState([
        ["status", { status: "running" }],
        ["tool_call_started", { toolCallId: "a", toolName: "search" }],
      ]),
      { isStreaming: true, nowMs: STARTED_AT + 83_000 },
    );

    expect(stages).toEqual(["Search, search: Running"]);
    expect(text).toContain("Working for 1m 23s");
  });

  it("measures a finished run from its first to its completed event", () => {
    const { text } = renderActivity(
      runState([
        ["tool_call_started", { toolCallId: "a", toolName: "search" }],
        ["tool_call_completed", { toolCallId: "a" }],
        ["completed", {}],
      ]),
      { nowMs: STARTED_AT + 600_000 },
    );

    expect(text).toContain("Worked for 2s");
  });

  it("puts progress text under the tool call that had started by then", () => {
    const { text, stages } = renderActivity(
      runState([
        [
          "tool_call_started",
          { toolCallId: "a", toolName: "search", toolActivityVersion: 1 },
        ],
        ["tool_call_completed", { toolCallId: "a" }],
        [
          "tool_call_started",
          { toolCallId: "b", toolName: "read", toolActivityVersion: 3 },
        ],
        [
          "message_delta",
          { text: "Looked at 12 pages", toolActivityVersion: 2 },
        ],
        ["tool_call_completed", { toolCallId: "b" }],
      ]),
    );

    expect(stages).toEqual(["Search, search: Done", "Read, read: Done"]);
    // Only the first call is expanded, so its text shows.
    expect(text).toContain("Looked at 12 pages");
  });
});
