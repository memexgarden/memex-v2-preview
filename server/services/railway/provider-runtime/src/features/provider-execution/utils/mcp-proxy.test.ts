import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AI_RUNTIME_SOURCE_PROTOCOL_HEADER,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { ExecutionMcpProxy } from "./mcp-proxy";
import {
  ProviderExecutionSourceRegistry,
  type RegisteredSourceDelta,
} from "./source-registry";

const SOURCE_CALL = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "read",
    arguments: { path: "library.inspect_contents", input: {} },
  },
};
const ORDINARY_CALL = {
  ...SOURCE_CALL,
  params: { name: "read", arguments: { path: "tags.search", input: {} } },
};

function sourceResult(overrides: {
  envelope?: Record<string, unknown>;
  structuredContent?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  isError?: boolean;
}) {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: {
      isError: overrides.isError,
      content: [{ type: "text", text: "summary" }],
      structuredContent: overrides.structuredContent ?? {
        found: true,
        sources: [
          {
            contentEntityId: "content-1",
            title: "Title",
            url: "https://example.com/a",
            chunks: [
              {
                contentEntityId: "chunk-1",
                text: "the source text",
                url: "https://example.com/a#1",
              },
            ],
          },
        ],
        annotations: [],
      },
      _meta: overrides.meta ?? {
        keep: "me",
        [AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]: {
          version: AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
          sourceIds: ["chunk-1"],
          contentEntityIds: ["content-1"],
          contentProcessingRequestIds: ["job-1"],
          ...overrides.envelope,
        },
      },
    },
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "x-private": "secret" },
  });
}

const open: ExecutionMcpProxy[] = [];

async function startProxy(
  upstream: (url: URL, init: RequestInit) => Promise<Response>,
  options: { now?: () => number } = {},
) {
  const registry = new ProviderExecutionSourceRegistry([]);
  const effects: RegisteredSourceDelta[] = [];
  const upstreamFetch = vi.fn(upstream);
  const proxy = await runRuntimeEffect(
    ExecutionMcpProxy.start({
      executionId: "execution-1",
      upstreamMcpUrl: "https://mcp.example/mcp",
      upstreamAuthorization: "Bearer upstream",
      grantedScopes: ["api:read"],
      registry,
      onSourceEffect: async (effect) => void effects.push(effect),
      fetch: upstreamFetch as unknown as typeof fetch,
      ...options,
    }),
  );
  open.push(proxy);
  const send = (body: unknown, init: RequestInit = {}) =>
    fetch(proxy.url, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      ...init,
      headers: {
        authorization: proxy.authorizationHeader,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...init.headers,
      },
    });
  return { proxy, registry, effects, upstreamFetch, send };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  await Promise.all(
    open.splice(0).map((proxy) => runRuntimeEffect(proxy.close)),
  );
  vi.restoreAllMocks();
});

describe("ExecutionMcpProxy access", () => {
  it.each([
    "http://mcp.example/mcp",
    "https://user:pass@mcp.example/mcp",
    "https://mcp.example/mcp?token=1",
  ])("rejects the upstream %s", async (upstreamMcpUrl) => {
    await expect(
      runRuntimeEffect(
        ExecutionMcpProxy.start({
          executionId: "execution-1",
          upstreamMcpUrl,
          upstreamAuthorization: "Bearer upstream",
          grantedScopes: [],
          registry: new ProviderExecutionSourceRegistry([]),
          onSourceEffect: async () => undefined,
        }),
      ),
    ).rejects.toThrow("Provider MCP upstream must be a fixed credential-free");
  });

  it("accepts only its own capability until it expires or is revoked", async () => {
    let now = 0;
    const { proxy, send, upstreamFetch } = await startProxy(
      async () => jsonResponse({}),
      { now: () => now },
    );

    const wrong = await send(ORDINARY_CALL, {
      headers: { authorization: "Bearer guess" },
    });
    expect(wrong.status).toBe(401);
    expect(proxy.takeTransportFailure()).toBe("Unauthorized (HTTP 401)");
    expect(proxy.takeTransportFailure()).toBeUndefined();

    expect((await send(ORDINARY_CALL)).status).toBe(200);
    now = 35 * 60_000;
    expect((await send(ORDINARY_CALL)).status).toBe(401);
    now = 0;
    proxy.revoke();
    expect((await send(ORDINARY_CALL)).status).toBe(401);
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
  });

  it("answers invalid requests without the upstream", async () => {
    const { proxy, send, upstreamFetch } = await startProxy(async () =>
      jsonResponse({}),
    );
    const headers = { authorization: proxy.authorizationHeader };

    expect(
      (await fetch(proxy.url.replace("/mcp", "/other"), { headers })).status,
    ).toBe(404);
    expect((await fetch(proxy.url, { headers })).status).toBe(405);
    expect((await fetch(proxy.url, { headers, method: "PUT" })).status).toBe(
      405,
    );
    expect((await fetch(proxy.url, { headers, method: "DELETE" })).status).toBe(
      200,
    );
    expect(
      (await send(ORDINARY_CALL, { headers: { "content-type": "text/plain" } }))
        .status,
    ).toBe(415);
    expect(
      (
        await send(ORDINARY_CALL, {
          headers: { "mcp-protocol-version": "1999-01-01" },
        })
      ).status,
    ).toBe(400);
    expect((await send("{")).status).toBe(400);
    const tooLarge = "x".repeat(1024 * 1024 + 1);
    expect((await send(tooLarge)).status).toBe(413);
    // A streamed body has no content length.
    const streamed = { body: new Blob([tooLarge]).stream(), duplex: "half" };
    expect((await send("", streamed as RequestInit)).status).toBe(413);
    expect((await send([SOURCE_CALL])).status).toBe(400);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("answers the tool list itself with the granted scopes", async () => {
    const { send, upstreamFetch } = await startProxy(async () =>
      jsonResponse({}),
    );
    const listTools = { jsonrpc: "2.0", id: 7, method: "tools/list" };

    const body = (await (await send(listTools)).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(body.result.tools.map((tool) => tool.name)).toEqual(["read"]);
    expect(
      (await send(listTools, { headers: { accept: "application/json" } }))
        .status,
    ).toBe(406);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });
});

describe("ExecutionMcpProxy forwarding", () => {
  it("forwards an ordinary call with only the allowed headers", async () => {
    const { send, upstreamFetch } = await startProxy(async () =>
      jsonResponse({ ok: true }),
    );

    const response = await send(ORDINARY_CALL, {
      headers: { "mcp-session-id": "session-1", cookie: "private=1" },
    });

    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("x-private")).toBeNull();
    const [url, init] = upstreamFetch.mock.calls[0];
    expect(url.href).toBe("https://mcp.example/mcp");
    expect(Object.fromEntries(init.headers as Headers)).toEqual({
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": "session-1",
      authorization: "Bearer upstream",
      host: "mcp.example",
      [AI_RUNTIME_SOURCE_PROTOCOL_HEADER.toLowerCase()]: String(
        AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
      ),
    });
    expect(JSON.parse(String(init.body))).toEqual(ORDINARY_CALL);
  });

  it.each([
    [302, 502, "MCP upstream redirect rejected (HTTP 502)"],
    [503, 503, "MCP upstream failed (HTTP 503)"],
  ])(
    "reports the upstream status %i as a transport failure",
    async (upstreamStatus, status, failure) => {
      const { proxy, send } = await startProxy(
        async () => new Response(null, { status: upstreamStatus }),
      );

      expect((await send(ORDINARY_CALL)).status).toBe(status);
      expect(proxy.takeTransportFailure()).toBe(failure);
    },
  );

  it("reports an upstream that does not answer", async () => {
    const { proxy, send } = await startProxy(async () => {
      throw new Error("offline");
    });

    expect((await send(ORDINARY_CALL)).status).toBe(502);
    expect(proxy.takeTransportFailure()).toBe(
      "MCP proxy request failed (HTTP 502)",
    );
  });
});

describe("ExecutionMcpProxy client disconnects", () => {
  /** An upstream that answers only when the test tells it to. */
  async function disconnectDuring(call: unknown) {
    const reached = Promise.withResolvers<AbortSignal | undefined>();
    const answer = Promise.withResolvers<Response>();
    const aborted = vi.fn();
    const harness = await startProxy((_url, init) => {
      init.signal?.addEventListener("abort", () => {
        aborted();
        answer.reject(init.signal?.reason);
      });
      reached.resolve(init.signal ?? undefined);
      return answer.promise;
    });
    const client = new AbortController();
    const request = harness.send(call, { signal: client.signal });
    await reached.promise;
    client.abort();
    await expect(request).rejects.toThrow("aborted");
    return { ...harness, answer, aborted };
  }

  it("ends an ordinary upstream call without a failure report", async () => {
    const { proxy, aborted } = await disconnectDuring(ORDINARY_CALL);

    await vi.waitFor(() => expect(aborted).toHaveBeenCalledTimes(1));
    await runRuntimeEffect(proxy.close);
    expect(console.error).not.toHaveBeenCalled();
    expect(proxy.takeTransportFailure()).toBeUndefined();
  });

  it("finishes a source action and records its sources", async () => {
    const { answer, aborted, effects } = await disconnectDuring(SOURCE_CALL);

    answer.resolve(jsonResponse(sourceResult({})));

    await vi.waitFor(() =>
      expect(effects).toEqual([
        {
          contentEntityIds: ["content-1"],
          contentProcessingRequestIds: ["job-1"],
        },
      ]),
    );
    expect(aborted).not.toHaveBeenCalled();
  });

  it("reports a source action that fails after the disconnect", async () => {
    const { answer } = await disconnectDuring(SOURCE_CALL);

    answer.reject(new Error("offline"));

    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        "[provider-runtime] mcp_proxy_request_failed",
        expect.objectContaining({ error: "offline" }),
      ),
    );
  });
});

describe("ExecutionMcpProxy source results", () => {
  const expectRegisteredSource = (
    value: unknown,
    harness: Awaited<ReturnType<typeof startProxy>>,
  ) => {
    const body = value as { result: Record<string, unknown> };
    const [{ text }] = body.result.content as { text: string }[];
    expect(text).toContain("the source text");
    expect(body.result.structuredContent).toEqual({ found: true });
    expect(body.result._meta).toEqual({ keep: "me" });
    expect(harness.registry.packets.map((packet) => packet.id)).toEqual([
      "chunk-1",
    ]);
    expect(harness.effects).toEqual([
      {
        contentEntityIds: ["content-1"],
        contentProcessingRequestIds: ["job-1"],
      },
    ]);
  };

  it("registers the sources of a JSON result and hides its envelope", async () => {
    const harness = await startProxy(async () =>
      jsonResponse(sourceResult({})),
    );

    const response = await harness.send(SOURCE_CALL);

    expectRegisteredSource(await response.json(), harness);
  });

  it("registers the sources of an event stream and keeps the other events", async () => {
    const harness = await startProxy(
      async () =>
        new Response(
          [
            ": ping",
            `id: 5\r\ndata: ${JSON.stringify(sourceResult({}))}`,
            "data: [DONE]",
            "",
          ].join("\r\n\r\n"),
          { headers: { "content-type": "text/event-stream" } },
        ),
    );

    const events = (await (await harness.send(SOURCE_CALL)).text()).split(
      "\r\n\r\n",
    );

    expect(events[0]).toBe(": ping");
    expect(events[2]).toBe("data: [DONE]");
    const [id, data] = events[1].split("\n");
    expect(id).toBe("id: 5");
    expectRegisteredSource(JSON.parse(data.slice("data: ".length)), harness);
  });

  it("passes the details of a source action through, because they hold no sources", async () => {
    const details = { jsonrpc: "2.0", id: 1, result: { content: [] } };
    const { send, effects } = await startProxy(async () =>
      jsonResponse(details),
    );

    const response = await send({
      ...SOURCE_CALL,
      params: {
        name: "read",
        arguments: { path: "library.inspect_contents" },
      },
    });

    expect(await response.json()).toEqual(details);
    expect(effects).toEqual([]);
  });

  it("passes a tool error and a JSON-RPC error through", async () => {
    const toolError = sourceResult({ isError: true, meta: {} });
    const rpcError = {
      jsonrpc: "2.0",
      id: 1,
      error: { code: 1, message: "x" },
    };
    const bodies: unknown[] = [toolError, rpcError];
    const { send, effects } = await startProxy(async () =>
      jsonResponse(bodies.shift()),
    );

    expect(await (await send(SOURCE_CALL)).json()).toEqual(
      JSON.parse(JSON.stringify(toolError)),
    );
    expect(await (await send(SOURCE_CALL)).json()).toEqual(rpcError);
    expect(effects).toEqual([]);
  });

  it.each([
    ["no envelope", sourceResult({ meta: {} })],
    [
      "an envelope for other sources",
      sourceResult({ envelope: { sourceIds: ["other"] } }),
    ],
    ["no sources", sourceResult({ structuredContent: { annotations: [] } })],
    ["no annotations", sourceResult({ structuredContent: { sources: [] } })],
    [
      "a malformed chunk",
      sourceResult({
        structuredContent: {
          sources: [
            { contentEntityId: "a", title: "t", url: "u", chunks: [{}] },
          ],
          annotations: [],
        },
      }),
    ],
    [
      "sources that name one page differently",
      sourceResult({
        structuredContent: {
          sources: ["First title", "Second title"].map((title, index) => ({
            contentEntityId: "content-1",
            title,
            url: "https://example.com/a",
            chunks: [
              {
                contentEntityId: `chunk-${index}`,
                text: "text",
                url: "https://example.com/a",
              },
            ],
          })),
          annotations: [],
        },
        envelope: { sourceIds: ["chunk-0", "chunk-1"] },
      }),
    ],
  ])("does not give the agent a result with %s", async (_name, body) => {
    const { proxy, send, effects, registry } = await startProxy(async () =>
      jsonResponse(body),
    );

    const response = await send(SOURCE_CALL);

    expect(response.status).toBe(502);
    expect(await response.text()).toBe("MCP proxy request failed");
    expect(proxy.takeTransportFailure()).toContain("MCP proxy request failed");
    expect(effects).toEqual([]);
    expect(registry.packets).toEqual([]);
  });

  it("rejects a source result that is too large or has another type", async () => {
    const responses = [
      new Response("x".repeat(5 * 1024 * 1024 + 1), {
        headers: { "content-type": "application/json" },
      }),
      new Response("text", { headers: { "content-type": "text/plain" } }),
    ];
    const { proxy, send } = await startProxy(async () => responses.shift()!);

    expect((await send(SOURCE_CALL)).status).toBe(502);
    expect(proxy.takeTransportFailure()).toContain("response too large");
    expect((await send(SOURCE_CALL)).status).toBe(502);
    expect(proxy.takeTransportFailure()).toContain("response unsupported");
  });
});
