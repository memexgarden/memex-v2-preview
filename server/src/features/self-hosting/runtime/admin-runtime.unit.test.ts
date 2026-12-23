import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SelfHostedServerConfig } from "./config";
import { createAdminRuntime } from "./admin-runtime";

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

async function startServer(
  handler: Parameters<typeof createServer>[0],
): Promise<{ origin: string; port: number }> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, port };
}

async function setupAdminServer({
  backupRuntime,
  restart,
}: {
  backupRuntime: {
    read: () => Effect.Effect<unknown, unknown>;
    list: () => Effect.Effect<unknown, unknown>;
    save: (input: unknown) => Effect.Effect<unknown, unknown>;
    request: () => Effect.Effect<unknown, unknown>;
    recoveryKey: () => Effect.Effect<unknown, unknown>;
  };
  restart: () => Promise<void>;
}) {
  const authServer = await startServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "admin-1",
        email: "admin@example.com",
        email_confirmed_at: "2026-01-01T00:00:00.000Z",
        is_anonymous: false,
      }),
    );
  });

  const config = {
    allowedCorsOrigins: [],
    allowedExtensionOrigins: [],
    adminEmails: ["admin@example.com"],
    memexServicesOrigin: "https://memex.garden",
    backgroundWorkerServiceToken: "worker-token",
    upstreams: {
      auth: authServer.origin,
      backgroundWorkers: "http://127.0.0.1:1",
    },
    discovery: {
      publicOrigin: "http://127.0.0.1",
      publishableKey: "pub-key",
    },
  } as unknown as SelfHostedServerConfig;

  const runtime = createAdminRuntime({
    config,
    releaseRuntime: {} as never,
    diagnosticsRuntime: {} as never,
    performanceRuntime: {} as never,
    backupRuntime: backupRuntime as never,
    settingsDependencies: {
      storage: { canWriteEnvironment: true } as never,
      restartService: { restart } as never,
      authAdmin: {} as never,
      providerVerification: {} as never,
    },
    memexServices: {
      credentials: {} as never,
      createClient: () => ({}) as never,
    },
  });

  const adminServer = await startServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    void runtime.handle({ request: req, response: res, url });
  });

  return adminServer;
}

describe("admin-runtime HTTP Effect boundary", () => {
  it("interrupts an in-flight GET read when the client disconnects", async () => {
    const readStarted = Promise.withResolvers<void>();
    const readInterrupted = Promise.withResolvers<void>();
    const neverEndingRead = Effect.callback<unknown, unknown>(() => {
      readStarted.resolve();
      return Effect.sync(() => {
        readInterrupted.resolve();
      });
    });

    const server = await setupAdminServer({
      backupRuntime: {
        read: () => neverEndingRead,
        list: () => Effect.succeed([]),
        save: () => Effect.succeed({}),
        request: () => Effect.succeed({}),
        recoveryKey: () => Effect.succeed({ recoveryKey: "key" }),
      },
      restart: vi.fn(async () => undefined),
    });

    const req = httpRequest({
      hostname: "127.0.0.1",
      port: server.port,
      path: "/api/admin/backups",
      method: "GET",
      headers: { Authorization: "Bearer valid-token" },
    });
    req.on("error", () => undefined);
    req.end();

    await readStarted.promise;
    req.destroy();
    await readInterrupted.promise;
  });

  it("lets accepted POST backup and restart writes finish after the client disconnects", async () => {
    const backupStarted = Promise.withResolvers<void>();
    const backupGate = Promise.withResolvers<void>();
    let backupFinished = false;

    const restartStarted = Promise.withResolvers<void>();
    const restartGate = Promise.withResolvers<void>();
    let restartFinished = false;

    const server = await setupAdminServer({
      backupRuntime: {
        read: () => Effect.succeed({}),
        list: () => Effect.succeed([]),
        save: () => Effect.succeed({}),
        request: () =>
          Effect.promise(async () => {
            backupStarted.resolve();
            await backupGate.promise;
            backupFinished = true;
            return { queued: true };
          }),
        recoveryKey: () => Effect.succeed({ recoveryKey: "key" }),
      },
      restart: async () => {
        restartStarted.resolve();
        await restartGate.promise;
        restartFinished = true;
      },
    });

    const backupReq = httpRequest({
      hostname: "127.0.0.1",
      port: server.port,
      path: "/api/admin/backups",
      method: "POST",
      headers: { Authorization: "Bearer valid-token" },
    });
    backupReq.on("error", () => undefined);
    backupReq.end();

    await backupStarted.promise;
    backupReq.destroy();
    backupGate.resolve();
    await vi.waitFor(() => {
      expect(backupFinished).toBe(true);
    });

    const restartReq = httpRequest({
      hostname: "127.0.0.1",
      port: server.port,
      path: "/api/admin/restart",
      method: "POST",
      headers: { Authorization: "Bearer valid-token" },
    });
    restartReq.on("error", () => undefined);
    restartReq.end();

    await restartStarted.promise;
    restartReq.destroy();
    restartGate.resolve();
    await vi.waitFor(() => {
      expect(restartFinished).toBe(true);
    });
  });
});
