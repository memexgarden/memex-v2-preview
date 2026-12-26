import { writeFileSync } from "node:fs";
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
import { CodexProcess } from "./test-codex-process";
import {
  setupCoordinator,
  type CoordinatorOptions,
} from "./test-execution-coordinator-scenario";
import {
  chatCapture,
  refuseWrites,
  subscriptionCredential,
} from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { request, validAnswer } = chatCapture;
const answer = (process: CodexProcess) => process.answer(validAnswer);
const tagging: Partial<AiExecutionRequest> = {
  taskKind: "auto_tagging",
  toolPolicy: { approval: "provider_default", deniedToolNames: ["*"] },
};
const delays = vi.hoisted(() => [] as number[]);
// Records each retry delay and does not wait for it.
vi.mock("node:timers/promises", () => ({
  setTimeout: async (
    milliseconds: number,
    _value: unknown,
    options: { signal: AbortSignal },
  ) => {
    options.signal.throwIfAborted();
    delays.push(milliseconds);
  },
}));
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

/** Runs `before` when the runtime sends a write, and then refuses or does it. */
const interceptWrite =
  (
    target: string,
    before: () => void,
    send: CoordinatorOptions["send"] = database.answer,
  ): CoordinatorOptions["send"] =>
  async (sent) => {
    if (sent.method === "POST" && sent.url.includes(`/${target}`)) before();
    return send(sent);
  };

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
beforeEach(() => {
  delays.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("ExecutionCoordinator admission safeguards", () => {
  it("saves no run that a shutdown overtakes", async () => {
    const shutdown = () =>
      void runRuntimeEffect(scenario.coordinator.shutdown());
    const scenario = await setupCoordinator(database, {
      send: interceptWrite("ai_runtime_sessions", shutdown),
    });
    await expect(scenario.create()).rejects.toThrow(
      "Provider runtime is shutting down",
    );
    expect(await scenario.storedExecution()).toBeUndefined();
  });

  it("does not replace a chat when a shutdown overtakes the restart", async () => {
    const shutdown = () =>
      void runRuntimeEffect(scenario.coordinator.shutdown());
    const scenario = await setupCoordinator(database, {
      turns: [answer],
      send: interceptWrite("resolve_ai_runtime_conversation_restart", shutdown),
    });
    await scenario.run();
    const before = await scenario.storedMessages();
    const restart = scenario.nextRequest({
      conversationRestart: {
        messageId: `${scenario.request.executionId}:user`,
      },
    });
    await expect(scenario.create(restart)).rejects.toThrow(
      "Provider runtime is shutting down",
    );
    expect(await scenario.storedExecution(restart.executionId)).toBeUndefined();
    expect(await scenario.storedMessages()).toEqual(before);
  });
});

describe("ExecutionCoordinator run safeguards", () => {
  it("gives the provider the sources of the request", async () => {
    const scenario = await setupCoordinator(database, { turns: [answer] });
    await scenario.run();
    const [input] = scenario.processes[0].turnInputs;
    expect(request.sourcePackets.length).toBeGreaterThan(0);
    for (const { segments } of request.sourcePackets) {
      expect(input).toContain(JSON.stringify(segments[0].text));
    }
  });

  it("does not save a checkpoint that the provider cannot resume", async () => {
    const write = CodexProcess.prototype.write;
    vi.spyOn(CodexProcess.prototype, "write").mockImplementation(function (
      this: CodexProcess,
      message,
    ) {
      if ((message as { method?: string }).method !== "thread/start")
        return write.call(this, message);
      // It gives an answer, but no thread.
      this.answer(validAnswer);
    });
    const scenario = await setupCoordinator(database);
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: {
        message: "Provider checkpoint is missing its native session ID",
      },
    });
    expect(scenario.savedStates.size).toBe(0);
    expect(await scenario.storedSessions()).toMatchObject([
      { generation: 0, bundle: null },
    ]);
  });

  it("reports a disconnect and not the error that it caused", async () => {
    const target = "commit_ai_runtime_session_checkpoint";
    const disconnect = () =>
      scenario.coordinator.cancelConnection(
        scenario.userId,
        scenario.request.connectionId,
      );
    const scenario = await setupCoordinator(database, {
      turns: [answer],
      send: interceptWrite(
        target,
        disconnect,
        refuseWrites(database, { target, message: "generation changed" }),
      ),
    });
    await scenario.run();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "interrupted",
      error: { code: "connection_revoked" },
    });
  });

  it("keeps the outcome when a login that changed at the end cannot be saved", async () => {
    const run = async (message: string) => {
      const renewLogin = () =>
        writeFileSync(
          join(scenario.launches[0].env.CODEX_HOME!, "auth.json"),
          JSON.stringify({
            tokens: { access_token: "access-2", refresh_token: "refresh-2" },
          }),
        );
      const scenario = await setupCoordinator(database, {
        connection: {
          authMode: "subscription",
          credential: subscriptionCredential,
        },
        turns: [answer],
        send: interceptWrite(
          "commit_ai_runtime_session_checkpoint",
          renewLogin,
          refuseWrites(database, {
            target: "update_ai_runtime_subscription_auth",
            message,
          }),
        ),
      });
      await scenario.run();
      expect((await scenario.storedExecution()).status).toBe("completed");
    };
    await run("oauth token expired");
    expect(console.error).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      "[provider-runtime] credential_cleanup_authentication_failed",
      expect.anything(),
    );
    await run("disk is full");
    expect(console.error).toHaveBeenCalledWith(
      "Provider execution lifecycle failed",
      expect.objectContaining({ error: "disk is full" }),
    );
  });
});

describe("ExecutionCoordinator retry safeguards", () => {
  it("retries a rate limit three times, with a longer wait each time", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const limited = (process: CodexProcess) => {
      process.line("stderr", "rate limit exceeded");
      process.end(1);
    };
    const scenario = await setupCoordinator(database, {
      request: tagging,
      turns: Array.from({ length: 6 }, () => limited),
    });
    await scenario.run();
    expect(delays).toEqual([5_000, 10_000, 20_000]);
    expect(scenario.launches).toHaveLength(4);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "waiting_for_quota",
      error: { code: "rate_limited", retryable: true },
    });
  });

  it("does not run a task again after its answer was published", async () => {
    const scenario = await setupCoordinator(database, {
      request: tagging,
      turns: Array.from({ length: 6 }, () => answer),
      send: refuseWrites(database, {
        target: "commit_ai_runtime_session_checkpoint",
        message: "429 rate limit",
      }),
    });
    await scenario.run();
    expect(scenario.launches).toHaveLength(1);
    expect(delays).toEqual([]);
  });
});
