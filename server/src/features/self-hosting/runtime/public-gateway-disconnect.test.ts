import { once } from "node:events";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { expect, it, onTestFinished } from "vitest";
import { loadSelfHostedServerConfig } from "./config";
import { createPublicGatewayRuntime } from "./public-gateway-runtime";

async function listen(listener: RequestListener): Promise<string> {
  const server = createServer(listener).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The real gateway between one client and an upstream that each test answers. */
async function startGateway() {
  const received =
    Promise.withResolvers<[IncomingMessage, ServerResponse, string]>();
  const bodies: string[] = [];
  const upstream = await listen((request, response) => {
    void text(request).then((body) => {
      bodies.push(body);
      received.resolve([request, response, body]);
    }, received.reject);
  });
  const config = loadSelfHostedServerConfig({
    MEMEX_INSTANCE_ID: "11111111-1111-4111-8111-111111111111",
    MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:3210",
    MEMEX_SERVER_VERSION: "1.0.0",
    MEMEX_MIN_EXTENSION_VERSION: "1.0.0",
    MEMEX_PUBLISHABLE_KEY: "mx_publishable_test_key",
    MEMEX_API_URL: upstream,
    MEMEX_SERVICE_ROLE_KEY: "test-service-role-key",
    PROVIDER_RUNTIME_URL: upstream,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: upstream,
  });
  const runtime = createPublicGatewayRuntime({
    ...config,
    upstreams: { ...config.upstreams, functions: upstream },
  });
  const proxied = Promise.withResolvers<boolean>();
  const clientLeft = Promise.withResolvers<void>();
  const gateway = await listen((request, response) => {
    response.once("close", () => clientLeft.resolve());
    const params = {
      request,
      response,
      url: new URL(request.url ?? "/", config.discovery.publicOrigin),
    };
    void runtime
      .handleProxyRequest(params)
      .then((handled) => handled || runtime.proxyFunctionRequest(params))
      .then(proxied.resolve, proxied.reject);
  });

  const post = (path: string, body: object) => {
    const client = httpRequest(gateway + path, { method: "POST" });
    client.on("error", () => undefined);
    client.end(JSON.stringify(body));
    return client;
  };
  return {
    post,
    bodies,
    received: received.promise,
    proxied: proxied.promise,
    clientLeft: clientLeft.promise,
  };
}

const STREAM = "/api/v1/functions/stream-search";

it("closes the upstream of a function stream when the client leaves", async () => {
  const { post, received, proxied } = await startGateway();
  const client = post(STREAM, { query: "effect" });
  const [, response] = await received;
  const upstreamClosed = once(response, "close");
  response.writeHead(200).write("first event\n");
  const [answer] = (await once(client, "response")) as [IncomingMessage];
  await once(answer, "data");

  client.destroy();

  await upstreamClosed;
  expect(response.writableFinished).toBe(false);
  await expect(proxied).resolves.toBe(true);
});

const SERVICES = [
  ["auth", "/api/v1/auth/sign-in/email"],
  ["the database API", "/api/v1/rest/rpc/search_library"],
  ["storage", "/api/v1/storage/object/sign/images/one"],
  ["transcription", "/api/transcription/transcribe"],
  ["the provider runtime", "/api/provider/connections/events"],
];

it.each(SERVICES)(
  "closes an answer of %s when the client leaves",
  async (_name, path) => {
    const { post, received, proxied } = await startGateway();
    const client = post(path, { command: path });
    const [, response] = await received;
    const upstreamClosed = once(response, "close");
    response.writeHead(200).write("first part");
    const [answer] = (await once(client, "response")) as [IncomingMessage];
    await once(answer, "data");

    client.destroy();

    await upstreamClosed;
    expect(response.writableFinished).toBe(false);
    await expect(proxied).resolves.toBe(true);
  },
);

it("closes the upstream of a function read when the client leaves before the answer", async () => {
  const { post, received, proxied } = await startGateway();
  const client = post("/api/v1/functions/get-view", { viewId: "view" });
  const [, response] = await received;
  const upstreamClosed = once(response, "close");

  client.destroy();

  await upstreamClosed;
  expect(response.writableFinished).toBe(false);
  await expect(proxied).resolves.toBe(true);
});

it("passes the headers of a function stream before its first event", async () => {
  const { post, received } = await startGateway();
  const client = post(STREAM, { query: "effect" });
  const [, response] = await received;
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.flushHeaders();

  const [answer] = (await once(client, "response")) as [IncomingMessage];

  expect(answer.headers["content-type"]).toBe("text/event-stream");
  client.destroy();
});

it("passes a complete function answer to a client that stays", async () => {
  const { post, received, proxied } = await startGateway();
  const client = post(STREAM, { query: "effect" });
  const [, response] = await received;
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write("first event\n");
  response.end("last event\n");
  const [answer] = (await once(client, "response")) as [IncomingMessage];

  expect(await text(answer)).toBe("first event\nlast event\n");
  expect(answer.headers["content-type"]).toBe("text/event-stream");
  await expect(proxied).resolves.toBe(true);
});

it("keeps the connection headers of the upstream away from the client", async () => {
  const { post, received, proxied } = await startGateway();
  const client = post(STREAM, { query: "effect" });
  const [, response] = await received;
  response
    .writeHead(200, {
      connection: "close, x-upstream-hop",
      "keep-alive": "timeout=1234",
      "x-upstream-hop": "one connection only",
      "x-answer": "for the client",
    })
    .end("answer\n");
  const [answer] = (await once(client, "response")) as [IncomingMessage];

  expect(await text(answer)).toBe("answer\n");
  expect(answer.headers.connection).toBe("keep-alive");
  expect(answer.headers["keep-alive"]).not.toBe("timeout=1234");
  expect(answer.headers).not.toHaveProperty("x-upstream-hop");
  expect(answer.headers["x-answer"]).toBe("for the client");
  await expect(proxied).resolves.toBe(true);
});

it.each([
  ["a function write", "/api/v1/functions/create-view"],
  ["an execution start", "/api/provider/executions"],
  ["steering", "/api/provider/executions/run/steer"],
  [
    "an approval decision",
    "/api/provider/executions/run/approvals/approval/decision",
  ],
  ["a cancel command", "/api/provider/executions/run/cancel"],
  ...SERVICES,
])(
  "sends %s one time and keeps its upstream open after the client left",
  async (_name, path) => {
    const { post, received, bodies, clientLeft } = await startGateway();
    const client = post(path, { command: path });
    const [request, response] = await received;

    client.destroy();
    await clientLeft;
    // The upstream sees a close in this time, as the read tests show.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(request.socket.destroyed).toBe(false);
    const finished = once(response, "finish");
    response.writeHead(202).end("{}");
    await finished;
    expect(bodies).toEqual([JSON.stringify({ command: path })]);
  },
);
