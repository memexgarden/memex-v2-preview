import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";
import { MEMEX_ACTION_CATALOG } from "@app/common/features/core/utils/agent-actions/agent-action-catalog";
import type { AiExecutionEvent, AiExecutionRequest } from "../../core/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import type { CodexTurn } from "./test-codex-process";
import {
  serveMemexTools,
  setupCoordinator,
} from "./test-execution-coordinator-scenario";
import { chatCapture } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { request, validAnswer } = chatCapture;
const [firstSource] = request.sourcePackets;
/** The stored token form, which only the runtime itself may write. */
const unsupportedToken = `{{content:${firstSource.id}}}`;
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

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

async function runTurn(
  turn: CodexTurn,
  overrides?: Partial<AiExecutionRequest>,
) {
  const scenario = await setupCoordinator(database, {
    request: overrides,
    turns: [turn],
  });
  await scenario.run();
  return { ...scenario, stored: await scenario.storedExecution() };
}

/** A turn that answers with only the complete text. */
const complete =
  (text: string): CodexTurn =>
  (process) => {
    process.message(text);
    process.completeTurn();
  };

describe("ExecutionCoordinator answers", () => {
  it("clears streamed text with an invalid citation and sends the checked answer at the end", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [
        async (process) => {
          process.delta("First sentence. ");
          await expect
            .poll(() => scenario.live.some((e) => e.type === "message_delta"))
            .toBe(true);
          process.delta(`Second.${unsupportedToken} `);
          process.delta("Third.");
          process.message("First sentence.{{ref-1}}");
          process.completeTurn();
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
    const { result } = await scenario.storedExecution();
    expect(result?.output).toMatchObject({
      text: `First sentence.${unsupportedToken}`,
    });
  });

  it("asks once for a repair of an answer with an invalid citation", async () => {
    const scenario = await setupCoordinator(database);
    const process = await scenario.start();
    void complete(`Wrong.${unsupportedToken}`)(process);
    await expect.poll(() => process.turnInputs.length).toBe(2);
    expect(process.turnInputs[1]).toContain("This run has 7 citable sources");
    expect(process.turnInputs[1]).toContain(
      "Your answer was rejected because its citations",
    );
    void complete("Right.{{ref-1}}")(process);
    await scenario.settle();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "completed",
      result: { output: { text: `Right.${unsupportedToken}` } },
    });
  });

  it("fails the run when a repaired answer stays invalid", async () => {
    const scenario = await setupCoordinator(database);
    const process = await scenario.start();
    void complete(`Wrong.${unsupportedToken}`)(process);
    await expect.poll(() => process.turnInputs.length).toBe(2);
    void complete(`Wrong.${unsupportedToken}`)(process);
    await scenario.settle();
    expect(process.turnInputs).toHaveLength(2);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: { code: "invalid_result", retryable: false },
      result: null,
    });
  });

  it("keeps an answer that also after a repair does not cite all sentences", async () => {
    const answer = complete(
      "This is cited.{{ref-1}} This sentence is not cited.",
    );
    const scenario = await setupCoordinator(database, {
      request: { metadata: { requiresFullContentGrounding: true } },
    });
    const process = await scenario.start();
    void answer(process);
    await expect.poll(() => process.turnInputs.length).toBe(2);
    void answer(process);
    await scenario.settle();
    expect(process.turnInputs).toHaveLength(2);
    expect(console.warn).toHaveBeenCalledWith(
      "[provider-runtime] citation_coverage_incomplete",
      expect.objectContaining({ repairRequested: true }),
    );
    expect(await scenario.storedExecution()).toMatchObject({
      status: "completed",
      result: { citations: [{ sourceId: firstSource.id, status: "resolved" }] },
    });
  });

  it("refuses an empty answer and a grounded answer without any source", async () => {
    const empty = await runTurn(complete(" "));
    expect(empty.stored.error?.message).toBe(
      "Provider returned an empty final result",
    );
    const ungrounded = await runTurn(complete("Answer."), {
      sourcePackets: [],
      metadata: { requiresFullContentGrounding: true },
    });
    expect(ungrounded.stored.error?.message).toBe(
      "The request required full-content grounding, but no full-content source was registered",
    );
  });

  it("parses a structured answer, also in a code fence, and refuses other text", async () => {
    const resultContract = {
      type: "json",
      schemaName: "tags",
      schema: {},
    } as const;
    const fenced = await runTurn(complete('```json\n{"tags":["http"]}\n```'), {
      resultContract,
    });
    expect(fenced.stored.result?.output).toEqual({
      type: "structured",
      value: { tags: ["http"] },
    });
    const text = await runTurn(complete("no JSON"), { resultContract });
    expect(text.stored.error).toMatchObject({
      code: "invalid_result",
      message: "Provider returned invalid structured output",
    });
  });
});

describe("ExecutionCoordinator live events", () => {
  it("separates reasoning segments and resets text before a tool call", async () => {
    const { providerChatSourceEffects } = request.metadata!;
    const toolCall = { id: "tool-1", tool: "read", status: "completed" };
    const scenario = await runTurn(
      (process) => {
        process.reasoning("r-1", "Look");
        process.reasoning("r-1", " here.");
        process.reasoning("r-2", "Then this.");
        process.delta("Draft", { id: "draft" });
        process.toolCall("started", toolCall);
        process.toolCall("completed", toolCall);
        process.answer(validAnswer);
      },
      { metadata: { providerChatSourceEffects } },
    );
    expect(outline(scenario.live).filter((entry) => !entry.includes("answer:")))
      .toMatchInlineSnapshot(`
      [
        "status",
        "reasoning_delta r-1:0: Look here.",
        "reasoning_delta r-2:0: 

      Then this.",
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
    const messages = await scenario.storedMessages();
    expect(
      messages.find(({ id }) => id.endsWith(":assistant"))?.content,
    ).toMatchObject({
      parts: [
        { type: "reasoning", text: "Look here.\n\nThen this." },
        { type: "text" },
      ],
    });
    expect(
      scenario.live.find((event) => event.type === "tool_call_completed"),
    ).toMatchObject({ result: { stateChanges: providerChatSourceEffects } });
  });

  it("streams only the declared final answer of a provider that classifies its text", async () => {
    const scenario = await runTurn((process) => {
      process.message("Reading the page", { id: "note", phase: "commentary" });
      process.delta("Not classified. ");
      process.delta("Final.", { phase: "final_answer" });
      process.message("Final.", { phase: "final_answer" });
      process.completeTurn();
    });
    expect(outline(scenario.live)).toMatchInlineSnapshot(`
      [
        "status",
        "activity: Reading the page",
        "message_delta answer: Final.",
        "message_completed answer: Final.",
        "checkpoint_created",
        "completed",
      ]
    `);
  });

  it("waits for a decision on an approval, then continues", async () => {
    const scenario = await setupCoordinator(database);
    const { userId, request: started } = scenario;
    const process = await scenario.start();
    const before = scenario.log.length;
    process.requestApproval();
    const findApproval = () =>
      scenario.live.find((event) => event.type === "approval_requested");
    await expect.poll(findApproval).toBeDefined();
    expect((await scenario.storedExecution()).status).toBe(
      "waiting_for_approval",
    );
    await runRuntimeEffect(
      scenario.coordinator.approve(userId, started.executionId, {
        approvalId: findApproval()!.approval.id,
        decision: "approved",
        decidedByUserId: userId,
        decidedAt: new Date().toISOString(),
      }),
    );
    expect(process.decisions).toEqual(["accept"]);
    // The approval and its decision are saved before clients see them.
    expect(scenario.log.slice(before)).toMatchInlineSnapshot(`
      [
        "execution waiting_for_approval",
        "event status waiting_for_approval",
        "client status",
        "ai_runtime_approvals",
        "event approval_requested",
        "client approval_requested",
        "ai_runtime_approvals",
        "execution running",
        "event approval_decided",
        "client approval_decided",
        "event status running",
        "client status",
      ]
    `);
    process.answer(validAnswer);
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("completed");
  });

  it("adds a source that a Memex tool registered to the run", async () => {
    const action = MEMEX_ACTION_CATALOG.find(
      (entry) => entry.sourceProjection,
    )!;
    const addedId = "61d10e5b-ca36-54d1-b2a0-000000000001";
    const processedId = "61d10e5b-ca36-54d1-b2a0-000000000002";
    const added = {
      ...firstSource,
      id: addedId,
      contentEntityId: addedId,
      segments: [{ ...firstSource.segments[0], id: addedId }],
    };
    const { memexMcpUrl } = await serveMemexTools(200, {
      jsonrpc: "2.0",
      id: 1,
      result: {
        structuredContent: { sources: [], annotations: [] },
        _meta: {
          [AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]: {
            version: AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
            sourcePackets: [added],
            contentEntityIds: [processedId],
            contentProcessingRequestIds: ["processing-1"],
          },
        },
      },
    });
    const scenario = await setupCoordinator(database, {
      memexMcpUrl,
      request: { mcpPolicy: request.mcpPolicy },
      turns: [
        async (process) => {
          await process.requestMemex({
            method: "tools/call",
            params: {
              name: action.api.mcpToolName,
              arguments: { path: action.id, input: {} },
            },
          });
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
        contentEntityIds: [processedId],
        contentProcessingRequestIds: ["processing-1"],
      },
    });
    expect(await scenario.storedExecution()).toMatchObject({
      status: "completed",
      result: {
        citations: [{ sourceId: added.id }],
        stateChanges: {
          contentEntityIds: expect.arrayContaining([processedId]),
        },
      },
    });
  });
});
