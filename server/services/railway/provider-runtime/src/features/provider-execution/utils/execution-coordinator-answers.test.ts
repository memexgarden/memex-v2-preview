import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";
import { MEMEX_ACTION_CATALOG } from "@app/common/features/core/utils/agent-actions/agent-action-catalog";
import type { AiExecutionEvent } from "../../core/types";
import {
  chatCapture,
  setupCoordinator,
  toolFreeRequest,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";

const { request, validAnswer } = chatCapture;
const [firstSource] = request.sourcePackets;
/** The stored token form, which only the runtime itself may write. */
const unsupportedToken = `{{content:${firstSource.id}}}`;

/** The event types that clients received, with the text or title of each. */
function outline(live: AiExecutionEvent[]): string[] {
  return live.map((event) => {
    if (event.type === "message_delta" || event.type === "reasoning_delta") {
      return `${event.type} ${event.messageId}: ${event.text}`;
    }
    if (event.type === "message_completed") {
      return `${event.type} ${event.messageId}: ${event.text}`;
    }
    if (event.type === "activity") return `activity: ${event.detail}`;
    return event.type;
  });
}

function delta(process: ScriptedProcess, text: string, messageId = "answer") {
  process.events({ type: "message_delta", messageId, text });
}

function complete(process: ScriptedProcess, text: string): void {
  process.frame({
    events: [{ type: "message_completed", messageId: "answer", text }],
    nativeSessionId: "native-2",
    terminalStatus: "completed",
  });
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ExecutionCoordinator answers", () => {
  it("clears streamed text with an invalid citation and sends the checked answer at the end", async () => {
    const scenario = setupCoordinator({
      turns: [
        async (process) => {
          delta(process, "First sentence. ");
          await expect
            .poll(() => scenario.live.some((e) => e.type === "message_delta"))
            .toBe(true);
          delta(process, `Second.${unsupportedToken} `);
          delta(process, "Third.");
          complete(process, "First sentence.{{ref-1}}");
        },
      ],
    });
    await scenario.run();
    expect(outline(scenario.live)).toMatchInlineSnapshot(`
      [
        "status",
        "message_delta answer: First sentence. ",
        "message_reset",
        "citation",
        "message_delta answer: First sentence.{{content:61d10e5b-ca36-54d1-b2a0-ab98d49ddbad}}",
        "message_completed answer: First sentence.{{content:61d10e5b-ca36-54d1-b2a0-ab98d49ddbad}}",
        "checkpoint_created",
        "completed",
      ]
    `);
    expect(scenario.lastCall("updateExecution")?.status).toBe("completed");
  });

  it("asks once for a repair of an answer with an invalid citation", async () => {
    const prepareFollowUpTurn = vi.fn((text: string) => ({ repair: text }));
    const scenario = setupCoordinator({
      protocol: { prepareFollowUpTurn },
      turns: [
        async (process) => {
          complete(process, `Wrong.${unsupportedToken}`);
          await expect.poll(() => process.written.length).toBe(1);
          complete(process, "Right.{{ref-1}}");
        },
      ],
    });
    await scenario.run();
    expect(prepareFollowUpTurn).toHaveBeenCalledOnce();
    const [prompt] = prepareFollowUpTurn.mock.calls[0];
    expect(prompt).toContain("This run has 7 citable sources");
    expect(prompt).toContain("Your answer was rejected because its citations");
    expect(scenario.lastCall("updateExecution")?.status).toBe("completed");
  });

  it("fails the run when a repaired or unrepairable answer stays invalid", async () => {
    const scenario = setupCoordinator({
      turns: [(process) => complete(process, `Wrong.${unsupportedToken}`)],
    });
    await scenario.run();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: { code: "invalid_result", retryable: false },
    });
  });

  it("keeps an answer whose sentences are not all cited", async () => {
    const scenario = setupCoordinator({
      request: toolFreeRequest({
        metadata: { ...request.metadata, requiresFullContentGrounding: true },
      }),
      turns: [
        (process) =>
          complete(
            process,
            "This is cited.{{ref-1}} This sentence is not cited.",
          ),
      ],
    });
    await scenario.run();
    expect(console.warn).toHaveBeenCalledWith(
      "[provider-runtime] citation_coverage_incomplete",
      expect.objectContaining({ repairRequested: false }),
    );
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "completed",
      result: { citations: [{ sourceId: firstSource.id, status: "resolved" }] },
    });
  });

  it("refuses an empty answer and a grounded answer without any source", async () => {
    const run = async (
      answer: string,
      overrides: Parameters<typeof toolFreeRequest>[0],
    ) => {
      const scenario = setupCoordinator({
        request: toolFreeRequest(overrides),
        turns: [(process) => complete(process, answer)],
      });
      await scenario.run();
      return scenario.lastCall("updateExecution")?.error;
    };
    await expect(run(" ", {})).resolves.toMatchObject({
      message: "Provider returned an empty final result",
    });
    await expect(
      run("Answer.", {
        sourcePackets: [],
        metadata: { ...request.metadata, requiresFullContentGrounding: true },
      }),
    ).resolves.toMatchObject({
      message:
        "The request required full-content grounding, but no full-content source was registered",
    });
  });

  it("parses a structured answer, also in a code fence, and refuses other text", async () => {
    const run = async (answer: string) => {
      const scenario = setupCoordinator({
        request: toolFreeRequest({
          resultContract: { type: "json", schemaName: "tags", schema: {} },
        }),
        turns: [(process) => complete(process, answer)],
      });
      await scenario.run();
      return scenario.lastCall("updateExecution");
    };
    await expect(run('```json\n{"tags":["http"]}\n```')).resolves.toMatchObject(
      {
        result: { output: { type: "structured", value: { tags: ["http"] } } },
      },
    );
    await expect(run("no JSON")).resolves.toMatchObject({
      error: {
        code: "invalid_result",
        message: "Provider returned invalid structured output",
      },
    });
  });
});

describe("ExecutionCoordinator live events", () => {
  it("separates reasoning segments, shows commentary and resets text before a tool call", async () => {
    const scenario = setupCoordinator({
      turns: [
        (process) => {
          process.events(
            { type: "reasoning_delta", messageId: "r-1", text: "Look" },
            { type: "reasoning_delta", messageId: "r-1", text: " here." },
            { type: "reasoning_delta", messageId: "r-2", text: "Then this." },
            {
              type: "message_completed",
              messageId: "note",
              phase: "commentary",
              text: "Reading the page",
            },
          );
          delta(process, "Draft", "draft");
          process.events(
            {
              type: "tool_call_started",
              toolCall: { id: "tool-1", name: "search" },
            } as never,
            {
              type: "tool_call_completed",
              result: { toolCallId: "tool-1", status: "completed" },
            } as never,
          );
          process.answer(validAnswer);
        },
      ],
    });
    await scenario.run();
    expect(outline(scenario.live).filter((entry) => !entry.includes("answer:")))
      .toMatchInlineSnapshot(`
      [
        "status",
        "reasoning_delta r-1: Look here.",
        "reasoning_delta r-2: 

      Then this.",
        "activity: Reading the page",
        "message_delta draft: Draft",
        "message_reset",
        "tool_call_started",
        "tool_call_completed",
        "citation",
        "citation",
        "citation",
        "citation",
        "citation",
        "checkpoint_created",
        "completed",
      ]
    `);
    expect(scenario.lastCall("persistChatExecution")?.reasoningText).toBe(
      "Look here.\n\nThen this.",
    );
    expect(
      scenario.live.find((event) => event.type === "tool_call_completed"),
    ).toMatchObject({
      result: {
        stateChanges: request.metadata?.providerChatSourceEffects,
      },
    });
  });

  it("streams only the declared final answer of a provider that classifies its text", async () => {
    const scenario = setupCoordinator({
      protocol: { classifiesMessagePhases: true },
      turns: [
        (process) => {
          delta(process, "Not classified. ");
          process.events({
            type: "message_delta",
            messageId: "answer",
            phase: "final_answer",
            text: "Final.",
          });
          complete(process, "Final.");
        },
      ],
    });
    await scenario.run();
    expect(outline(scenario.live)).toMatchInlineSnapshot(`
      [
        "status",
        "message_delta answer: Final.",
        "message_completed answer: Final.",
        "checkpoint_created",
        "completed",
      ]
    `);
  });

  it("waits for a decision on an approval, then continues", async () => {
    const scenario = setupCoordinator({
      turns: [
        async (process) => {
          process.events({
            type: "approval_requested",
            approval: { id: "approval-1" },
          } as never);
          await expect.poll(() => process.written.length).toBe(1);
          process.answer(validAnswer);
        },
      ],
    });
    await scenario.create();
    await expect
      .poll(() => scenario.live.some((e) => e.type === "approval_requested"))
      .toBe(true);
    await runRuntimeEffect(
      scenario.coordinator.approve(
        scenario.request.userId,
        scenario.request.executionId,
        {
          approvalId: "approval-1",
          decision: "approved",
          decidedByUserId: scenario.request.userId,
          decidedAt: "2026-12-08T09:00:00.000Z",
        },
      ),
    );
    await scenario.settle();
    const start = scenario.log.indexOf("process.start") + 1;
    expect(scenario.log.slice(start, start + 10)).toMatchInlineSnapshot(`
      [
        "storage.updateExecution waiting_for_approval",
        "event status waiting_for_approval",
        "storage.createApproval",
        "event approval_requested",
        "storage.getAuthorizedConnectionOwners",
        "storage.decideApproval",
        "storage.updateExecution running",
        "process.write {"approval":"approved"}",
        "event approval_decided",
        "event status running",
      ]
    `);
  });

  it("adds a source that a Memex tool registered to the run", async () => {
    const action = MEMEX_ACTION_CATALOG.find(
      (entry) => entry.sourceProjection,
    )!;
    const addedId = "61d10e5b-ca36-54d1-b2a0-000000000001";
    const added = {
      ...firstSource,
      id: addedId,
      contentEntityId: addedId,
      segments: [{ ...firstSource.segments[0], id: addedId }],
    };
    const loopbackFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        result: {
          structuredContent: { sources: [], annotations: [] },
          _meta: {
            [AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]: {
              version: AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
              sourcePackets: [added],
              contentEntityIds: ["entity-1"],
              contentProcessingRequestIds: ["processing-1"],
            },
          },
        },
      }),
    );
    const scenario = setupCoordinator({
      request,
      turns: [
        async (process) => {
          const [server] = process.context.execution.request.mcpPolicy.servers!;
          const response = await loopbackFetch(server.url!, {
            method: "POST",
            headers: {
              ...(server.metadata?.headers as Record<string, string>),
              "content-type": "application/json",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: action.api.mcpToolName,
                arguments: { path: action.id, input: {} },
              },
            }),
          });
          await response.text();
          // The run had seven sources; the new one is the eighth.
          process.answer("New.{{ref-8}}");
        },
      ],
    });
    await scenario.run();
    expect(
      scenario.live.find((event) => event.type === "source_effect"),
    ).toMatchObject({
      effect: {
        contentEntityIds: ["entity-1"],
        contentProcessingRequestIds: ["processing-1"],
      },
    });
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "completed",
      result: {
        citations: [{ sourceId: added.id }],
        stateChanges: {
          contentEntityIds: expect.arrayContaining(["entity-1"]),
        },
      },
    });
  });
});
