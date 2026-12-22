import { describe, expect, it } from "vitest";
import type {
  AgentRunEvent,
  AgentRunEventType,
} from "@app/common/features/agent-runs/types";
import { steveJobsDConferenceLocalhostYoutubeEntity as savedPage } from "../ui/test-fixtures/steve-jobs-d-conference-localhost-copy";
import {
  applyAgentRunEvent,
  createInitialAgentChatState,
  getFailedSendAgentChatState,
  type AgentChatState,
} from "./agent-chat-state";

const RUN_ID = "run-6f1c";
const USER_ID = "user-21a0";

let eventIndex = 0;
function makeEvent(
  eventType: AgentRunEventType,
  payload: Record<string, unknown>,
): AgentRunEvent {
  eventIndex += 1;
  return {
    id: `event-${eventIndex}`,
    agentRunId: RUN_ID,
    userId: USER_ID,
    eventIndex,
    eventType,
    payload,
    createdAt: `2026-12-22T09:00:0${eventIndex % 10}.000Z`,
  };
}

function applyAll(events: AgentRunEvent[]): AgentChatState {
  return events.reduce(applyAgentRunEvent, createInitialAgentChatState());
}

describe("applyAgentRunEvent payload handling", () => {
  it("keeps the text and editor content of a user message", () => {
    const content = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
    };
    const state = applyAll([
      makeEvent("user_message", { text: "Hi", editorContentJson: content }),
    ]);

    expect(state.timeline).toMatchObject([
      { type: "user_message", text: "Hi", content },
    ]);
  });

  it("indexes a resolved reference by content and client reference id", () => {
    const event = makeEvent("reference_resolved", {
      contentEntityId: savedPage.id,
      clientReferenceId: "ref-1",
      kind: "page",
      isNew: false,
      contentEntity: savedPage,
    });
    const state = applyAll([event]);

    const expected = {
      contentEntityId: savedPage.id,
      clientReferenceId: "ref-1",
      kind: "page",
      status: "resolved",
      contentEntity: savedPage,
      isNew: false,
      eventId: event.id,
    };
    expect(state.resolvedReferencesById).toEqual({
      [savedPage.id]: expected,
      "ref-1": expected,
    });
  });

  it("indexes each entity of a grouped saved reference event", () => {
    const event = makeEvent("reference_saved", {
      contentEntities: [savedPage, null, { title: "no id" }],
    });
    const state = applyAll([event]);

    expect(state.resolvedReferencesById).toEqual({
      [savedPage.id]: {
        contentEntityId: savedPage.id,
        status: "resolved",
        contentEntity: savedPage,
        eventId: event.id,
      },
    });
  });

  it("ignores a reference event without a content entity id", () => {
    const state = applyAll([makeEvent("reference_resolved", { kind: "page" })]);

    expect(state.resolvedReferencesById).toEqual({});
    expect(state.timeline).toHaveLength(1);
  });

  it("builds a pending approval from an approval id and its actions", () => {
    const actions = [{ id: "action-1", type: "create_note" }];
    const event = makeEvent("approval_requested", {
      approvalId: "approval-1",
      actions,
    });
    const state = applyAll([event]);

    expect(state.connectionStatus).toBe("waiting_for_approval");
    expect(state.pendingApprovals).toEqual([
      {
        id: "approval-1",
        agentRunId: RUN_ID,
        userId: USER_ID,
        status: "pending",
        requestedActions: actions,
        approvedActionIds: [],
        rejectedActionIds: [],
        createdAt: event.createdAt,
      },
    ]);
  });

  it("uses a full approval payload and removes it after the decision", () => {
    const approval = {
      id: "approval-2",
      agentRunId: RUN_ID,
      userId: USER_ID,
      status: "pending",
      requestedActions: [],
      approvedActionIds: [],
      rejectedActionIds: [],
      createdAt: "2026-12-22T08:59:00.000Z",
    };
    const requested = applyAll([makeEvent("approval_requested", { approval })]);
    expect(requested.pendingApprovals).toEqual([approval]);

    const decided = applyAgentRunEvent(
      requested,
      makeEvent("approval_decision", { approvalId: "approval-2" }),
    );
    expect(decided.pendingApprovals).toEqual([]);
    expect(decided.connectionStatus).toBe("reconnecting");
  });

  it("shows the final text of a text artifact as the assistant message", () => {
    const contentJson = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Answer" }] },
      ],
    };
    const event = makeEvent("artifact_created", {
      artifactId: "artifact-1",
      text: "Answer",
      contentJson,
    });
    const state = applyAll([event]);

    expect(state.artifacts).toEqual([
      {
        id: "artifact-1",
        agentRunId: RUN_ID,
        userId: USER_ID,
        payload: event.payload,
        createdAt: event.createdAt,
      },
    ]);
    expect(state.timeline).toMatchObject([
      {
        id: `assistant-message:${RUN_ID}`,
        type: "assistant_message",
        text: "Answer",
        content: contentJson,
      },
      { type: "artifact" },
    ]);
  });

  it("does not show an artifact without editor content as a message", () => {
    const state = applyAll([
      makeEvent("artifact_created", {
        artifactId: "artifact-2",
        text: "Answer",
        contentJson: { content: [] },
      }),
    ]);

    expect(state.timeline.map((item) => item.type)).toEqual(["artifact"]);
  });

  it("uses the error message of the payload", () => {
    const state = applyAll([
      makeEvent("error", { message: "Provider quota exceeded" }),
    ]);

    expect(state.connectionStatus).toBe("error");
    expect(state.error).toBe("Provider quota exceeded");
  });
});

describe("getFailedSendAgentChatState", () => {
  it("ends a send that failed before its run started with an error", () => {
    const starting: AgentChatState = {
      ...createInitialAgentChatState(),
      connectionStatus: "starting",
    };

    expect(getFailedSendAgentChatState(starting).connectionStatus).toBe(
      "error",
    );
  });

  it("keeps the status of a send whose run has started", () => {
    const streaming: AgentChatState = {
      ...createInitialAgentChatState(),
      run: {
        id: RUN_ID,
        userId: USER_ID,
        status: "running",
        input: { prompt: "Summarize the saved page" },
        visibleState: {},
        createdAt: "2026-12-22T09:00:00.000Z",
        updatedAt: "2026-12-22T09:00:00.000Z",
      },
      connectionStatus: "starting",
    };

    expect(getFailedSendAgentChatState(streaming).connectionStatus).toBe(
      "starting",
    );
  });
});
