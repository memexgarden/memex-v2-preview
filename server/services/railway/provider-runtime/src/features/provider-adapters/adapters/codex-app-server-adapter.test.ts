import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiExecution } from "../../core/types";
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from "@app/common/features/ai-runtime/types";
import {
  CodexAppServerAdapter,
  CodexProtocolSession,
} from "./codex-app-server-adapter";
import { CodexSessionStateStorage } from "../../provider-state/storage/codex-session-state-storage";
import type { ProviderLaunchContext } from "../types";
import { recordedCodexAnswer } from "../utils/test-codex-capture";

const MEMEX_SERVER = {
  id: "memex",
  name: "Memex",
  enabled: true,
  transport: "http",
  url: "http://127.0.0.1:1/mcp",
  metadata: { headers: { Authorization: "Bearer capability" } },
};

function createContext(
  overrides: {
    metadata?: Record<string, unknown>;
    nativeSessionId?: string;
    authMode?: "subscription" | "api_key";
    resultContract?: Record<string, unknown>;
    nativeHome?: string;
  } = {},
): ProviderLaunchContext {
  return {
    connection: { provider: "codex", authMode: overrides.authMode },
    credential: "the-key",
    nativeHome: overrides.nativeHome ?? "/native/home",
    workspace: "/workspace",
    session: { nativeSessionId: overrides.nativeSessionId },
    execution: {
      request: {
        input: { type: "text", text: "the question" },
        instructionProfile: { instructions: "" },
        sourcePackets: [],
        toolPolicy: {},
        metadata: overrides.metadata ?? {},
        mcpPolicy: { servers: [MEMEX_SERVER] },
        resultContract: overrides.resultContract ?? { type: "text" },
      },
    },
  } as unknown as ProviderLaunchContext;
}

/** A session with an open thread and, by default, a running turn. */
function startedSession(params: { withTurn?: boolean } = {}) {
  const session = new CodexProtocolSession(createContext());
  session.handleFrame({ id: "initialize", result: {} });
  session.handleFrame({ id: "thread", result: { thread: { id: "thread-1" } } });
  if (params.withTurn !== false) {
    session.handleFrame({ id: "turn", result: { turn: { id: "turn-1" } } });
  }
  return session;
}

afterEach(() => vi.useRealTimers());

describe("Codex launch and first messages", () => {
  it("turns off the local tools and sets the web search of the request", () => {
    const { launchSpec } = new CodexProtocolSession(createContext());
    const disabled = launchSpec.args.flatMap((arg, index) =>
      arg === "--disable" ? [launchSpec.args[index + 1]] : [],
    );

    expect(disabled).toEqual([
      "apps",
      "remote_plugin",
      "plugins",
      "shell_tool",
      "view_image",
      "image_generation",
      "multi_agent",
      "hooks",
    ]);
    expect(launchSpec.args[0]).toBe("app-server");
    expect(launchSpec.args.slice(-3)).toEqual([
      "agents.enabled=false",
      "-c",
      'web_search="live"',
    ]);
    expect(
      new CodexProtocolSession(
        createContext({ metadata: { webSearch: false } }),
      ).launchSpec.args.at(-1),
    ).toBe('web_search="disabled"');
    expect(launchSpec.env).toEqual({
      CODEX_HOME: "/native/home",
      CODEX_EXEC_SERVER_URL: "none",
    });
    expect(launchSpec.cwd).toBe("/workspace");
    expect(launchSpec.initialMessages).toEqual([
      expect.objectContaining({ id: "initialize", method: "initialize" }),
    ]);
  });

  it("starts a thread with only the injected MCP servers", () => {
    const session = new CodexProtocolSession(
      createContext({ metadata: { model: "model-a" } }),
    );

    const { outboundMessages } = session.handleFrame({ id: "initialize" });

    expect(outboundMessages).toEqual([
      {
        jsonrpc: "2.0",
        id: "thread",
        method: "thread/start",
        params: {
          cwd: "/workspace",
          model: "model-a",
          approvalPolicy: "on-request",
          sandbox: "read-only",
          config: {
            "features.code_mode.direct_only_tool_namespaces": ["mcp__memex__"],
            mcp_servers: {
              memex: {
                url: MEMEX_SERVER.url,
                http_headers: MEMEX_SERVER.metadata.headers,
                required: true,
                enabled_tools: ["read", "write"],
                default_tools_approval_mode: "approve",
              },
            },
          },
        },
      },
    ]);
  });

  it("leaves the account default model to Codex and resumes a saved thread", () => {
    const start = (context: ProviderLaunchContext) =>
      new CodexProtocolSession(context).handleFrame({ id: "initialize" })
        .outboundMessages?.[0] as {
        method: string;
        params: Record<string, unknown>;
      };

    expect(
      start(
        createContext({
          metadata: { model: AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID },
        }),
      ).params.model,
    ).toBeUndefined();
    const resumed = start(createContext({ nativeSessionId: "saved" }));
    expect(resumed.method).toBe("thread/resume");
    expect(resumed.params).toMatchObject({
      threadId: "saved",
      cwd: "/workspace",
      sandbox: "read-only",
      config: { mcp_servers: { memex: { required: true } } },
    });
  });

  it.each([
    [{}, undefined, null],
    [{ thinkingLevel: "high" }, "high", null],
    [{ thinkingLevel: "extreme" }, undefined, null],
    [
      { thinkingLevel: "none", speed: "fast", fastServiceTier: "priority" },
      "none",
      "priority",
    ],
    [{ speed: "standard", fastServiceTier: "priority" }, undefined, null],
  ])("starts the turn for the metadata %o", (metadata, effort, serviceTier) => {
    const session = new CodexProtocolSession(
      createContext({
        metadata,
        resultContract: { type: "json", schema: { type: "object" } },
      }),
    );

    const result = session.handleFrame({
      id: "thread",
      result: { thread: { id: "thread-1" } },
    });

    expect(result.nativeSessionId).toBe("thread-1");
    expect(result.outboundMessages).toEqual([
      {
        jsonrpc: "2.0",
        id: "turn",
        method: "turn/start",
        params: {
          threadId: "thread-1",
          input: [
            { type: "text", text: expect.stringContaining("the question") },
          ],
          effort,
          serviceTier,
          outputSchema: { type: "object" },
        },
      },
    ]);
  });
});

describe("Codex running turn", () => {
  it("interrupts the turn, also when stop came before the turn id", () => {
    const interrupt = {
      jsonrpc: "2.0",
      id: "cancel:turn-1",
      method: "turn/interrupt",
      params: { threadId: "thread-1", turnId: "turn-1" },
    };
    expect(startedSession().encodeCancel({} as AiExecution)).toEqual(interrupt);

    const early = startedSession({ withTurn: false });
    expect(early.encodeCancel({} as AiExecution)).toBeUndefined();
    expect(
      early.handleFrame({ id: "turn", result: { turn: { id: "turn-1" } } })
        .outboundMessages,
    ).toEqual([interrupt]);
  });

  it("steers the running turn and waits for the acknowledgement", async () => {
    const session = startedSession();

    const accepted = await session.prepareSteer("more");
    const command = accepted.command;
    expect(command).toMatchObject({
      method: "turn/steer",
      params: {
        threadId: "thread-1",
        expectedTurnId: "turn-1",
        input: [{ type: "text", text: "more" }],
      },
    });
    session.handleFrame({ id: command.id, result: {} });
    await expect(accepted.accepted).resolves.toBeUndefined();

    const rejected = await session.prepareSteer("more");
    session.handleFrame({
      id: rejected.command.id,
      error: { message: "turn ended" },
    });
    await expect(rejected.accepted).rejects.toThrow("turn ended");
  });

  it("stops waiting for an acknowledgement after ten seconds", async () => {
    vi.useFakeTimers();
    const { accepted } = await startedSession().prepareSteer("more");
    const failure = expect(accepted).rejects.toThrow(
      "Codex did not acknowledge the steering message",
    );

    await vi.advanceTimersByTimeAsync(10_000);

    await failure;
  });

  it("ends each steering wait when the run ends", async () => {
    const ended = "The run ended before Codex took the steering message";
    const running = startedSession();
    const { accepted } = await running.prepareSteer("more");
    running.close();
    await expect(accepted).rejects.toThrow(ended);

    const starting = startedSession({ withTurn: false });
    const steer = starting.prepareSteer("more");
    starting.close();
    await expect(steer).rejects.toThrow(ended);
  });

  it("steers the next turn as soon as Codex starts it", async () => {
    const session = new CodexProtocolSession(createContext());
    for (const id of ["initialize", "thread", "turn"] as const) {
      session.handleFrame(recordedCodexAnswer(id));
    }
    session.prepareFollowUpTurn("repair");
    const prepared = vi.fn();
    const steer = session.prepareSteer("more");
    void steer.then(prepared);
    await setImmediate();
    expect(prepared).not.toHaveBeenCalled();

    session.handleFrame(recordedCodexAnswer("turn"));

    expect((await steer).command.params).toMatchObject({
      threadId: "01a257e6-7237-7640-bd9f-752a1238ae79",
      expectedTurnId: "01a257e6-740d-7ef3-8e6e-7551897a053a",
    });
  });

  it("starts a follow-up turn in the same thread", () => {
    expect(startedSession().prepareFollowUpTurn("repair")).toMatchObject({
      method: "turn/start",
      params: {
        threadId: "thread-1",
        input: [{ type: "text", text: "repair" }],
      },
    });
    expect(
      new CodexProtocolSession(createContext()).prepareFollowUpTurn("repair"),
    ).toBeUndefined();
  });

  it("answers each approval in the form that Codex asked for", () => {
    const session = startedSession();
    const approvalOf = (frame: unknown) => {
      const [event] = session.handleFrame(frame).events;
      if (event.type !== "approval_requested") throw new Error(event.type);
      return event.approval.id;
    };
    const elicitation = approvalOf({
      id: 7,
      method: "mcpServer/elicitation/request",
      params: { _meta: { codex_approval_kind: "mcp_tool_call" } },
    });
    const command = approvalOf({
      id: 8,
      method: "item/mcpToolCall/requestApproval",
      params: {},
    });
    const encode = (approvalId: string, decision: "approved" | "rejected") =>
      session.encodeApproval({ approvalId, decision } as never);

    expect(encode(elicitation, "approved")).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result: { action: "accept", content: {} },
    });
    expect(encode(elicitation, "rejected")).toMatchObject({
      result: { action: "decline" },
    });
    expect(encode(command, "approved")).toEqual({
      jsonrpc: "2.0",
      id: 8,
      result: { decision: "accept" },
    });
  });

  it.each([
    ["interrupted", "interrupted"],
    ["cancelled", "cancelled"],
    ["exploded", "failed"],
  ])("ends a turn with the status %s as %s", (status, terminalStatus) => {
    expect(
      startedSession().handleFrame({
        method: "turn/completed",
        params: { turn: { status } },
      }),
    ).toMatchObject({ terminalStatus, events: [{ type: "error" }] });
  });

  it("reports a failed MCP tool with the text of the tool", () => {
    expect(
      startedSession().handleFrame({
        method: "item/completed",
        params: {
          item: {
            id: "call-1",
            type: "mcpToolCall",
            tool: "read",
            status: "failed",
            result: { content: [{ text: "no scope" }] },
          },
        },
      }).events,
    ).toEqual([
      {
        type: "tool_call_completed",
        result: expect.objectContaining({
          toolCallId: "call-1",
          status: "failed",
          error: {
            code: "mcp_failed",
            message: "no scope",
            retryable: false,
          },
        }),
      },
    ]);
  });
});

describe("CodexAppServerAdapter", () => {
  let nativeHome: string;
  beforeEach(async () => {
    nativeHome = await mkdtemp(join(tmpdir(), "memex-codex-adapter-"));
  });
  afterEach(() => rm(nativeHome, { recursive: true, force: true }));

  it("removes a saved local configuration and passes the key as a secret", async () => {
    for (const file of ["config.toml", "environments.toml", "auth.json"]) {
      await writeFile(join(nativeHome, file), "x");
    }
    const adapter = new CodexAppServerAdapter(
      "/bin/codex",
      new CodexSessionStateStorage(),
    );

    const { launchSpec } = adapter.createSession(
      createContext({ nativeHome, authMode: "api_key" }),
    );

    expect(launchSpec.command).toBe("/bin/codex");
    expect(launchSpec.secretEnv).toEqual({ OPENAI_API_KEY: "the-key" });
    expect(existsSync(join(nativeHome, "config.toml"))).toBe(false);
    expect(existsSync(join(nativeHome, "environments.toml"))).toBe(false);
    expect(existsSync(join(nativeHome, "auth.json"))).toBe(true);
    expect(
      adapter.createSession(
        createContext({ nativeHome, authMode: "subscription" }),
      ).launchSpec.secretEnv,
    ).toBeUndefined();
  });
});
