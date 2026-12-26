import { Effect } from "effect";
import { getEventListeners } from "node:events";
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from "@app/common/features/ai-runtime/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { ProviderModelCatalog } from "./provider-model-catalog";
import {
  ScriptedProcessExecutor,
  type ProcessScript,
} from "./test-scripted-process";

const COMMANDS = {
  codex: "codex-bin",
  claude: "claude-bin",
  grok: "grok-bin",
  muse: "muse-bin",
  kimi: "kimi-bin",
  qwen: "qwen-bin",
};
const NATIVE_HOME = "/native/home";

function connection(
  provider: AiRuntimeConnection["provider"],
  authMode: AiRuntimeConnection["authMode"],
): AiRuntimeConnection {
  return {
    id: "connection-1",
    userId: "user-1",
    provider,
    authMode,
    status: "connected",
  } as AiRuntimeConnection;
}

function createCatalog(script: ProcessScript = {}) {
  const processes = new ScriptedProcessExecutor(script);
  const catalog = new ProviderModelCatalog(processes, COMMANDS);
  const list = (params: Parameters<typeof catalog.list>[0]) =>
    runRuntimeEffect(catalog.list(params));
  return { catalog: { list }, processes };
}

function stubFetch(response: { status?: number; body?: unknown }) {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify(response.body ?? {}), {
        status: response.status ?? 200,
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ProviderModelCatalog admission", () => {
  it("rejects a connection that is not connected", async () => {
    const { catalog, processes } = createCatalog();

    await expect(
      catalog.list({
        connection: {
          ...connection("codex", "api_key"),
          status: "reauthentication_required",
        },
        credential: "key",
      }),
    ).rejects.toThrow("Runtime connection is not connected");
    expect(processes.launches).toEqual([]);
  });

  it.each(["codex", "claude", "muse"] as const)(
    "needs the credential owner's home for a %s subscription",
    async (provider) => {
      await expect(
        createCatalog().catalog.list({
          connection: connection(provider, "subscription"),
          credential: "bundle",
        }),
      ).rejects.toThrow(
        "Subscription model discovery requires the credential owner",
      );
    },
  );

  it("does not discover OpenRouter models or Qwen subscription models", async () => {
    const { catalog } = createCatalog();

    await expect(
      catalog.list({
        connection: connection("openrouter", "api_key"),
        credential: "key",
      }),
    ).rejects.toThrow("shared openrouter_models catalog");
    await expect(
      catalog.list({
        connection: connection("qwen", "subscription"),
        credential: "bundle",
        nativeHome: NATIVE_HOME,
      }),
    ).rejects.toThrow("Qwen does not support subscription login");
  });
});

describe("Codex models", () => {
  const codexPages =
    (pages: Record<string, unknown>): ProcessScript["answer"] =>
    (message) => {
      if (message.id === "initialize-model-catalog") {
        return ["not json", { id: message.id, result: {} }];
      }
      if (message.id !== "list-models") return [];
      const { cursor } = message.params as { cursor?: string };
      return [{ id: "list-models", result: pages[cursor ?? "first"] }];
    };

  it("reads each page of the native catalog and stops the process", async () => {
    const { catalog, processes } = createCatalog({
      answer: codexPages({
        first: {
          data: [
            {
              model: "model-a",
              displayName: "Model A",
              isDefault: true,
              supportedReasoningEfforts: [{ reasoningEffort: "low" }, "none"],
              serviceTiers: [{ id: "priority", name: "Fast" }],
            },
            { model: "hidden", hidden: true },
          ],
          nextCursor: "next",
        },
        next: { data: [{ id: "model-b", name: "Model B" }] },
      }),
    });

    const models = await catalog.list({
      connection: connection("codex", "subscription"),
      credential: "bundle",
      nativeHome: NATIVE_HOME,
    });

    expect(models).toEqual([
      {
        id: "model-a",
        name: "Model A",
        provider: "codex",
        isDefault: true,
        supportsThinking: true,
        metadata: {
          supportedReasoningEfforts: ["low", "none"],
          supportsNoThinking: true,
          supportsFastMode: true,
          fastServiceTier: "priority",
        },
      },
      {
        id: "model-b",
        name: "Model B",
        provider: "codex",
        isDefault: false,
        supportsThinking: false,
        metadata: {
          supportedReasoningEfforts: [],
          supportsNoThinking: true,
          supportsFastMode: false,
        },
      },
    ]);
    expect(processes.launches[0]).toMatchObject({
      command: "codex-bin",
      args: ["app-server"],
      cwd: NATIVE_HOME,
      env: { CODEX_HOME: NATIVE_HOME },
      secretEnv: undefined,
    });
    expect(processes.running).toBe(0);
  });

  it("keeps only the models of the API key and removes the temporary home", async () => {
    const fetchMock = stubFetch({ body: { data: [{ id: "model-b" }] } });
    const { catalog, processes } = createCatalog({
      answer: codexPages({
        first: { data: [{ model: "model-a" }, { model: "model-b" }] },
      }),
    });
    const onNativeHomeUpdated = vi.fn((home: string) =>
      Effect.sync(() => expect(existsSync(home)).toBe(true)),
    );

    const models = await catalog.list({
      connection: connection("codex", "api_key"),
      credential: "openai-key",
      onNativeHomeUpdated,
    });

    expect(models.map((model) => model.id)).toEqual(["model-b"]);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.openai.com/v1/models");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: "Bearer openai-key",
    });
    expect(processes.launches[0].secretEnv).toEqual({
      OPENAI_API_KEY: "openai-key",
    });
    const home = onNativeHomeUpdated.mock.calls[0][0];
    expect(processes.launches[0].cwd).toBe(home);
    expect(existsSync(home)).toBe(false);
  });

  it("fails on a repeated cursor and on an error frame", async () => {
    const list = (script: ProcessScript) =>
      createCatalog(script).catalog.list({
        connection: connection("codex", "subscription"),
        credential: "bundle",
        nativeHome: NATIVE_HOME,
      });

    await expect(
      list({
        answer: codexPages({
          first: { data: [], nextCursor: "again" },
          again: { data: [], nextCursor: "again" },
        }),
      }),
    ).rejects.toThrow("Codex model catalog repeated a pagination cursor");
    await expect(
      list({
        answer: () => [{ id: "list-models", error: { message: "sign in" } }],
      }),
    ).rejects.toThrow("sign in");
  });

  it("reports the plain stderr text when the process ends early", async () => {
    const { catalog } = createCatalog({
      prints: {
        lines: [{ channel: "stderr", line: "\u001b[31mbroken\u001b[0m" }],
        exitCode: 1,
      },
    });

    await expect(
      catalog.list({
        connection: connection("codex", "subscription"),
        credential: "bundle",
        nativeHome: NATIVE_HOME,
      }),
    ).rejects.toThrow(/^broken$/);
  });

  it("stops a silent process after 20 seconds", async () => {
    vi.useFakeTimers();
    const { catalog, processes } = createCatalog();
    const result = catalog.list({
      connection: connection("codex", "subscription"),
      credential: "bundle",
      nativeHome: NATIVE_HOME,
    });
    const failure = expect(result).rejects.toThrow(
      "Provider model discovery timed out",
    );

    await vi.advanceTimersByTimeAsync(19_999);
    expect(processes.running).toBe(1);
    await vi.advanceTimersByTimeAsync(1);

    await failure;
    expect(processes.running).toBe(0);
  });
});

describe("Claude models", () => {
  it("reads the models of an API key", async () => {
    const fetchMock = stubFetch({
      body: { data: [{ id: "a", display_name: "A" }, {}, { id: "b" }] },
    });
    const controller = new AbortController();

    const models = await createCatalog().catalog.list({
      connection: connection("claude", "api_key"),
      credential: "claude-key",
      signal: controller.signal,
    });

    expect(models).toEqual([
      expect.objectContaining({ id: "a", name: "A", isDefault: true }),
      expect.objectContaining({ id: "b", name: "b", isDefault: false }),
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/models?limit=1000");
    expect(init.headers).toEqual({
      "x-api-key": "claude-key",
      "anthropic-version": "2023-06-01",
    });
    controller.abort();
    expect(init.signal?.aborted).toBe(true);
  });

  it("reads the account models and the account-wide fast mode blocker", async () => {
    const { catalog, processes } = createCatalog({
      answer: () => [
        { type: "system" },
        {
          type: "control_response",
          response: {
            request_id: "list-models",
            subtype: "success",
            response: {
              fast_mode_disabled_reason: "free",
              models: [
                {
                  value: "default",
                  resolvedModel: "resolved",
                  supportsEffort: true,
                  supportsFastMode: true,
                },
                { value: "small", displayName: "Small" },
              ],
            },
          },
        },
      ],
    });

    const models = await catalog.list({
      connection: connection("claude", "subscription"),
      credential: "bundle",
      nativeHome: NATIVE_HOME,
    });

    expect(models).toEqual([
      {
        id: AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
        name: "Claude account default (resolved)",
        provider: "claude",
        isDefault: true,
        usesProviderAccountDefault: true,
        supportsThinking: true,
        metadata: {
          canonicalModelId: "resolved",
          supportsFastMode: false,
          fastModeUnavailableReason: "free",
        },
      },
      {
        id: "small",
        name: "Small",
        provider: "claude",
        isDefault: false,
        usesProviderAccountDefault: false,
        supportsThinking: false,
        metadata: { supportsFastMode: false },
      },
    ]);
    expect(processes.launches[0]).toMatchObject({
      command: "claude-bin",
      env: { CLAUDE_CONFIG_DIR: NATIVE_HOME, CLAUDE_CODE_NO_AUTO_UPDATE: "1" },
    });
    expect(processes.launches[0].args.slice(-2)).toEqual([
      "--settings",
      '{"fastMode":true}',
    ]);
    expect(processes.running).toBe(0);
  });

  it("reports the error of the Claude client", async () => {
    const { catalog } = createCatalog({
      answer: () => [
        {
          type: "control_response",
          response: {
            request_id: "list-models",
            subtype: "error",
            error: "not signed in",
          },
        },
      ],
    });

    await expect(
      catalog.list({
        connection: connection("claude", "subscription"),
        credential: "bundle",
        nativeHome: NATIVE_HOME,
      }),
    ).rejects.toThrow("not signed in");
  });
});

describe("Kimi, Qwen, Grok and Muse models", () => {
  it.each([
    ["kimi", { models: ["k1", { id: "k2", name: "K2" }] }],
    ["qwen", { data: [{ id: "k1" }, { id: "k2", display_name: "K2" }] }],
  ] as const)("reads the %s models of an API key", async (provider, body) => {
    const fetchMock = stubFetch({ body });

    const models = await createCatalog().catalog.list({
      connection: connection(provider, "api_key"),
      credential: "raw-key",
    });

    expect(models).toEqual([
      expect.objectContaining({
        id: "k1",
        name: "k1",
        isDefault: true,
        provider,
      }),
      expect.objectContaining({ id: "k2", name: "K2", isDefault: false }),
    ]);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/v1\/models$/);
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: "Bearer raw-key",
    });
  });

  it("reports a rejected API key", async () => {
    stubFetch({ status: 401 });
    const { catalog } = createCatalog();
    const list = (provider: "kimi" | "claude" | "codex") =>
      catalog.list({
        connection: connection(provider, "api_key"),
        credential: "bad",
      });

    await expect(list("kimi")).rejects.toThrow(
      "kimi rejected the model catalog request",
    );
    await expect(list("claude")).rejects.toThrow(
      "Anthropic rejected the model catalog request",
    );
    await expect(list("codex")).rejects.toThrow(
      "OpenAI model catalog returned HTTP 401",
    );
  });

  it("reads the Kimi subscription models from a new session", async () => {
    const onNativeHomeUpdated = vi.fn(() => Effect.void);
    const { catalog, processes } = createCatalog({
      answer: (message) =>
        message.method === "initialize"
          ? [{ id: message.id, result: {} }]
          : [
              {
                id: message.id,
                result: {
                  configOptions: [
                    {
                      id: "model",
                      currentValue: "k1",
                      options: [{ value: "k1", name: "K1" }, { value: "k2" }],
                    },
                    {
                      id: "thinking",
                      options: [{ value: "off" }, { value: "high" }],
                    },
                  ],
                },
              },
            ],
    });

    const models = await catalog.list({
      connection: connection("kimi", "subscription"),
      credential: "bundle",
      nativeHome: NATIVE_HOME,
      onNativeHomeUpdated,
    });

    expect(models).toEqual([
      expect.objectContaining({
        id: "k1",
        name: "K1",
        isDefault: true,
        metadata: {
          supportsNoThinking: true,
          supportedReasoningEfforts: ["none", "high"],
          supportsFastMode: false,
        },
      }),
      expect.objectContaining({
        id: "k2",
        name: "k2",
        isDefault: false,
        metadata: { supportsFastMode: false },
      }),
    ]);
    expect(processes.received[1]).toMatchObject({
      method: "session/new",
      params: { cwd: NATIVE_HOME, mcpServers: [] },
    });
    expect(onNativeHomeUpdated).toHaveBeenCalledWith(NATIVE_HOME);
    expect(processes.running).toBe(0);
  });

  it.each([
    ["JSON", '{"models":[{"id":"grok-a"},"grok-b","other"]}'],
    ["text", "Available:\n * \u001b[1mgrok-a\u001b[0m\n * grok-b"],
  ])("reads the Grok models from %s output", async (_format, output) => {
    const { catalog, processes } = createCatalog({
      prints: {
        lines: output
          .split("\n")
          .map((line) => ({ channel: "stdout" as const, line })),
        exitCode: 0,
      },
    });

    const models = await catalog.list({
      connection: connection("grok", "api_key"),
      credential: "xai-key",
    });

    expect(models.map(({ id, isDefault }) => [id, isDefault])).toEqual([
      ["grok-a", true],
      ["grok-b", false],
    ]);
    expect(processes.launches[0]).toMatchObject({
      command: "grok-bin",
      args: ["models"],
      secretEnv: { XAI_API_KEY: "xai-key" },
    });
  });

  it("reports the output of a failed Grok command", async () => {
    const { catalog } = createCatalog({
      prints: {
        lines: [{ channel: "stderr", line: "no account for grok-a" }],
        exitCode: 2,
      },
    });

    await expect(
      catalog.list({
        connection: connection("grok", "api_key"),
        credential: "xai-key",
      }),
    ).rejects.toThrow(/^no account for grok-a$/);
  });

  it("reads the Muse models from its session host", async () => {
    const { catalog, processes } = createCatalog({
      answer: (message) =>
        message.id
          ? [
              {
                id: message.id,
                result:
                  message.method === "model/list"
                    ? {
                        source: "live",
                        models: [
                          {
                            modelId: "m1",
                            displayLabel: "M1",
                            isDefault: true,
                            contextLimit: 1000,
                            variants: ["none", "high"],
                            defaultReasoningEffort: "high",
                          },
                        ],
                      }
                    : {},
              },
            ]
          : [],
    });

    const models = await catalog.list({
      connection: connection("muse", "api_key"),
      credential: "meta-key",
      nativeHome: NATIVE_HOME,
    });

    expect(models).toEqual([
      {
        id: "m1",
        name: "M1",
        provider: "muse",
        isDefault: true,
        contextWindowTokens: 1000,
        supportsThinking: true,
        metadata: {
          catalogSource: "live",
          supportsFastMode: false,
          supportedReasoningEfforts: ["none", "high"],
          supportsNoThinking: true,
          defaultReasoningEffort: "high",
        },
      },
    ]);
    expect(processes.launches[0]).toMatchObject({
      command: "muse-bin",
      secretEnv: { META_API_KEY: "meta-key" },
    });
    expect(processes.running).toBe(0);
  });
});

describe("discovery deadlines", () => {
  it("releases a silent command on caller cancellation", async () => {
    vi.useFakeTimers();
    const { catalog, processes } = createCatalog();
    const controller = new AbortController();
    const result = catalog.list({
      connection: connection("codex", "subscription"),
      credential: "",
      nativeHome: NATIVE_HOME,
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(processes.running).toBe(1);
    controller.abort();
    await expect(result).rejects.toBe(controller.signal.reason);
    expect(processes.running).toBe(0);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts a slow catalog and ignores a late API response", async () => {
    vi.useFakeTimers();
    const { catalog, processes } = createCatalog();
    const pending = Promise.withResolvers<Response>();
    const request = vi.fn(
      (_url: string, _init: RequestInit) => pending.promise,
    );
    vi.stubGlobal("fetch", request);
    const result = catalog.list({
      connection: connection("codex", "api_key"),
      credential: "",
      nativeHome: NATIVE_HOME,
    });
    const failure = expect(result).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(19_999);
    const signal = request.mock.calls[0][1].signal;
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    expect(signal?.aborted).toBe(true);
    const late = new Response();
    const read = vi.spyOn(late, "json");
    pending.resolve(late);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).not.toHaveBeenCalled();
    expect(processes.launches).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
