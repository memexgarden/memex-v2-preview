import { once } from "node:events";
import * as fs from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import {
  request as httpRequest,
  createServer,
  type ClientRequest,
  type IncomingMessage,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { loadSelfHostedServerConfig } from "./config";
import { createSelfHostedServer } from "./server";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, createReadStream: vi.fn(actual.createReadStream) };
});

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

it.each([
  ["closes", (client: ClientRequest) => client.destroy()],
  ["resets", (client: ClientRequest) => client.socket!.resetAndDestroy()],
])(
  "does not report an error when a browser %s the connection of a file",
  async (_name, leave) => {
    const { root, get, errors } = await startServer();
    await writeFile(
      path.join(root, "video.mp4"),
      Buffer.alloc(32 * 1024 * 1024),
    );
    const { client, closed } = get("/video.mp4");
    const [answer] = (await once(client, "response")) as [IncomingMessage];
    answer.on("error", () => undefined);
    await once(answer, "data");

    leave(client);

    await closed;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(errors).not.toHaveBeenCalled();
  },
);

it.each([
  ["before the first byte", 0],
  ["after the answer started", 2],
])("reports a file that cannot be read %s", async (_name, goodReads) => {
  const { root, get, errors } = await startServer();
  await writeFile(path.join(root, "video.mp4"), Buffer.alloc(1024 * 1024));
  const { createReadStream, read, ...files } =
    await vi.importActual<typeof fs>("node:fs");
  let reads = 0;
  // The disk fails after these reads. All else is the real file.
  const failingRead = (...args: Parameters<typeof read>) => {
    reads += 1;
    if (reads <= goodReads) return read(...args);
    (args.at(-1) as (error: Error) => void)(new Error("The disk failed"));
  };
  vi.mocked(fs.createReadStream).mockImplementationOnce((file) =>
    createReadStream(file, { fs: { ...files, read: failingRead } } as never),
  );

  const { client, closed } = get("/video.mp4");
  client.on("response", (answer) => {
    answer.on("error", () => undefined);
    answer.resume();
  });

  await closed;
  await vi.waitFor(() => expect(errors).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(errors).toHaveBeenCalledTimes(1);
  expect(String(errors.mock.calls[0])).toContain(
    "Unhandled self-hosted server request error",
  );
});
