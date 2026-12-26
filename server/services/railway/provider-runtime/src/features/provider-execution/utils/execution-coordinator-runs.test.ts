import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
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
import type { AiExecutionRequest } from "../../core/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { recordedCodexAnswer } from "../../provider-adapters/utils/test-codex-capture";
import type { CodexProcess, Frame } from "./test-codex-process";
import {
  serveMemexTools,
  setupCoordinator,
} from "./test-execution-coordinator-scenario";
import { openHomes } from "./test-native-homes";
import {
  chatCapture,
  refuseWrites,
  subscriptionCredential,
} from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { validAnswer } = chatCapture;
const answer = (process: CodexProcess) => process.answer(validAnswer);
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const signInRejected = (process: CodexProcess) => {
  process.line("stderr", "401 unauthorized");
  process.end(1);
};
const subscription = {
  authMode: "subscription",
  credential: subscriptionCredential,
} as const;
const summary: Partial<AiExecutionRequest> = {
  taskKind: "content_summary",
  instructionProfile: { id: "content_summary", version: "1", instructions: "" },
  toolPolicy: { approval: "provider_default", deniedToolNames: ["*"] },
};

describe("ExecutionCoordinator run order", () => {
  it("saves the message, runs the provider, checkpoints and stores the result", async () => {
    const { providerChatSourceEffects } = chatCapture.request.metadata!;
    const scenario = await setupCoordinator(database, {
      request: { metadata: { providerChatSourceEffects } },
      turns: [answer],
    });
    await scenario.run();
    // The live events are saved while the provider runs.
    expect(
      scenario.log.filter(
        (line) => !/^(client|event (status|message|citation))/.test(line),
      ),
    ).toMatchInlineSnapshot(`
      [
        "session created",
        "execution queued",
        "chat initial",
        "persist_ai_runtime_chat_messages",
        "start_ai_runtime_execution_attempt",
        "process.start",
        "process.cancel",
        "process.end",
        "state saved",
        "commit_ai_runtime_session_checkpoint",
        "event checkpoint_created",
        "persist_ai_runtime_chat_messages",
        "chat final",
        "event completed",
        "execution completed",
      ]
    `);
    const { status, result } = await scenario.storedExecution();
    const [session, ...others] = await scenario.storedSessions();
    expect(others).toEqual([]);
    expect(status).toBe("completed");
    expect(session.generation).toBe(1);
    expect(session.nativeId).toBeTruthy();
    expect(result).toMatchObject({
      nativeSessionId: session.nativeId,
      committedStateGeneration: 1,
      stateChanges: providerChatSourceEffects,
    });
    expect([...scenario.savedStates.keys()]).toEqual([
      expect.stringContaining(session.bundle!),
    ]);
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
    expect(await scenario.openFiles()).toEqual([]);
    const chat = {
      userId: scenario.userId,
      threadId: scenario.request.metadata?.memexThreadId,
    };
    expect(scenario.indexedChats).toEqual([chat, chat]);
  });

  it("runs a subscription on its login and keeps the login out of the saved state", async () => {
    const filesInHome: string[][] = [];
    const scenario = await setupCoordinator(database, {
      connection: subscription,
      turns: [
        (process) => {
          const home = scenario.launches[0].env.CODEX_HOME!;
          writeFileSync(join(home, "session.jsonl"), "{}");
          filesInHome.push(readdirSync(home));
          answer(process);
        },
      ],
    });
    await scenario.run();
    expect((await scenario.storedExecution()).status).toBe("completed");
    expect(filesInHome[0]).toContain("auth.json");
    const left = await readdir(scenario.files, { recursive: true });
    expect(left.filter((path) => path.endsWith("home"))).toEqual([]);

    const [{ id, bundle }] = await scenario.storedSessions();
    const nextHome = await runRuntimeEffect(
      openHomes(
        async (url) => new Response(scenario.savedStates.get(String(url))),
      ).acquire({
        sessionId: id,
        checkpoint: { objectPath: bundle!, generation: 1 },
      }),
    );
    expect(await readdir(nextHome.path)).toEqual(["session.jsonl"]);
  });

  it("gives a run with Memex tools a proxy with its own token, and revokes the token", async () => {
    const { memexMcpUrl, authorizations } = await serveMemexTools(503, {});
    const toolCall = { id: "tool-1", tool: "read", status: "inProgress" };
    const scenario = await setupCoordinator(database, {
      memexMcpUrl,
      request: { mcpPolicy: chatCapture.request.mcpPolicy },
      turns: [
        async (process) => {
          process.toolCall("started", toolCall);
          await process.requestMemex({ method: "tools/x" });
          process.toolCall("completed", {
            ...toolCall,
            status: "failed",
            error: { message: "tool call failed" },
          });
        },
      ],
    });
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: {
        message: "tool call failed (MCP upstream failed (HTTP 503))",
        retryable: false,
      },
    });
    const tokens = await database.query<{
      hash: string;
      scopes: string[];
      revoked: boolean;
    }>(
      "select token_hash as hash, scopes, revoked_at is not null as revoked from public.ai_runtime_mcp_tokens where user_id = $1",
      [scenario.userId],
    );
    const [token] = authorizations.map((value) => value?.split(" ")[1] ?? "");
    expect(tokens).toEqual([
      {
        hash: createHash("sha256").update(token).digest("base64url"),
        scopes: ["api:read", "api:write"],
        revoked: true,
      },
    ]);
  });
});

describe("ExecutionCoordinator without its Memex tools", () => {
  const lost = JSON.parse(
    readFileSync(
      new URL(
        "./__fixtures__/codex-memex-connection-lost-capture.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { toolCall: [Frame, Frame]; startup: [Frame] };
  const request = { mcpPolicy: chatCapture.request.mcpPolicy };

  it("reports a connection that Codex loses during a tool call", async () => {
    const [started, completed] = lost.toolCall;
    const scenario = await setupCoordinator(database, {
      request,
      turns: [
        async (process) => {
          process.frame(started);
          // Nothing listens at the address of the Memex tools.
          await process.requestMemex({ method: "tools/x" });
          process.frame(completed);
        },
      ],
    });
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: {
        code: "mcp_failed",
        message: expect.stringContaining("Transport closed"),
        retryable: false,
      },
    });
  });

  it("reports a connection that Codex cannot open", async () => {
    const scenario = await setupCoordinator(database, {
      request,
      replay: [recordedCodexAnswer("initialize"), ...lost.startup],
    });
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: {
        code: "mcp_failed",
        message: expect.stringContaining("memex: handshaking"),
        retryable: false,
      },
    });
  });
});

describe("ExecutionCoordinator failures", () => {
  it.each([
    {
      stderr: "Monthly usage limit reached",
      status: "waiting_for_quota",
      code: "quota_exhausted",
      message: "The provider account has exhausted its available quota.",
      retryable: false,
    },
    {
      stderr: "429 too many requests",
      status: "waiting_for_quota",
      code: "rate_limited",
      message: "The provider temporarily rate-limited this connection.",
      retryable: true,
    },
    {
      stderr: "No conversation found for this session",
      status: "failed",
      code: "session_unrecoverable",
      message: "The provider-native session could not be restored.",
      retryable: false,
    },
    {
      stderr: "codex: unknown option --sandbox",
      status: "failed",
      code: "runtime_incompatible",
      message: "The pinned provider runtime is unavailable or incompatible.",
      retryable: false,
    },
    {
      stderr: "oauth token expired",
      status: "waiting_for_authentication",
      code: "authentication_required",
      message:
        "The provider connection requires authentication: oauth token expired.",
      retryable: false,
    },
    {
      stderr: "segmentation fault",
      status: "failed",
      code: "internal_error",
      message: "segmentation fault",
      retryable: true,
    },
  ])("classifies $stderr", async ({ stderr, status, ...error }) => {
    const scenario = await setupCoordinator(database, {
      turns: [
        (process) => {
          process.line("stderr", stderr);
          process.end(1);
        },
      ],
    });
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({ status, error });
    // Clients see the error only after its status is stored.
    expect(
      scenario.log.slice(scenario.log.indexOf(`execution ${status}`)),
    ).toEqual([
      `execution ${status}`,
      ...(status === "failed"
        ? []
        : [`event status ${status}`, "client status"]),
      "event error",
      "client error",
      "persist_ai_runtime_chat_messages",
      "chat final",
      "session released",
    ]);
    expect(await scenario.openFiles()).toEqual([]);
  });

  it("reports the provider's own error once, after the durable status", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [
        (process) => {
          process.frame({
            method: "error",
            params: { error: { message: "boom" } },
          });
          process.end(0);
        },
      ],
    });
    await scenario.run();
    const error = { code: "internal_error", message: "boom", retryable: true };
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error,
    });
    expect(scenario.live.filter((event) => event.type === "error")).toEqual([
      expect.objectContaining({ error }),
    ]);
    expect(scenario.log.indexOf("execution failed")).toBeLessThan(
      scenario.log.indexOf("client error"),
    );
  });

  it("marks a run that ended during a tool call as an unknown outcome", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [
        (process) => {
          process.toolCall("started", {
            id: "tool-1",
            tool: "write",
            status: "inProgress",
          });
          process.end(0);
        },
      ],
    });
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "outcome_unknown",
      error: {
        code: "outcome_unknown",
        message:
          "Provider runtime ended with unresolved tool calls: tool-1 One or more tool outcomes are unknown; review before retrying.",
        retryable: false,
      },
    });
  });

  it("stops and reports a run that reached its time limit", async () => {
    const startTimer = globalThis.setTimeout;
    const limit = 30 * 60_000;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      callback: () => void,
      delay?: number,
    ) =>
      startTimer(
        callback,
        delay === limit ? 100 : delay,
      )) as typeof setTimeout);
    const scenario = await setupCoordinator(database);
    await scenario.run();
    expect(scenario.log).toContain("process.cancel");
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: { message: "Provider runtime timed out after 1800000 ms" },
    });
  });

  it("keeps the answer when its checkpoint fails", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [answer],
      send: refuseWrites(database, {
        target: "commit_ai_runtime_session_checkpoint",
        message: "generation changed",
      }),
    });
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: { message: "generation changed" },
      result: null,
    });
    const streamed = scenario.live.find(
      (event) => event.type === "message_completed",
    );
    const saved = (await scenario.storedMessages()).find(({ id }) =>
      id.endsWith(":assistant"),
    );
    expect(streamed?.text).toBeTruthy();
    expect(saved?.content).toMatchObject({
      metadata: { memex: { llm_message: { content: streamed?.text } } },
    });
    expect(await scenario.storedSessions()).toMatchObject([
      { generation: 0, bundle: null },
    ]);
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });
});

describe("ExecutionCoordinator retries", () => {
  const storedConnection = async (userId: string) => {
    const [row] = await database.query<{ status: string; validated: string }>(
      "select status, validated_at::text as validated from public.ai_runtime_connections where user_id = $1",
      [userId],
    );
    return row;
  };

  it("signs in again once for a summary, then asks the user to sign in", async () => {
    const scenario = await setupCoordinator(database, {
      request: summary,
      connection: subscription,
      turns: [signInRejected, signInRejected],
    });
    await scenario.run();
    expect(scenario.launches).toHaveLength(2);
    expect((await scenario.storedExecution()).status).toBe(
      "waiting_for_authentication",
    );
    expect((await storedConnection(scenario.userId)).status).toBe(
      "reauthentication_required",
    );
    const events = await scenario.storedEvents();
    expect(events.filter(({ type }) => type === "error")).toHaveLength(1);
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });

  it("confirms the credential when the second attempt of a summary works", async () => {
    const scenario = await setupCoordinator(database, {
      request: summary,
      connection: subscription,
      turns: [signInRejected, answer],
    });
    const before = await storedConnection(scenario.userId);
    await scenario.run();
    expect(scenario.launches).toHaveLength(2);
    expect((await scenario.storedExecution()).status).toBe("completed");
    const after = await storedConnection(scenario.userId);
    expect(after.status).toBe("connected");
    expect(after.validated).not.toBe(before.validated);
  });

  it("waits before it retries a rate limit, and stops the wait on a disconnect", async () => {
    const scenario = await setupCoordinator(database, {
      request: { ...summary, taskKind: "auto_tagging" },
      turns: [
        (process) => {
          process.line("stderr", "rate limit exceeded");
          process.end(1);
        },
      ],
    });
    const waits = () =>
      scenario.live.flatMap((event) =>
        event.type === "status" && event.message ? [event.message] : [],
      );
    await scenario.create();
    await expect.poll(waits).toHaveLength(1);
    const start = performance.now();
    scenario.coordinator.cancelConnection(
      scenario.userId,
      scenario.request.connectionId,
    );
    await scenario.settle();
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(scenario.launches).toHaveLength(1);
    expect(waits()).toEqual([
      expect.stringMatching(
        /^Provider rate-limited; retrying in [56] seconds \(1\/3\)\.$/,
      ),
    ]);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "interrupted",
      error: {
        code: "connection_revoked",
        message: "The provider connection was disconnected.",
        retryable: false,
      },
    });
  });
});
