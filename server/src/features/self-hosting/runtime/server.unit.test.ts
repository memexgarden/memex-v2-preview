import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import {
  request as httpRequest,
  createServer,
  type IncomingMessage,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { loadSelfHostedServerConfig } from "./config";
import { createSelfHostedServer } from "./server";

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The real server, whose upstream services accept requests and never answer. */
async function startServer() {
  const root = await mkdtemp(path.join(tmpdir(), "memex-server-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const authCheck = Promise.withResolvers<IncomingMessage>();
  const upstream = await listen(
    createServer((request) => {
      if (request.url === "/api/v1/auth/healthz") authCheck.resolve(request);
    }),
  );
  const environment = {
    // The test environment has no transcription service; its value is not a URL.
    MEDIA_TRANSCRIPTION_SERVICE_URL: "",
    MEMEX_INSTANCE_ID: "11111111-1111-4111-8111-111111111111",
    MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:3210",
    MEMEX_SERVER_VERSION: "1.0.0",
    MEMEX_MIN_EXTENSION_VERSION: "1.0.0",
    MEMEX_PUBLISHABLE_KEY: "mx_publishable_test_key",
    MEMEX_ANON_KEY: "test-anon-key",
    MEMEX_API_URL: upstream,
    MEMEX_SERVICE_ROLE_KEY: "test-service-role-key",
    PROVIDER_RUNTIME_URL: upstream,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: upstream,
    MEMEX_STATE_ROOT: root,
    MEMEX_WEB_ROOT: root,
  };
  for (const [name, value] of Object.entries(environment)) {
    vi.stubEnv(name, value);
  }
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    errors.mockRestore();
  });
  const server = createSelfHostedServer(
    loadSelfHostedServerConfig(environment),
  );
  const origin = await listen(server);
  const get = (pathname: string) => {
    const closed = Promise.withResolvers<void>();
    server.once("request", (_request, response) =>
      response.once("close", closed.resolve),
    );
    const client = httpRequest(origin + pathname);
    client.on("error", () => undefined);
    client.end();
    return { client, closed: closed.promise };
  };
  return { root, get, errors, authCheck: authCheck.promise };
}

it("stops the readiness checks when the client leaves", async () => {
  const { get, errors, authCheck } = await startServer();
  const { client } = get("/readyz");
  const check = await authCheck;
  const stopped = once(check.socket, "close");

  client.destroy();

  // Each check would stop by itself only after 5 seconds.
  await Promise.race([
    stopped,
    new Promise((_resolve, reject) => setTimeout(reject, 3_000, "timeout")),
  ]);
  expect(errors).not.toHaveBeenCalled();
});

it("does not report an error when a browser cancels a file", async () => {
  const { root, get, errors } = await startServer();
  await writeFile(path.join(root, "video.mp4"), Buffer.alloc(32 * 1024 * 1024));
  const { client, closed } = get("/video.mp4");
  const [answer] = (await once(client, "response")) as [IncomingMessage];
  await once(answer, "data");

  client.destroy();

  await closed;
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(errors).not.toHaveBeenCalled();
});
