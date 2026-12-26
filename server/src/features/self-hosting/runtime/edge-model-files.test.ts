/**
 * The speech model files that the hosted gateway serves. The edge router
 * package has no test runner, so its tests run here. Only `fetch`, the network
 * of the Worker, is replaced.
 */
import { afterEach, expect, it, vi } from "vitest";
import { fetchPublicGatewayRequest } from "memex-edge-router/worker";
import { createHostedEdgeEnv } from "../../mcp-server/handlers/test-oauth-linking-harness";

const MODEL_FILE = "/api/models/parakeet/parakeet-tdt-0.6b-v3/tokens.txt";

afterEach(() => vi.unstubAllGlobals());

async function openModelFile(
  answer: () => Promise<Response>,
  headers: Record<string, string> = {},
) {
  const fetch = vi.fn((_url: URL, _init: { headers: Headers }) => answer());
  vi.stubGlobal("fetch", fetch);
  const response = await fetchPublicGatewayRequest(
    new Request(`https://memex.garden${MODEL_FILE}`, { headers }),
    createHostedEdgeEnv(),
  );
  return { response, sent: fetch.mock.calls[0][1].headers };
}

it.each([
  { status: 200, body: "tokens" },
  { status: 206, body: "tok" },
  { status: 304, body: null },
])("lets a client keep a file (HTTP $status) for a year", async (file) => {
  const { response } = await openModelFile(
    async () => new Response(file.body, { status: file.status }),
  );

  expect(response.status).toBe(file.status);
  expect(await response.text()).toBe(file.body ?? "");
  expect(response.headers.get("cache-control")).toBe(
    "public, max-age=31536000, immutable",
  );
});

it.each([404, 416, 429, 503])(
  "lets no client keep a failure (HTTP %s)",
  async (status) => {
    const { response } = await openModelFile(
      async () =>
        new Response("try later", {
          status,
          headers: { "cache-control": "public, max-age=60" },
        }),
    );

    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
  },
);

it("answers a request that the model host does not take", async () => {
  const report = vi.spyOn(console, "error").mockReturnValue();
  const { response } = await openModelFile(async () => {
    throw new TypeError("connection refused");
  });

  expect(response.status).toBe(502);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(report).toHaveBeenCalledOnce();
  report.mockRestore();
});

it("sends the model host only what the download needs", async () => {
  const { response, sent } = await openModelFile(
    async () =>
      new Response("tok", { status: 206, headers: { "set-cookie": "a=b" } }),
    {
      authorization: "Bearer token",
      cookie: "session=1",
      "if-range": '"v1"',
      range: "bytes=0-2",
      "x-memex-api-key": "key",
    },
  );

  expect(Object.fromEntries(sent)).toEqual({
    "if-range": '"v1"',
    range: "bytes=0-2",
  });
  expect(response.headers.get("set-cookie")).toBeNull();
});
