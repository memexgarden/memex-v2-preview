import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionEventPayload,
  AiExecutionRequest,
  AiExecutionSessionBinding,
} from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import { CodexSessionStateStorage } from "../../provider-state/storage/codex-session-state-storage";
import { ProviderAdapterRegistry } from "../../provider-adapters/adapters/adapter-registry";
import { ClaudeCodeAdapter } from "../../provider-adapters/adapters/claude-code-adapter";
import {
  CodexAppServerAdapter,
  CodexProtocolSession,
} from "../../provider-adapters/adapters/codex-app-server-adapter";
import type { ProviderProcessRunner } from "./provider-process-runner";
import type { ExecutionWorkspaceManager } from "./workspace-manager";
import type { NativeStateHomeManager } from "../../provider-state/utils/native-state-home";
import type { SubscriptionCredentialOwner } from "../../subscription-auth/types";
import type { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { AiRuntimeConnectionCredential } from "../../provider-state/types";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { ExecutionCoordinator } from "./execution-coordinator";
import {
  answer,
  completeTurn,
  directories,
  FakeCodexProcess,
  FakeReplayProcess,
  payloadOf,
} from "./test-execution-coordinator";
import type {
  Frame,
  LiveEvent,
  TurnScript,
} from "./test-execution-coordinator";
import type { RuntimeProcessHandle } from "../types";
import type { ProviderProcessAdapter } from "../../provider-adapters/types";

// Captured from local e2e runs: a real request with its seven source packets,
// the answer the citation validator rejected, and a valid answer to the same
// question about the same page.
const capture = JSON.parse(
  readFileSync(
    new URL("./__fixtures__/citation-repair-capture.json", import.meta.url),
    "utf8",
  ),
) as {
  request: AiExecutionRequest;
  rejectedAnswer: string;
  validAnswer: string;
};

/**
 * Real provider stdout recorded on this Mac through Memex's own protocol
 * session. `note` in each file names the CLI version, model and command.
 */
function loadProviderCapture(name: string) {
  return JSON.parse(
    readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8"),
  ) as { input: string; frames: Frame[] };
}

function joinDeltas(events: LiveEvent[]): string {
  return events
    .flatMap((event) => (event.type === "message_delta" ? [event.text] : []))
    .join("");
}

function completedText(events: LiveEvent[]): string | undefined {
  const completed = events.find((event) => event.type === "message_completed");
  return completed?.type === "message_completed" ? completed.text : undefined;
}
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function runScenario<
  P extends RuntimeProcessHandle = FakeCodexProcess,
>(params: {
  turns?: TurnScript[];
  holdTurnResponse?: boolean;
  /** A real adapter and a replay of its captured output. */
  replay?: { adapter: ProviderProcessAdapter; process: P; input: string };
  whileRunning?: (context: {
    coordinator: ExecutionCoordinator;
    process: P;
    execution: AiExecution;
    live: LiveEvent[];
  }) => Promise<void>;
}) {
  const directory = await mkdtemp(path.join(tmpdir(), "coordinator-test-"));
  directories.push(directory);
  // The provider output does not depend on the chat, which is not stored here.
  const { memexThreadId: _memexThreadId, ...metadata } =
    capture.request.metadata!;
  const request: AiExecutionRequest = {
    ...capture.request,
    metadata,
    ...(params.replay && {
      input: { type: "text", text: params.replay.input },
    }),
  };
  const statuses: { status: string; error?: { code: string } }[] = [];
  // What the publisher stores, in storage order.
  const persisted: AiExecutionEventPayload[] = [];
  const storage = new Proxy(
    {
      // The credential comes back from the lease call and is decrypted
      // in process, so this is the one synchronous storage call.
      decryptConnectionCredential: () => connectionCredential,
    },
    {
      get: (target, name) =>
        name === "decryptConnectionCredential"
          ? target[name]
          : (arg: Record<string, unknown>) =>
              attempt(() => {
                if (name === "updateExecution") {
                  statuses.push({
                    status: String(arg.status),
                    error: arg.error as { code: string } | undefined,
                  });
                }
                // The connection stays authorized for the whole run.
                if (name === "getAuthorizedConnectionOwners") {
                  return new Map([[request.connectionId, request.userId]]);
                }
                if (name === "listCancelledExecutions") return [];
                if (name === "issueMcpToken") return "test-token";
                if (name === "appendEvent") {
                  const payload = arg.payload as AiExecutionEventPayload;
                  const execution = arg.execution as AiExecution;
                  persisted.push(payload);
                  return {
                    version: 1,
                    id: `event-${persisted.length}`,
                    executionId: execution.id,
                    sequence: persisted.length,
                    occurredAt: new Date().toISOString(),
                    provider: execution.provider,
                    ...payload,
                  } satisfies AiExecutionEvent;
                }
                return undefined;
              }),
    },
  ) as unknown as AiRuntimeStorage;
  const events = new DurableEventPublisher(storage);
  // What clients receive live, in delivery order.
  const live: LiveEvent[] = [];
  events.subscribe(request.executionId, (event) => live.push(event));
  const process = (params.replay?.process ??
    new FakeCodexProcess(params.turns ?? [])) as P;
  if (process instanceof FakeCodexProcess) {
    process.holdTurnResponse = params.holdTurnResponse === true;
  }
  let started!: () => void;
  const processStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  const processes = {
    start: () =>
      Effect.sync(() => {
        started();
        return process;
      }),
  } as unknown as ProviderProcessRunner;
  const stateHomes = {
    acquire: () =>
      Effect.succeed({
        path: directory,
        capture: (generation: number) =>
          Effect.succeed({
            objectPath: "checkpoint",
            checksum: "checksum",
            generation,
          }),
        dispose: Effect.void,
      }),
  } as unknown as NativeStateHomeManager;
  const workspaces = {
    acquire: () => Effect.succeed({ path: directory, dispose: Effect.void }),
  } as unknown as ExecutionWorkspaceManager;
  const capabilities = {
    supportsSessionResume: false,
    supportsShell: false,
    supportsFilesystem: false,
  } as AiExecution["capabilities"];
  const adapter: ProviderProcessAdapter = params.replay?.adapter ?? {
    provider: "codex",
    capabilities,
    createSession: (context) => new CodexProtocolSession(context),
  };
  const provider = adapter.provider;
  const coordinator = new ExecutionCoordinator(
    storage,
    new ProviderAdapterRegistry([adapter]),
    processes,
    stateHomes,
    workspaces,
    events,
    "http://127.0.0.1:9/mcp-server",
    {} as SubscriptionCredentialOwner,
    { start: () => undefined, settled: () => Effect.void },
  );
  const now = new Date().toISOString();
  const execution: AiExecution = {
    id: request.executionId,
    userId: request.userId,
    connectionId: request.connectionId,
    provider,
    taskKind: request.taskKind,
    status: "queued",
    request,
    capabilities,
    lastEventSequence: 0,
    createdAt: now,
    updatedAt: now,
  };
  const session = {
    id: "session-1",
    userId: request.userId,
    connectionId: request.connectionId,
    provider,
    stateMode: "encrypted_bundle",
    stateGeneration: 0,
    workspaceId: "workspace-1",
    runtimeVersion: "test",
    adapterVersion: "test",
    capabilities,
    createdAt: now,
    updatedAt: now,
  } as AiExecutionSessionBinding;
  const connectionCredential = {
    connection: {
      id: request.connectionId,
      userId: request.userId,
      provider,
      authMode: "api_key",
      status: "connected",
      capabilities,
    },
    credential: "test-key",
    credentialVersion: 1,
  } as AiRuntimeConnectionCredential;
  const running = runRuntimeEffect(
    coordinator["runEffect"](
      { execution, session, authority: new AbortController() },
      Effect.void,
    ),
  );
  await processStarted;
  await params.whileRunning?.({ coordinator, process, execution, live });
  await running;
  return { statuses, process, live, persisted };
}

describe("ExecutionCoordinator", () => {
  it("keeps citations the model put before their sentence punctuation, without a repair turn", async () => {
    // The captured answer that the old placement rule rejected: its
    // markers come before the full stop ("…outcome{{ref-6}}.") but each
    // names a registered source.
    const { statuses, process, live } = await runScenario({
      turns: [
        (turn, turnId) => {
          answer(turn, capture.rejectedAnswer);
          completeTurn(turn, turnId);
        },
      ],
    });
    expect(process.turnStarts()).toHaveLength(1);
    expect(statuses.at(-1)?.status).toBe("completed");
    const markerCount =
      capture.rejectedAnswer.match(/\{\{ref-\d+\}\}/g)?.length ?? 0;
    expect(markerCount).toBeGreaterThan(0);
    expect(live.filter((event) => event.type === "citation")).toHaveLength(
      markerCount,
    );
    expect(joinDeltas(live)).not.toContain("{{ref-");
  });

  it("completes the valid captured answer with every citation kept", async () => {
    const { statuses, process, live } = await runScenario({
      turns: [
        (turn, turnId) => {
          answer(turn, capture.validAnswer);
          completeTurn(turn, turnId);
        },
      ],
    });
    expect(process.turnStarts()).toHaveLength(1);
    expect(statuses.at(-1)?.status).toBe("completed");
    expect(live.filter((event) => event.type === "citation")).toHaveLength(
      capture.validAnswer.match(/\{\{ref-\d+\}\}/g)?.length ?? 0,
    );
  });

  it("hands a failed Memex tool result back to the model", async () => {
    const { statuses } = await runScenario({
      turns: [
        (turn, turnId) => {
          const call = {
            id: "tool-1",
            type: "mcpToolCall",
            server: "memex",
            tool: "read",
          };
          turn.emit({
            method: "item/started",
            params: { item: { ...call, status: "inProgress" } },
          });
          turn.emit({
            method: "item/completed",
            params: {
              item: {
                ...call,
                status: "failed",
                error: {
                  message:
                    "library.multi_search requires between 2 and 6 queries per iteration",
                },
              },
            },
          });
          answer(turn, capture.validAnswer);
          completeTurn(turn, turnId);
        },
      ],
    });
    expect(statuses.at(-1)?.status).toBe("completed");
  });

  it("stores a stopped run as cancelled", async () => {
    const { statuses } = await runScenario({
      turns: [() => undefined],
      whileRunning: async ({ coordinator, process, execution }) => {
        await expect.poll(() => process.turnStarts().length).toBe(1);
        await runRuntimeEffect(
          coordinator.cancel(execution.userId, execution.id),
        );
      },
    });
    expect(statuses.at(-1)?.status).toBe("cancelled");
  });

  it("interrupts the turn once it starts when Stop came before its id", async () => {
    const { statuses, process } = await runScenario({
      holdTurnResponse: true,
      turns: [() => undefined],
      whileRunning: async ({ coordinator, process, execution }) => {
        await expect.poll(() => process.turnStarts().length).toBe(1);
        await runRuntimeEffect(
          coordinator.cancel(execution.userId, execution.id),
        );
        process.releaseTurnResponse();
      },
    });
    expect(
      process.written.some((frame) => frame.method === "turn/interrupt"),
    ).toBe(true);
    expect(statuses.at(-1)?.status).toBe("cancelled");
  });

  it("streams a Claude answer before its result frame arrives", async () => {
    const fixture = loadProviderCapture("claude-plain-answer-capture.json");
    const resultFrame = fixture.frames.findIndex(
      (frame) => frame.type === "result",
    );
    const { statuses, live, persisted } = await runScenario({
      replay: {
        adapter: new ClaudeCodeAdapter("claude"),
        process: new FakeReplayProcess(fixture.frames, resultFrame),
        input: fixture.input,
      },
      whileRunning: async ({ process, live }) => {
        // The result frame is held back until text has streamed.
        await expect
          .poll(() => live.some((e) => e.type === "message_delta"))
          .toBe(true);
        process.release();
      },
    });
    expect(statuses.at(-1)?.status).toBe("completed");
    expect(live.some((event) => event.type === "message_reset")).toBe(false);
    expect(completedText(live)).toBeTruthy();
    expect(joinDeltas(live)).toBe(completedText(live));
    expect(persisted).toEqual(live.map(payloadOf));
  });

  it("clears Claude text that came before a tool call", async () => {
    const fixture = loadProviderCapture("claude-tool-call-capture.json");
    const preToolText = fixture.frames.flatMap((frame) => {
      const content = (frame.message as { content?: Frame[] })?.content;
      return frame.type === "assistant" && content?.[0]?.type === "text"
        ? [content[0].text as string]
        : [];
    })[0];
    const { statuses, live, persisted } = await runScenario({
      replay: {
        adapter: new ClaudeCodeAdapter("claude"),
        process: new FakeReplayProcess(fixture.frames),
        input: fixture.input,
      },
    });
    const reset = live.findIndex((event) => event.type === "message_reset");
    const toolStarted = live.findIndex(
      (event) => event.type === "tool_call_started",
    );
    expect(statuses.at(-1)?.status).toBe("completed");
    expect(reset).toBeGreaterThan(-1);
    expect(reset).toBeLessThan(toolStarted);
    expect(live.filter((event) => event.type === "message_reset")).toHaveLength(
      1,
    );
    expect(joinDeltas(live.slice(0, reset))).toBe(preToolText);
    expect(joinDeltas(live.slice(reset + 1))).toBe(completedText(live));
    expect(persisted).toEqual(live.map(payloadOf));
  });

  it("streams only the final answer from Codex and never resets it", async () => {
    const fixture = loadProviderCapture(
      "codex-commentary-web-search-capture.json",
    );
    const agentMessages = fixture.frames.flatMap((frame) => {
      const item = (frame.params as { item?: Frame } | undefined)?.item;
      return frame.method === "item/completed" && item?.type === "agentMessage"
        ? [item as { phase: string; text: string }]
        : [];
    });
    const commentary = agentMessages.find(
      (item) => item.phase === "commentary",
    )!;
    const { statuses, live, persisted } = await runScenario({
      replay: {
        adapter: new CodexAppServerAdapter(
          "codex",
          new CodexSessionStateStorage(),
        ),
        process: new FakeReplayProcess(fixture.frames),
        input: fixture.input,
      },
    });
    expect(statuses.at(-1)?.status).toBe("completed");
    expect(live.some((event) => event.type === "message_reset")).toBe(false);
    expect(live).toContainEqual(
      expect.objectContaining({
        type: "activity",
        detail: commentary.text,
      }),
    );
    expect(joinDeltas(live)).not.toContain(commentary.text);
    expect(
      live
        .filter((event) => event.type === "message_delta")
        .every((event) => event.phase === "final_answer"),
    ).toBe(true);
    expect(joinDeltas(live)).toBe(completedText(live));
    expect(persisted).toEqual(live.map(payloadOf));
  });
});
