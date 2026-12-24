// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/services/types";
import type { AgentRunApproval } from "@app/common/features/agent-runs/types";
import {
  CAPTURED_MESSAGE_ID_A,
  STEVE_JOBS_PARTIAL_BULLET,
  makeExecutionEvent,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const APPROVAL_ID = "approval-export-1";

async function setupWithApproval(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  const { logic } = test;
  void test.sendSteveJobsPrompt(1);
  const stream = await test.streams.next();
  stream.push(
    makeExecutionEvent(stream.executionId, 1, {
      type: "message_delta",
      messageId: CAPTURED_MESSAGE_ID_A,
      text: STEVE_JOBS_PARTIAL_BULLET,
    }),
  );
  await test.waitForPartialMarkdown();
  const approvalEvent: AiExecutionEvent = {
    version: 1,
    id: `${stream.executionId}:event:2`,
    executionId: stream.executionId,
    sequence: 2,
    occurredAt: "2026-01-01T00:00:02.000Z",
    provider: "codex",
    type: "approval_requested",
    approval: {
      id: APPROVAL_ID,
      title: "Export the notes",
      action: { kind: "export" },
    },
  };
  stream.push(approvalEvent);
  await vi.waitFor(() => expect(logic.state.pendingApprovals).toHaveLength(1));
  const approval = logic.state.pendingApprovals[0];
  return { ...test, stream, approval };
}

function approvalReports({
  capturedErrors,
}: Pick<Awaited<ReturnType<typeof setupWithApproval>>, "capturedErrors">) {
  return capturedErrors.map((event) =>
    event.type === "captureError"
      ? `${event.options?.context}: ${(event.error as Error).message}`
      : event.type,
  );
}

describe("AIChatLogic agent activity", () => {
  it("expands and collapses the activity history and its sections", async () => {
    const test = await setupChatStreamLifecycleTest();
    onTestFinished(test.dispose);
    const { logic } = test;

    logic.toggleAgentActivityHistory();
    logic.toggleAgentActivitySection("tools");
    expect({
      history: logic.state.isAgentActivityHistoryExpanded,
      sections: logic.state.expandedAgentActivitySectionIds,
    }).toMatchInlineSnapshot(`
      {
        "history": true,
        "sections": {
          "tools": true,
        },
      }
    `);

    logic.toggleAgentActivityHistory();
    logic.toggleAgentActivitySection("tools");
    expect({
      history: logic.state.isAgentActivityHistoryExpanded,
      sections: logic.state.expandedAgentActivitySectionIds,
    }).toMatchInlineSnapshot(`
      {
        "history": false,
        "sections": {
          "tools": false,
        },
      }
    `);
  });

  it("shows an approval that the running reply asks for", async () => {
    const { approval, logic } = await setupWithApproval();

    expect({
      id: approval.id,
      status: approval.status,
      actionIds: approval.requestedActions.map((action) => action.actionId),
      connectionStatus: logic.state.connectionStatus,
    }).toMatchInlineSnapshot(`
      {
        "actionIds": [
          "approval-export-1",
        ],
        "connectionStatus": "waiting_for_approval",
        "id": "approval-export-1",
        "status": "pending",
      }
    `);
  });

  it("approves the selected actions of an approval", async () => {
    const decisions: unknown[] = [];
    const { logic, approval, stream } = await setupWithApproval({
      decideApproval: async (executionId, approvalId, decision) => {
        decisions.push({ executionId, approvalId, decision });
      },
    });

    await logic.approveSelectedAgentActions(approval);

    expect(decisions).toEqual([
      {
        executionId: stream.executionId,
        approvalId: APPROVAL_ID,
        decision: { decision: "approved" },
      },
    ]);
    expect({
      pending: logic.state.pendingApprovals.length,
      deciding: logic.state.decidingApprovalIds,
      selections: logic.state.approvalActionSelections,
      connectionStatus: logic.state.connectionStatus,
    }).toMatchInlineSnapshot(`
      {
        "connectionStatus": "streaming",
        "deciding": {},
        "pending": 0,
        "selections": {},
      }
    `);
  });

  it("continues the reply when the decision event comes before the answer", async () => {
    const answer = Promise.withResolvers<void>();
    const test = await setupWithApproval({
      decideApproval: () => answer.promise,
    });
    const { logic, stream } = test;
    const shown = () => ({
      pending: logic.state.pendingApprovals.length,
      connectionStatus: logic.state.connectionStatus,
      threadLoadError: logic.state.threadLoadError,
    });

    const deciding = logic.approveSelectedAgentActions(test.approval);
    stream.push(
      makeExecutionEvent(stream.executionId, 3, {
        type: "approval_decided",
        decision: {
          approvalId: APPROVAL_ID,
          decision: "approved",
          decidedByUserId: "user",
          decidedAt: "2026-01-01T00:00:03.000Z",
        },
      }),
    );
    stream.push(
      makeExecutionEvent(stream.executionId, 4, {
        type: "status",
        status: "running",
      }),
    );
    const continued = {
      pending: 0,
      connectionStatus: "streaming",
      threadLoadError: null,
    };
    await vi.waitFor(() => expect(shown()).toEqual(continued));
    answer.resolve();
    await deciding;

    expect(shown()).toEqual(continued);
    expect(approvalReports(test)).toEqual([]);
  });

  it("rejects an approval when its action is not selected", async () => {
    const decisions: unknown[] = [];
    const { logic, approval } = await setupWithApproval({
      decideApproval: async (_executionId, _approvalId, decision) => {
        decisions.push(decision);
      },
    });

    logic.toggleAgentApprovalAction({
      approval,
      actionId: APPROVAL_ID,
      isSelected: false,
    });
    expect(logic.state.approvalActionSelections).toEqual({
      [APPROVAL_ID]: [],
    });
    logic.toggleAgentApprovalAction({
      approval,
      actionId: APPROVAL_ID,
      isSelected: true,
    });
    expect(logic.state.approvalActionSelections).toEqual({
      [APPROVAL_ID]: [APPROVAL_ID],
    });

    await logic.rejectAgentApproval(approval);

    expect(decisions).toEqual([{ decision: "rejected" }]);
  });

  it("shows an error for an approval that is no longer active", async () => {
    const test = await setupChatStreamLifecycleTest();
    onTestFinished(test.dispose);
    const approval: AgentRunApproval = {
      id: "old-approval",
      agentRunId: "old-run",
      userId: "user",
      status: "pending",
      requestedActions: [],
      approvedActionIds: [],
      rejectedActionIds: [],
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    await test.logic.approveSelectedAgentActions(approval);

    expect({
      threadLoadError: test.logic.state.threadLoadError,
      deciding: test.logic.state.decidingApprovalIds,
    }).toMatchInlineSnapshot(`
      {
        "deciding": {},
        "threadLoadError": "This approval is no longer active. Start a new chat to continue.",
      }
    `);
  });

  it("shows a failed approval decision", async () => {
    const { logic, approval } = await setupWithApproval({
      decideApproval: async () => {
        throw new Error("The provider closed the approval");
      },
    });

    await logic.approveSelectedAgentActions(approval);

    expect({
      threadLoadError: logic.state.threadLoadError,
      pending: logic.state.pendingApprovals.length,
      deciding: logic.state.decidingApprovalIds,
    }).toMatchInlineSnapshot(`
      {
        "deciding": {},
        "pending": 1,
        "threadLoadError": "The provider closed the approval",
      }
    `);
  });

  it("reports a failed approval decision once", async () => {
    const test = await setupWithApproval({
      decideApproval: async () => {
        throw new Error("The provider closed the approval");
      },
    });

    await test.logic.approveSelectedAgentActions(test.approval);
    await test.waitForCapturedErrors(1);

    expect(approvalReports(test)).toEqual([
      "AI chat approval decision failed: The provider closed the approval",
    ]);
  });

  it("leaves the next chat as it is when an approval is accepted late", async () => {
    const answer = Promise.withResolvers<void>();
    const { logic, approval } = await setupWithApproval({
      decideApproval: () => answer.promise,
    });

    const deciding = logic.approveSelectedAgentActions(approval);
    await logic.createNewThread();
    const nextChat = logic.state;
    answer.resolve();
    await deciding;

    expect(logic.state).toEqual(nextChat);
    expect(logic.state.connectionStatus).toBe("idle");
  });

  it("keeps a late approval failure out of the next chat and reports it", async () => {
    const answer = Promise.withResolvers<void>();
    const test = await setupWithApproval({
      decideApproval: () => answer.promise,
    });
    const { logic } = test;

    const deciding = logic.approveSelectedAgentActions(test.approval);
    await logic.createNewThread();
    answer.reject(new Error("The provider closed the approval"));
    await deciding;
    await test.waitForCapturedErrors(1);

    expect(logic.state.threadLoadError).toBeNull();
    expect(approvalReports(test)).toEqual([
      "AI chat approval decision failed: The provider closed the approval",
    ]);
  });

  it("reports a failed approval decision when the chat closed during it", async () => {
    const answer = Promise.withResolvers<void>();
    const test = await setupWithApproval({
      decideApproval: () => answer.promise,
    });

    const deciding = test.logic.approveSelectedAgentActions(test.approval);
    await test.logic.cleanup();
    answer.reject(new Error("The provider closed the approval"));
    await deciding;
    await test.waitForCapturedErrors(1);

    expect(approvalReports(test)).toEqual([
      "AI chat approval decision failed: The provider closed the approval",
    ]);
  });
});
