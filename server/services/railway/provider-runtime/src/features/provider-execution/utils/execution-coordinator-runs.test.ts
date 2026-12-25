import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chatCapture,
  setupCoordinator,
  toolFreeRequest,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";

const { validAnswer } = chatCapture;
const summaryRequest = toolFreeRequest({
  taskKind: "content_summary",
  instructionProfile: { id: "content_summary", version: "1", instructions: "" },
  toolPolicy: { approval: "provider_default", deniedToolNames: ["*"] },
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ExecutionCoordinator run order", () => {
  it("saves the message, runs the provider, checkpoints and stores the result", async () => {
    const scenario = setupCoordinator({
      turns: [(process) => process.answer(validAnswer)],
    });
    await scenario.run();
    expect(scenario.log).toMatchInlineSnapshot(`
      [
        "storage.getConnection",
        "storage.getThreadSessionConnectionId",
        "storage.resolveSession",
        "storage.createExecution",
        "storage.persistChatExecution initial",
        "chat.index",
        "storage.startExecutionAttempt",
        "storage.renewSessionLease",
        "event status running",
        "home.acquire",
        "workspace.acquire",
        "storage.getAuthorizedConnectionOwners",
        "process.start",
        "process.cancel",
        "event message_delta",
        "event citation",
        "event citation",
        "event citation",
        "event citation",
        "event citation",
        "event message_completed",
        "home.capture 3 without -",
        "storage.commitCheckpoint",
        "event checkpoint_created",
        "storage.persistChatExecution final",
        "chat.index",
        "event completed",
        "storage.updateExecution completed",
        "workspace.dispose",
        "home.dispose",
      ]
    `);
    expect(scenario.lastCall("commitCheckpoint")).toMatchInlineSnapshot(
      { leaseToken: expect.any(String) },
      `
      {
        "executionId": "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25",
        "expectedGeneration": 2,
        "lastSequence": 8,
        "leaseToken": Any<String>,
        "nativeSessionId": "native-2",
        "sessionId": "session-1",
        "stateBundleChecksum": "checksum-3",
        "stateBundlePath": "bundles/3",
      }
    `,
    );
    const chat = {
      userId: scenario.session.userId,
      threadId: scenario.session.memexThreadId,
    };
    expect(scenario.indexedChats).toEqual([chat, chat]);
    const { result, sourceEffects } = scenario.lastCall(
      "persistChatExecution",
    )!;
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "completed",
      result,
    });
    expect(result).toMatchObject({
      nativeSessionId: "native-2",
      committedStateGeneration: 3,
      stateChanges: sourceEffects,
    });
    expect(sourceEffects).toMatchInlineSnapshot(`
      {
        "contentEntityIds": [
          "ad526a1c-ee74-5d56-919f-b321e4b692b5",
        ],
        "contentProcessingRequestIds": [
          "2a6ba847-0450-4d6e-a08f-f7e1f2649ecb",
        ],
      }
    `);
  });

  it("runs a subscription on its lease and keeps the login files out of the checkpoint", async () => {
    const scenario = setupCoordinator({
      authMode: "subscription",
      turns: [(process) => process.answer(validAnswer)],
    });
    await scenario.run();
    expect(scenario.log.filter((entry) => !/^(event|storage)/.test(entry)))
      .toMatchInlineSnapshot(`
        [
          "chat.index",
          "credential.acquire",
          "home.acquire",
          "workspace.acquire",
          "process.start",
          "process.cancel",
          "credential.flush",
          "home.capture 3 without auth.json,credential-recovery.json",
          "chat.index",
          "workspace.dispose",
          "home.dispose",
          "credential.close",
        ]
      `);
  });

  it("gives a run with Memex tools a proxy with its own token, and revokes the token", async () => {
    const upstream = vi.fn(async () =>
      Response.json({}, { status: 503 }),
    ) as unknown as typeof fetch;
    const loopbackFetch = globalThis.fetch;
    vi.stubGlobal("fetch", upstream);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const scenario = setupCoordinator({
      request: chatCapture.request,
      turns: [
        async (process) => {
          const [server] = process.context.execution.request.mcpPolicy.servers!;
          const toolCall = { id: "tool-1", name: "mcp__memex__read" };
          process.events({ type: "tool_call_started", toolCall } as never);
          await loopbackFetch(server.url!, {
            method: "POST",
            headers: {
              ...(server.metadata?.headers as Record<string, string>),
              "content-type": "application/json",
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/x" }),
          });
          process.events({
            type: "tool_call_completed",
            result: {
              toolCallId: "tool-1",
              status: "failed",
              error: { message: "tool call failed" },
            },
          } as never);
        },
      ],
    });
    await scenario.run();
    expect(scenario.lastCall("issueMcpToken")).toMatchObject({
      scopes: ["api:read", "api:write"],
    });
    const [, init] = vi.mocked(upstream).mock.calls[0];
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer run-token",
    );
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: {
        code: "mcp_failed",
        message: "tool call failed (MCP upstream failed (HTTP 503))",
        retryable: false,
      },
    });
    expect(scenario.log.slice(-6)).toMatchInlineSnapshot(`
      [
        "storage.persistChatExecution final",
        "chat.index",
        "storage.releaseSessionLease",
        "workspace.dispose",
        "home.dispose",
        "storage.revokeMcpTokens",
      ]
    `);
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
    const scenario = setupCoordinator({
      turns: [
        (process) => {
          process.line("stderr", stderr);
          process.end(1);
        },
      ],
    });
    await scenario.run();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status,
      error,
    });
    // Clients see the error only after its status is stored.
    expect(
      scenario.log.slice(scenario.log.indexOf("process.start") + 1),
    ).toEqual([
      "storage.listCancelledExecutions",
      `storage.updateExecution ${status}`,
      ...(status === "failed" ? [] : [`event status ${status}`]),
      "event error",
      "storage.persistChatExecution final",
      "chat.index",
      "storage.releaseSessionLease",
      "workspace.dispose",
      "home.dispose",
    ]);
  });

  it("reports the provider's own error once, after the durable status", async () => {
    const scenario = setupCoordinator({
      turns: [
        (process) => {
          process.events({
            type: "error",
            error: { code: "internal_error", message: "boom", retryable: true },
          });
          process.end(0);
        },
      ],
    });
    await scenario.run();
    expect(scenario.live.filter((event) => event.type === "error")).toEqual([
      expect.objectContaining({
        error: { code: "internal_error", message: "boom", retryable: true },
      }),
    ]);
  });

  it("marks a run that ended during a tool call as an unknown outcome", async () => {
    const scenario = setupCoordinator({
      turns: [
        (process) => {
          process.events({
            type: "tool_call_started",
            toolCall: { id: "tool-1", name: "write" },
          } as never);
          process.end(0);
        },
      ],
    });
    await scenario.run();
    expect(scenario.lastCall("updateExecution")).toMatchInlineSnapshot(
      { userId: expect.any(String), executionId: expect.any(String) },
      `
      {
        "error": {
          "code": "outcome_unknown",
          "message": "Provider runtime ended with unresolved tool calls: tool-1 One or more tool outcomes are unknown; review before retrying.",
          "retryable": false,
        },
        "executionId": Any<String>,
        "status": "outcome_unknown",
        "userId": Any<String>,
      }
    `,
    );
  });

  it("reports a run that reached its time limit", async () => {
    const scenario = setupCoordinator({
      turns: [(process) => process.end(null, true)],
    });
    await scenario.run();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: { message: "Provider runtime timed out after 1800000 ms" },
    });
  });

  it("keeps the answer when its checkpoint fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const scenario = setupCoordinator({
      turns: [(process) => process.answer(validAnswer)],
      storage: {
        commitCheckpoint: () => {
          throw new Error("generation changed");
        },
      },
    });
    await scenario.run();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: { message: "generation changed" },
    });
    const saved = scenario.lastCall("persistChatExecution")!;
    expect(saved.assistantText).toBe(
      scenario.live.find((event) => event.type === "message_completed")?.text,
    );
    expect(saved).toMatchObject({
      result: undefined,
      committedStateGeneration: 2,
    });
    expect(scenario.log).toContain("storage.releaseSessionLease");
  });
});

describe("ExecutionCoordinator retries", () => {
  it("signs in again once for a summary, then asks the user to sign in", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const rejected = (process: ScriptedProcess) => {
      process.line("stderr", "401 unauthorized");
      process.end(1);
    };
    const scenario = setupCoordinator({
      request: summaryRequest,
      authMode: "subscription",
      turns: [rejected, rejected],
    });
    await scenario.run();
    expect(scenario.log).toMatchInlineSnapshot(`
      [
        "storage.getConnection",
        "storage.getThreadSessionConnectionId",
        "storage.resolveSession",
        "storage.createExecution",
        "storage.persistChatExecution initial",
        "chat.index",
        "storage.startExecutionAttempt",
        "storage.renewSessionLease",
        "event status running",
        "credential.acquire",
        "home.acquire",
        "workspace.acquire",
        "storage.getAuthorizedConnectionOwners",
        "process.start",
        "storage.listCancelledExecutions",
        "credential.flush",
        "storage.releaseSessionLease",
        "workspace.dispose",
        "home.dispose",
        "credential.close",
        "storage.startExecutionAttempt",
        "storage.renewSessionLease",
        "credential.acquire to validate",
        "home.acquire",
        "workspace.acquire",
        "event status running",
        "storage.getAuthorizedConnectionOwners",
        "process.start",
        "storage.listCancelledExecutions",
        "credential.flush",
        "storage.updateExecution waiting_for_authentication",
        "event status waiting_for_authentication",
        "event error",
        "credential.requireReauthentication",
        "storage.persistChatExecution final",
        "chat.index",
        "storage.releaseSessionLease",
        "workspace.dispose",
        "home.dispose",
        "credential.close",
      ]
    `);
  });

  it("confirms the credential when the second attempt of a summary works", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const scenario = setupCoordinator({
      request: summaryRequest,
      authMode: "subscription",
      turns: [
        (process) => {
          process.line("stderr", "401 unauthorized");
          process.end(1);
        },
        (process) => process.answer(validAnswer),
      ],
    });
    await scenario.run();
    expect(scenario.log).toContain("credential.confirmValidation");
    expect(scenario.lastCall("updateExecution")?.status).toBe("completed");
  });

  it("waits before it retries a rate limit, and stops the wait on a disconnect", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const scenario = setupCoordinator({
      request: toolFreeRequest({
        taskKind: "auto_tagging",
        toolPolicy: { approval: "provider_default", deniedToolNames: ["*"] },
      }),
      turns: [
        (process) => {
          process.line("stderr", "rate limit exceeded");
          process.end(1);
        },
      ],
    });
    await scenario.create();
    await expect
      .poll(() =>
        scenario.live.some(
          (event) => event.type === "status" && Boolean(event.message),
        ),
      )
      .toBe(true);
    scenario.coordinator.cancelConnection(
      scenario.request.userId,
      scenario.request.connectionId,
    );
    await scenario.settle();
    expect(scenario.processes).toHaveLength(1);
    expect(
      scenario.live.flatMap((event) =>
        event.type === "status" && event.message ? [event.message] : [],
      ),
    ).toMatchInlineSnapshot(`
      [
        "Provider rate-limited; retrying in 5 seconds (1/3).",
      ]
    `);
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "interrupted",
      error: {
        code: "connection_revoked",
        message: "The provider connection was disconnected.",
        retryable: false,
      },
    });
  });
});
