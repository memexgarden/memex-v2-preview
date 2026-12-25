import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, onTestFinished } from "vitest";
import {
  callerKey,
  startOutsideServices,
} from "../../storage-quota/handlers/test-storage-gateway";
import type { openCoreDatabase } from "./test-core-database";
import { REPO_ROOT, type CoreModules } from "./test-core-modules";

export const LAUNCHER = path.join(REPO_ROOT, "server/launcher");
export const agentToken = randomUUID();

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

async function getFreePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

/** Sends no request: core would accept it before it handles the signal. */
function isPortOpen(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

export const waitUntilClosed = (port: number) =>
  expect.poll(() => isPortOpen(port), { timeout: 10_000 }).toBe(false);

export async function createFolder() {
  const folder = await mkdtemp(path.join(tmpdir(), "memex-core-stop-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

type CoreOptions = {
  modules: CoreModules;
  enabled: (keyof CoreModules["entries"])[];
  /** Keeps a request to the object store open. */
  hold?: (entry: { method: string; path: string }) => boolean;
  database?: Awaited<ReturnType<typeof openCoreDatabase>>;
  env?: Record<string, string>;
};

/** The settings of a core with its real modules on free ports. */
export async function prepareCore(options: CoreOptions) {
  const { modules, enabled, database } = options;
  const outside = await startOutsideServices({ hold: options.hold });
  const ports = {
    auth: await getFreePort(),
    storage: await getFreePort(),
    functions: await getFreePort(),
    serverless: await getFreePort(),
    server: await getFreePort(),
  };
  const local = (port: number) => `http://127.0.0.1:${port}`;
  const signingKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const authKey = randomUUID();
  const publishableKey = randomUUID();
  const stateRoot = await createFolder();
  const env: Record<string, string> = {
    ...outside.env,
    PATH: process.env.PATH ?? "",
    HOST: "127.0.0.1",
    ...Object.fromEntries(
      Object.entries(modules.entries).flatMap(([name, entry]) => [
        [
          `MEMEX_CORE_ENABLE_${name.toUpperCase()}`,
          String(enabled.includes(name as keyof CoreModules["entries"])),
        ],
        [`MEMEX_CORE_${name.toUpperCase()}_ENTRY`, entry],
      ]),
    ),
    MEMEX_CORE_AUTH_PORT: String(ports.auth),
    MEMEX_CORE_STORAGE_PORT: String(ports.storage),
    MEMEX_CORE_FUNCTIONS_ALWAYS_ON_PORT: String(ports.functions),
    MEMEX_CORE_FUNCTIONS_SERVERLESS_PORT: String(ports.serverless),
    MEMEX_CORE_SERVER_PORT: String(ports.server),
    MEMEX_PUBLIC_ORIGIN: local(ports.server),
    MEMEX_API_URL: local(ports.server),
    AUTH_ORIGIN: local(ports.auth),
    STORAGE_ORIGIN: local(ports.storage),
    FUNCTIONS_ORIGIN: local(ports.functions),
    REALTIME_ORIGIN: outside.worker.origin,
    PROVIDER_RUNTIME_URL: outside.worker.origin,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: outside.worker.origin,
    MEMEX_INSTANCE_ID: randomUUID(),
    MEMEX_SERVER_VERSION: "1.0.0",
    MEMEX_MIN_EXTENSION_VERSION: "1.0.0",
    MEMEX_PUBLISHABLE_KEY: publishableKey,
    MEMEX_ANON_KEY: publishableKey,
    MEMEX_STATE_ROOT: stateRoot,
    MEMEX_WEB_ROOT: stateRoot,
    MEMEX_SERVICE_ROLE_KEY: database?.secretKey ?? randomUUID(),
    MEMEX_STORAGE_KEY: callerKey,
    MEMEX_AUTH_KEY: authKey,
    MEMEX_AUTH_SIGNING_KEY: signingKeys.privateKey
      .export({ format: "der", type: "pkcs8" })
      .toString("base64"),
    MEMEX_AUTH_PUBLIC_KEY: signingKeys.publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
    BETTER_AUTH_SECRET: randomUUID(),
    MEMEX_AUTH_ADMIN_HASHES: "[]",
    MEMEX_AUTH_CALLER_HASHES: JSON.stringify({
      [sha256(authKey)]: "memex_core",
    }),
    MEMEX_FUNCTION_CALLER_HASHES: "[]",
    AGENT_SERVICE_TOKEN: agentToken,
    // A busy test machine needs more than the usual window.
    MEMEX_STOP_WINDOW_MS: "60000",
    ...(database && {
      REST_ORIGIN: database.restOrigin,
      MEMEX_AUTH_DATABASE_URL: database.urlFor("memex_auth_service"),
      MEMEX_DIRECT_DATABASE_URL: database.urlFor("memex_core_pg"),
    }),
    ...options.env,
  };
  return { ...outside, env, ports, stateRoot };
}

export async function startCore(options: CoreOptions) {
  const { env, ...prepared } = await prepareCore(options);
  const core = spawn(process.execPath, [path.join(LAUNCHER, "core.mjs")], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(core, "exit");
  onTestFinished(async () => {
    core.kill("SIGKILL");
    await exited;
  });
  let output = "";
  for (const stream of [core.stdout, core.stderr]) {
    stream.on("data", (chunk) => (output += String(chunk)));
  }
  await Promise.race([
    expect.poll(() => output, { timeout: 60_000 }).toContain("[core] ready"),
    exited.then(() => {
      throw new Error(`Core stopped at its start: ${output}`);
    }),
  ]);
  return {
    ...prepared,
    exited,
    stop: () => core.kill("SIGTERM"),
    readOutput: () => output,
  };
}
