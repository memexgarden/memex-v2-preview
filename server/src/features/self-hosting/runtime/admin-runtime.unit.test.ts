import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  type RequestListener,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { MemexServicesClientInterface } from "../../memex-services/types";
import { InstanceSetupStorage } from "../storage/instance-setup-storage";
import { createAdminRuntime } from "./admin-runtime";
import { hasRunningBackup } from "./backup-activity";
import { createBackupRuntime } from "./backup-runtime";
import type { SelfHostedServerConfig } from "./config";

async function startServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The real admin routes, backups and storage on a temporary installation. */
async function setup({
  getAccount = () => Effect.never,
}: {
  getAccount?: MemexServicesClientInterface["getAccount"];
} = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "memex-admin-runtime-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const stateRoot = path.join(root, "state");
  const envPath = path.join(root, "memex.env");
  const runner = path.join(
    root,
    "client/touchpoints/self-hosting/ops/runner.mjs",
  );
  await mkdir(stateRoot);
  await mkdir(path.dirname(runner), { recursive: true });
  await writeFile(envPath, "");
  // The backup runner is a separate program; this one ends at once.
  await writeFile(runner, "");

  const authOrigin = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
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
    stateRoot,
    upstreams: { auth: authOrigin, backgroundWorkers: "http://127.0.0.1:1" },
    discovery: {
      instanceId: "instance-1",
      publicOrigin: "http://127.0.0.1",
      publishableKey: "pub-key",
    },
  } as unknown as SelfHostedServerConfig;
  const storage = new InstanceSetupStorage({
    stateRoot,
    envPath,
    database: {} as never,
  });
  const runtime = createAdminRuntime({
    config,
    releaseRuntime: {} as never,
    diagnosticsRuntime: {} as never,
    performanceRuntime: {} as never,
    backupRuntime: createBackupRuntime(config, storage, {
      PATH: process.env.PATH,
      MEMEX_RUNTIME_MODE: "self-hosted",
      MEMEX_ENV_FILE: envPath,
      MEMEX_LAUNCHER_HOME: root,
      MEMEX_REPO_ROOT: root,
      MEMEX_DATABASE_URL: "postgres://127.0.0.1:1/memex",
    }),
    settingsDependencies: {
      storage,
      restartService: {} as never,
      providerVerification: {} as never,
    },
    memexServices: {
      credentials: {
        readCredential: () =>
          Effect.succeed({ kind: "api-key", value: "saved-key" }),
      } as never,
      createClient: () => ({ getAccount }) as never,
    },
  });

  const closed = Promise.withResolvers<void>();
  const origin = await startServer((request, response) => {
    response.once("close", () => closed.resolve());
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    void runtime.handle({ request, response, url });
  });
  /** Sends the request; the returned function drops the connection. */
  const send = (method: string, pathname: string) => {
    const request = httpRequest(`${origin}${pathname}`, {
      method,
      headers: { Authorization: "Bearer valid-token" },
    });
    request.on("error", () => undefined);
    request.end();
    return async () => {
      request.destroy();
      await closed.promise;
    };
  };
  return { root, stateRoot, send };
}

it("stops a read when the client disconnects", async () => {
  const started = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  const { send } = await setup({
    getAccount: () =>
      Effect.callback(() => {
        started.resolve();
        return Effect.sync(() => stopped.resolve());
      }),
  });
  const disconnect = send("GET", "/api/admin/memex-services");
  await started.promise;
  await disconnect();
  await stopped.promise;
});

it("stores an accepted backup request after the client disconnects", async () => {
  const { root, stateRoot, send } = await setup();
  const settingsPath = path.join(stateRoot, "backup-settings.json");
  const settings = JSON.stringify({ mode: "folder", folder: "/backups" });
  // The request waits on this pipe until the test writes the settings to it.
  await promisify(execFile)("mkfifo", [settingsPath]);

  const disconnect = send("POST", "/api/admin/backups");
  const pipe = await open(settingsPath, "w");
  await disconnect();
  const regular = path.join(root, "backup-settings.json");
  await writeFile(regular, settings);
  await rename(regular, settingsPath);
  await pipe.writeFile(settings);
  await pipe.close();

  const operations = path.join(stateRoot, "operations");
  const requests = await vi.waitFor(async () => {
    const files = (await readdir(operations)).filter((name) =>
      name.endsWith(".json"),
    );
    expect(files).toHaveLength(1);
    return files;
  });
  expect(
    JSON.parse(await readFile(path.join(operations, requests[0]!), "utf8")),
  ).toMatchObject({
    operation: "backup",
    reason: "manual",
    instanceId: "instance-1",
  });
  await vi.waitFor(() => expect(hasRunningBackup()).toBe(false));
});
