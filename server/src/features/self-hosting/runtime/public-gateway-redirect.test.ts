import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import { loadSelfHostedServerConfig } from "./config";
import { createPublicGatewayRuntime } from "./public-gateway-runtime";

const MODEL_FILE = "/api/models/parakeet/parakeet-tdt-0.6b-v3/tokens.txt";

async function listen(listener: RequestListener): Promise<string> {
  const server = createServer(listener).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The real gateway in front of a model host that redirects `redirects` times. */
async function startGateway(redirects: number, status = 200) {
  const paths: string[] = [];
  const modelOrigin = await listen((request, response) => {
    paths.push(request.url!);
    if (paths.length <= redirects) {
      response
        .writeHead(302, { location: `/hop-${paths.length}` })
        .end("moved");
      return;
    }
    response.writeHead(status).end(status === 304 ? "" : "model bytes");
  });
  const config = loadSelfHostedServerConfig({
    MEMEX_INSTANCE_ID: "11111111-1111-4111-8111-111111111111",
    MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:3210",
    MEMEX_SERVER_VERSION: "1.0.0",
    MEMEX_MIN_EXTENSION_VERSION: "1.0.0",
    MEMEX_PUBLISHABLE_KEY: "mx_publishable_test_key",
    MEMEX_API_URL: modelOrigin,
    MEMEX_SERVICE_ROLE_KEY: "test-service-role-key",
    PROVIDER_RUNTIME_URL: modelOrigin,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: modelOrigin,
  });
  const runtime = createPublicGatewayRuntime({
    ...config,
    upstreams: { ...config.upstreams, modelOrigin },
  });
  const gateway = await listen((request, response) => {
    void runtime
      .handleProxyRequest({
        request,
        response,
        url: new URL(request.url ?? "/", config.discovery.publicOrigin),
      })
      .catch((error: Error) => response.writeHead(502).end(error.message));
  });
  return { paths, get: () => fetch(gateway + MODEL_FILE) };
}

it("follows the redirects of a model file to its content", async () => {
  const { get, paths } = await startGateway(5);
  const answer = await get();

  expect(answer.status).toBe(200);
  expect(await answer.text()).toBe("model bytes");
  expect(answer.headers.get("access-control-allow-origin")).toBe("*");
  expect(paths.slice(1)).toEqual([1, 2, 3, 4, 5].map((hop) => `/hop-${hop}`));
});

it("fails a model file with more redirects than the limit", async () => {
  const { get, paths } = await startGateway(6);
  const answer = await get();

  expect(answer.status).toBe(502);
  expect(await answer.text()).toBe("Public gateway redirect limit exceeded");
  expect(paths).toHaveLength(6);
});

it.each([200, 206, 304])("lets a client keep a %i answer", async (status) => {
  const { get } = await startGateway(0, status);
  const answer = await get();

  expect(answer.status).toBe(status);
  expect(answer.headers.get("cache-control")).toBe(
    "public, max-age=31536000, immutable",
  );
});

it.each([404, 429, 503])("lets no client keep a %i answer", async (status) => {
  const { get } = await startGateway(0, status);
  const answer = await get();

  expect(answer.status).toBe(status);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(answer.headers.get("access-control-allow-origin")).toBe("*");
});
