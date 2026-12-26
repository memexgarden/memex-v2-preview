import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { onTestFinished, vi } from "vitest";
import { parseEnvFile } from "../../../../launcher/storage-environment.mjs";
import { execute, selfHosting } from "./test-backup-installation";

const REPOSITORY = path.resolve(selfHosting, "../../..");
const RUNNER = path.join(selfHosting, "ops/runner.mjs");
const CONFIGURE = path.join(selfHosting, "setup/configure.mjs");
const LAUNCHER_ENVIRONMENT = pathToFileURL(
  path.join(REPOSITORY, "server/launcher/storage-environment.mjs"),
).href;
const STORAGE = fileURLToPath(
  new URL("../storage/instance-setup-storage.ts", import.meta.url),
);

/**
 * Stops the process one time: after it read the env file, or before the new
 * text gets the name of the env file.
 */
const PAUSE = `
import { existsSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
const { PAUSE_AT, PAUSED_FILE } = process.env;
let isFirst = true;
async function pause(file) {
  if (!isFirst || !String(file).endsWith("memex.env")) return;
  isFirst = false;
  writeFileSync(PAUSED_FILE, "");
  while (existsSync(PAUSED_FILE)) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const { readFile, rename } = fs;
if (PAUSE_AT === "read") {
  fs.readFile = async (file, ...rest) => {
    const text = await readFile(file, ...rest);
    await pause(file);
    return text;
  };
} else {
  fs.rename = async (from, to) => {
    await pause(to);
    return rename(from, to);
  };
}
syncBuiltinESMExports();
`;

/** Sixty seconds pass in three. */
const FAST_CLOCK = `
const now = performance.now.bind(performance);
performance.now = () => now() * 20;
`;

/** An env file that real server and runner processes change. */
export async function createEnvFile() {
  // The lock message names the real path, and the folder of the Mac is a link.
  const root = await mkdtemp(
    path.join(await realpath(tmpdir()), "memex-env-lock-"),
  );
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, "etc");
  const envPath = path.join(folder, "memex.env");
  await mkdir(folder);
  await writeFile(envPath, "MEMEX_SERVER_VERSION=1.0.0\n", { mode: 0o600 });
  const server = path.join(root, "server.mjs");
  await build({
    entryPoints: [STORAGE],
    outfile: server,
    bundle: true,
    platform: "node",
    format: "esm",
    tsconfig: path.join(REPOSITORY, "server/tsconfig.json"),
    banner: {
      js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
    },
  });

  type Options = { env?: Record<string, string>; blocks?: number };
  const startNode = (nodeArgs: string[], { env, blocks }: Options = {}) => {
    const node = [process.execPath, ...nodeArgs];
    const [program, ...args] = blocks
      ? ["/bin/sh", "-c", `ulimit -f ${blocks}; exec "$@"`, "sh", ...node]
      : node;
    return execute(program!, args, {
      cwd: root,
      env: { PATH: process.env.PATH, ...env },
      timeout: 20_000,
    });
  };
  const start = (script: string, options?: Options) =>
    startNode(
      ["--input-type=module", "--eval", `${script}\nprocess.exit(0);`],
      options,
    );
  const preload = async (name: string, script: string) => {
    const file = path.join(root, `${name}.mjs`);
    await writeFile(file, script);
    return { NODE_OPTIONS: `--import ${pathToFileURL(file).href}` };
  };
  return {
    root,
    folder,
    envPath,
    readValues: async () => parseEnvFile(await readFile(envPath, "utf8")),
    listFolder: async () => (await readdir(folder)).toSorted(),
    /** A person saves a setting in the admin page. */
    saveInServer: (key: string, value: string, options?: Options) =>
      start(
        `import { updateEnvFile } from ${JSON.stringify(server)};
         import { Effect } from ${JSON.stringify(import.meta.resolve("effect"))};
         await Effect.runPromise(updateEnvFile(${JSON.stringify(envPath)}, () => (${JSON.stringify({ [key]: value })})));`,
        options,
      ),
    /** An administrator re-runs configure.mjs with a new public origin. */
    configure: (
      publicOrigin = "https://updated.example.com",
      { env, ...options }: Options = {},
    ) =>
      startNode(
        [
          CONFIGURE,
          "--env-path",
          envPath,
          "--home",
          root,
          "--install-root",
          path.join(root, "install"),
          "--url",
          publicOrigin,
        ],
        {
          ...options,
          env: {
            MEMEX_SERVER_VERSION: "1.0.0",
            ...env,
          },
        },
      ),
    /** The runner applies a performance request. It restarts no service. */
    changeInRunner: (setting: string, value: number, options?: Options) =>
      start(
        `import { applyPerformanceRequest } from ${JSON.stringify(RUNNER)};
         await applyPerformanceRequest(
           ${JSON.stringify({ values: { [setting]: value }, restartServices: [] })},
           ${JSON.stringify({
             envPath,
             installDir: REPOSITORY,
             stateRoot: root,
             managedDeployment: false,
             useSystemd: false,
             skipReadinessCheck: true,
           })},
         );`,
        options,
      ),
    /** An administrator runs `memex update` with this release. */
    async update(
      release: Record<string, unknown>,
      { env, ...options }: Options = {},
    ) {
      const installed = path.join(root, "installed");
      await mkdir(path.join(installed, "server/launcher"), { recursive: true });
      await writeFile(
        path.join(installed, "server/launcher/config.mjs"),
        `export { parseEnvFile } from ${JSON.stringify(LAUNCHER_ENVIRONMENT)};`,
      );
      const current = path.join(root, "current");
      await symlink(installed, current);
      const manifest = path.join(root, "release.json");
      await writeFile(manifest, JSON.stringify(release));
      return startNode([RUNNER, "update", manifest], {
        ...options,
        env: {
          MEMEX_INSTALL_DIR: current,
          MEMEX_HOME: root,
          MEMEX_ENV_FILE: envPath,
          ...env,
        },
      });
    },
    async pauseAt(step: "read" | "rename") {
      const paused = path.join(root, `paused-${step}`);
      return {
        env: {
          ...(await preload("pause", PAUSE)),
          PAUSE_AT: step,
          PAUSED_FILE: paused,
        },
        reached: () => vi.waitFor(() => access(paused), 10_000),
        goOn: () => rm(paused),
      };
    },
    fastClock: () => preload("clock", FAST_CLOCK),
  };
}

/**
 * A release that a runner downloads from this process. The download ends when
 * the test sends it. The launcher in it does nothing.
 */
export async function serveRelease(root: string) {
  const files = path.join(root, "release");
  await mkdir(path.join(files, "server/launcher"), { recursive: true });
  await writeFile(path.join(files, "server/launcher/cli.mjs"), "");
  const archivePath = path.join(root, "release.tar.gz");
  await execute("tar", ["-czf", archivePath, "-C", files, "server"]);
  const archive = await readFile(archivePath);
  const requested = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    if (request.url === "/release") {
      requested.resolve();
      await sent.promise;
      response.end(archive);
      return;
    }
    response.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    sent.resolve();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const cpu = process.arch === "x64" ? "amd64" : process.arch;
  return {
    requested: requested.promise,
    send: () => sent.resolve(),
    env: { MEMEX_INTERNAL_READINESS_URL: `${origin}/readyz` },
    release: {
      version: "2.0.0",
      schemaVersion: 1,
      protocolVersion: 1,
      minExtensionVersion: "1.0.0",
      maxExtensionVersion: "3.0.0",
      recommendedExtensionVersion: "2.0.0",
      requiresBackup: false,
      artifacts: [
        {
          platform: `${process.platform}-${cpu}`,
          url: `${origin}/release`,
          sha256: createHash("sha256").update(archive).digest("hex"),
        },
      ],
    },
  };
}
