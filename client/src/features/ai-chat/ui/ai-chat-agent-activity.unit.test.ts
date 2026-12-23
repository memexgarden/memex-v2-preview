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
});
