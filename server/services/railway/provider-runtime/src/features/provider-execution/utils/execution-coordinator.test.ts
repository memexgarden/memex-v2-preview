import { readFileSync } from "node:fs";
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
import type { AiExecutionEvent } from "../../core/types";
import { ClaudeCodeAdapter } from "../../provider-adapters/adapters/claude-code-adapter";
import { recordedCodexAnswer } from "../../provider-adapters/utils/test-codex-capture";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { CodexProcess, type Frame } from "./test-codex-process";
import { setupCoordinator } from "./test-execution-coordinator-scenario";
import { chatCapture } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { rejectedAnswer, validAnswer } = chatCapture;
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

/** Real output of a provider. `note` in each file names the CLI and its version. */
function loadProviderCapture(name: string) {
  return JSON.parse(
    readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8"),
  ) as { input: string; frames: Frame[] };
}

function joinDeltas(events: AiExecutionEvent[]): string {
  return events
    .flatMap((event) => (event.type === "message_delta" ? [event.text] : []))
    .join("");
}

const completedText = (events: AiExecutionEvent[]) =>
  events.find((event) => event.type === "message_completed")?.text;

const countReferences = (text: string) =>
  text.match(/\{\{ref-\d+\}\}/g)?.length ?? 0;

/** What clients received, without the fields that the publisher adds. */
const payloads = (events: AiExecutionEvent[]) =>
  events.map(
    ({
      version: _version,
      id: _id,
      executionId: _executionId,
      sequence: _sequence,
      occurredAt: _occurredAt,
      provider: _provider,
      type,
      ...payload
    }) => ({ type, payload }),
  );

function setupClaude(replay: Frame[], input: string) {
  const adapter = new ClaudeCodeAdapter("claude");
  return setupCoordinator(database, {
    adapter,
    replay,
    connection: { provider: "claude", capabilities: adapter.capabilities },
    request: { input: { type: "text", text: input } },
  });
}

describe("ExecutionCoordinator", () => {
  it.each([
    // The captured answer that an old rule rejected. Its references come before
    // the full stop ("…outcome{{ref-6}}."), but each names a registered source.
    ["before their sentence punctuation", rejectedAnswer],
    ["after their sentence", validAnswer],
  ])("keeps citations %s, without a repair turn", async (_place, text) => {
    const scenario = await setupCoordinator(database, {
      turns: [(process) => process.answer(text)],
    });
    await scenario.run();
    expect(scenario.processes[0].turnInputs).toHaveLength(1);
    const { status, result } = await scenario.storedExecution();
    expect(status).toBe("completed");
    expect(countReferences(text)).toBeGreaterThan(0);
    expect(
      scenario.live.filter((event) => event.type === "citation"),
    ).toHaveLength(countReferences(text));
    expect(result?.citations.length).toBeGreaterThan(0);
    expect(joinDeltas(scenario.live)).not.toContain("{{ref-");
  });

  it("hands a failed Memex tool result back to the model", async () => {
    const call = { id: "tool-1", tool: "read" };
    const scenario = await setupCoordinator(database, {
      turns: [
        (process) => {
          process.toolCall("started", { ...call, status: "inProgress" });
          process.toolCall("completed", {
            ...call,
            status: "failed",
            error: {
              message:
                "library.multi_search requires between 2 and 6 queries per iteration",
            },
          });
          process.answer(validAnswer);
        },
      ],
    });
    await scenario.run();
    expect((await scenario.storedExecution()).status).toBe("completed");
  });

  it("interrupts the turn once it starts when Stop came before its id", async () => {
    const held = Promise.withResolvers<CodexProcess>();
    const { frame } = CodexProcess.prototype;
    const hold = vi
      .spyOn(CodexProcess.prototype, "frame")
      .mockImplementation(function (this: CodexProcess, output) {
        if (output.id === "turn") held.resolve(this);
        else frame.call(this, output);
      });
    const scenario = await setupCoordinator(database);
    await scenario.create();
    const process = await held.promise;
    await scenario.stop();
    expect(process.stops).toBe(0);

    hold.mockRestore();
    process.frame(recordedCodexAnswer("turn"));
    await expect.poll(() => process.stops).toBe(1);
    process.end(1);
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");
  });

  it("streams a Claude answer before its result frame arrives", async () => {
    const { frames, input } = loadProviderCapture(
      "claude-plain-answer-capture.json",
    );
    const resultFrame = frames.findIndex((frame) => frame.type === "result");
    const scenario = await setupClaude(frames.slice(0, resultFrame), input);
    const process = await scenario.start();
    await expect
      .poll(() => scenario.live.some((e) => e.type === "message_delta"))
      .toBe(true);
    for (const frame of frames.slice(resultFrame)) process.frame(frame);
    await scenario.settle();

    const { live } = scenario;
    expect((await scenario.storedExecution()).status).toBe("completed");
    expect(live.some((event) => event.type === "message_reset")).toBe(false);
    expect(completedText(live)).toBeTruthy();
    expect(joinDeltas(live)).toBe(completedText(live));
    const stored = await scenario.storedEvents();
    expect(stored).toMatchObject(payloads(live));
  });

  it("clears Claude text that came before a tool call", async () => {
    const { frames, input } = loadProviderCapture(
      "claude-tool-call-capture.json",
    );
    const [preToolText] = frames.flatMap((frame) => {
      const content = (frame.message as { content?: Frame[] })?.content;
      return frame.type === "assistant" && content?.[0]?.type === "text"
        ? [content[0].text as string]
        : [];
    });
    const scenario = await setupClaude(frames, input);
    await scenario.run();

    const { live } = scenario;
    const reset = live.findIndex((event) => event.type === "message_reset");
    const toolStarted = live.findIndex(
      (event) => event.type === "tool_call_started",
    );
    expect((await scenario.storedExecution()).status).toBe("completed");
    expect(reset).toBeGreaterThan(-1);
    expect(reset).toBeLessThan(toolStarted);
    expect(live.filter((event) => event.type === "message_reset")).toHaveLength(
      1,
    );
    expect(joinDeltas(live.slice(0, reset))).toBe(preToolText);
    expect(joinDeltas(live.slice(reset + 1))).toBe(completedText(live));
    const stored = await scenario.storedEvents();
    expect(stored).toMatchObject(payloads(live));
  });

  it("streams only the final answer from Codex and never resets it", async () => {
    const { frames, input } = loadProviderCapture(
      "codex-commentary-web-search-capture.json",
    );
    const commentary = frames.flatMap((frame) => {
      const item = frame.params?.item as Frame | undefined;
      return frame.method === "item/completed" &&
        item?.type === "agentMessage" &&
        item.phase === "commentary"
        ? [item.text as string]
        : [];
    })[0];
    const scenario = await setupCoordinator(database, {
      replay: frames,
      request: { input: { type: "text", text: input } },
    });
    await scenario.run();

    const { live } = scenario;
    expect((await scenario.storedExecution()).status).toBe("completed");
    expect(live.some((event) => event.type === "message_reset")).toBe(false);
    expect(live).toContainEqual(
      expect.objectContaining({ type: "activity", detail: commentary }),
    );
    expect(joinDeltas(live)).not.toContain(commentary);
    expect(
      live
        .filter((event) => event.type === "message_delta")
        .every((event) => event.phase === "final_answer"),
    ).toBe(true);
    expect(joinDeltas(live)).toBe(completedText(live));
    const stored = await scenario.storedEvents();
    expect(stored).toMatchObject(payloads(live));
  });
});
