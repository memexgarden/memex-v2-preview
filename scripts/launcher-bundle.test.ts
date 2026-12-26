import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { installPrograms } from "../server/launcher/installer.mjs";
import { resolveInstalledBinaries } from "../server/launcher/services.mjs";
import { makeSocketDir } from "../server/launcher/state-dirs.mjs";
import { getFreePort } from "../testing/e2e/pglite/free-port.ts";

test("the release launcher installs a program before node_modules exists", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "memex-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bundle = path.join(root, "bundle");
  const home = path.join(root, "home");
  const key = path.join(root, "public.pem");
  writeFileSync(
    key,
    generateKeyPairSync("ed25519").publicKey.export({
      type: "spki",
      format: "pem",
    }),
  );
  const { version } = JSON.parse(
    readFileSync("config/release-version.json", "utf8"),
  );
  execFileSync(
    process.execPath,
    ["scripts/build-tools/build-self-hosting-bundle.mjs"],
    {
      env: {
        ...process.env,
        MEMEX_SELF_HOSTED_BUNDLE_OUT: bundle,
        MEMEX_MIN_EXTENSION_VERSION: version,
        MEMEX_MAX_EXTENSION_VERSION: version,
        MEMEX_RECOMMENDED_EXTENSION_VERSION: version,
        MEMEX_SCHEMA_VERSION: "0",
        MEMEX_RELEASE_MANIFEST_URL:
          "https://releases.memex.garden/self-hosted/stable.json",
        MEMEX_RELEASE_KEY_ID: "memex-bench",
        MEMEX_RELEASE_PUBLIC_KEY_FILE: key,
      },
    },
  );

  const current = path.join(root, "current");
  symlinkSync(bundle, current);
  const launcher = path.join(current, "server/launcher");
  const cli = (...args: string[]) =>
    execFileSync(
      process.execPath,
      [
        path.join(launcher, "cli.mjs"),
        ...args,
        "--mode",
        "self-hosted",
        "--home",
        home,
      ],
      { cwd: root, encoding: "utf8", env: { HOME: root }, stdio: "pipe" },
    );
  const { platform, ...manifest } = JSON.parse(cli("manifest"));
  assert.deepEqual(
    manifest,
    JSON.parse(readFileSync("server/launcher/manifest.json", "utf8")),
  );
  const config = JSON.parse(cli("env"));
  assert.equal(config.homeDir, home);
  const services = JSON.parse(cli("status", "--json"));
  assert.ok(services.some(({ name }: { name: string }) => name === "core"));
  assert.match(
    cli("systemd", "render", "core"),
    /server\/launcher\/exec\.sh core --mode self-hosted/,
  );
  assert.equal(existsSync(path.join(bundle, "node_modules")), false);
  // The runner takes its lock from the launcher, also before a restore has
  // installed the packages.
  assert.match(
    execFileSync(
      process.execPath,
      [path.join(current, "client/touchpoints/self-hosting/ops/runner.mjs")],
      {
        encoding: "utf8",
        env: { HOME: root, MEMEX_ENABLE_SELF_HOSTED_OPS: "false" },
      },
    ),
    /operations loop disabled/,
  );

  // Install the release's own command offline through the real download and receipt path.
  const command = readFileSync(path.join(bundle, "bin/memex"));
  const sha256 = createHash("sha256").update(command).digest("hex");
  manifest.programs.memex = {
    version,
    format: "raw",
    binaries: { memex: "memex" },
    platforms: {
      [platform]: {
        url: `data:application/octet-stream;base64,${command.toString("base64")}`,
        sha256,
      },
    },
  };
  writeFileSync(path.join(launcher, "manifest.json"), JSON.stringify(manifest));
  cli("install", "memex");
  const installed = path.join(
    home,
    "programs/memex",
    version,
    platform,
    "memex",
  );
  assert.deepEqual(readFileSync(installed), command);
  assert.match(cli("install", "memex"), /already installed/);

  manifest.programs.memex.platforms[platform].sha256 = createHash("sha256")
    .update(readFileSync(key))
    .digest("hex");
  writeFileSync(path.join(launcher, "manifest.json"), JSON.stringify(manifest));
  assert.throws(() => cli("install", "memex", "--force"), /SHA-256 mismatch/);
  assert.deepEqual(readFileSync(installed), command);
  assert.deepEqual(readdirSync(path.join(home, "programs/.tmp")), []);

  await t.test(
    "source and installed Promise callers receive the same errors",
    async () => {
      const packagedInstaller = await import(
        pathToFileURL(path.join(launcher, "installer.mjs")).href
      );
      const packagedServices = await import(
        pathToFileURL(path.join(launcher, "services.mjs")).href
      );
      const packagedState = await import(
        pathToFileURL(path.join(launcher, "state-dirs.mjs")).href
      );
      for (const install of [
        installPrograms,
        packagedInstaller.installPrograms,
      ]) {
        await assert.rejects(
          install({
            cacheDir: config.cacheDir,
            targets: [path.basename(root)],
          }),
          /Unknown program/,
        );
      }
      for (const resolve of [
        resolveInstalledBinaries,
        packagedServices.resolveInstalledBinaries,
      ]) {
        const { resolveBin } = await resolve({ cacheDir: config.cacheDir });
        await assert.rejects(
          resolveBin("postgres", "pg_dump"),
          /is not installed/,
        );
        assert.equal(
          await resolveBin("postgres", "pg_dump", { optional: true }),
          null,
        );
      }
      for (const create of [makeSocketDir, packagedState.makeSocketDir]) {
        const parent = mkdtempSync(path.join(home, "state-"));
        const socket = path.join(parent, "socket");
        await create(socket);
        assert.equal(lstatSync(socket).mode & 0o777, 0o700);
        await create(socket);
        const link = path.join(parent, "link");
        symlinkSync(socket, link);
        await assert.rejects(create(link), /only this user owns/);
        chmodSync(socket, 0o755);
        await assert.rejects(create(socket), /only this user owns/);
        await assert.rejects(create(installed), { code: "EEXIST" });
      }
    },
  );

  await t.test(
    "the watchdog starts core and stops it on SIGTERM",
    async (t) => {
      const port = await getFreePort();
      const specPath = path.join(root, "watchdog.json");
      const pidFile = path.join(root, "core.pid");
      const logPath = path.join(root, "core.log");
      writeFileSync(
        specPath,
        JSON.stringify({
          name: "core",
          command: process.execPath,
          args: [path.join(launcher, "core.mjs")],
          cwd: root,
          pidFile,
          logPath,
          port,
          env: {
            MEMEX_CORE_AUTH_ENTRY: path.join(
              current,
              "server/services/railway/auth/server.mjs",
            ),
            MEMEX_CORE_AUTH_PORT: String(port),
            MEMEX_CORE_AUTH_HOST: "127.0.0.1",
            MEMEX_CORE_ENABLE_STORAGE: "false",
            MEMEX_CORE_ENABLE_FUNCTIONS: "false",
          },
        }),
      );
      const child = spawn(
        process.execPath,
        [path.join(launcher, "watchdog.mjs"), specPath],
        { cwd: root, env: { HOME: root }, stdio: "inherit" },
      );
      try {
        await t.waitFor(
          async () => {
            const health = await fetch(`http://127.0.0.1:${port}/healthz`, {
              signal: AbortSignal.timeout(1000),
            });
            assert.equal(health.status, 200);
            assert.equal((await health.json()).authority, "better-auth");
          },
          { timeout: 10000 },
        );
        assert.equal(
          JSON.parse(readFileSync(pidFile, "utf8")).supervisorPid,
          child.pid,
        );
      } finally {
        await stopLauncher(child);
      }
      assert.equal(existsSync(pidFile), false);
      assert.equal(existsSync(specPath), false);
    },
  );

  await t.test(
    "the activator arms both socket types and reloads the idle limit",
    async (t) => {
      const specPath = path.join(root, "activator.json");
      const pidFile = path.join(root, "activator.pid");
      const { buildActivatorServiceSpec } = await import(
        pathToFileURL(path.join(launcher, "activator.mjs")).href
      );
      const spec = {
        idleSleepMinutes: 1,
        pidFile,
        logPath: path.join(root, "activator.log"),
        services: ["workers", "rest"].map((name) => ({
          ...buildActivatorServiceSpec(
            { ...config, repoRoot: current, logsDir: root, pidsDir: root },
            { name },
          ),
          listenPort: 0,
        })),
      };
      writeFileSync(specPath, JSON.stringify(spec));
      const child = spawn(
        process.execPath,
        [path.join(launcher, "activator.mjs"), specPath],
        { cwd: root, env: { HOME: root }, stdio: "inherit" },
      );
      const checkState = () => {
        const state = JSON.parse(readFileSync(pidFile, "utf8"));
        assert.equal(state.pid, child.pid);
        assert.equal(state.ready, true);
        for (const { name } of spec.services) {
          assert.equal(state.services[name].state, "sleeping");
          assert.equal(
            state.services[name].idleSleepMinutes,
            spec.idleSleepMinutes,
          );
        }
      };
      try {
        await t.waitFor(checkState, { timeout: 10000 });
        spec.idleSleepMinutes++;
        writeFileSync(specPath, JSON.stringify(spec));
        child.kill("SIGHUP");
        await t.waitFor(checkState, { timeout: 10000 });
      } finally {
        await stopLauncher(child);
      }
      assert.equal(existsSync(pidFile), false);
      assert.equal(existsSync(specPath), false);
    },
  );
});

async function stopLauncher(child: ReturnType<typeof spawn>) {
  if (child.exitCode === null && child.signalCode === null) {
    const exit = once(child, "exit", { signal: AbortSignal.timeout(15000) });
    child.kill("SIGTERM");
    try {
      await exit;
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  }
  assert.equal(child.exitCode, 0);
}

test("a watchdog restart preserves the PID record for an open reader", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "memex-watchdog-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const specPath = path.join(root, "watchdog.json");
  const pidFile = path.join(root, "service.pid");
  const logPath = path.join(root, "service.log");
  writeFileSync(
    specPath,
    JSON.stringify({
      name: "service",
      command: process.execPath,
      args: [
        "-e",
        "process.on('SIGTERM', () => process.exit(0)); console.log(process.pid); setInterval(() => {}, 1000)",
      ],
      cwd: root,
      pidFile,
      logPath,
      restartDelayMs: 250,
    }),
  );
  const watchdog = spawn(
    process.execPath,
    ["server/launcher/watchdog.mjs", specPath],
    { stdio: "inherit" },
  );
  const readRecord = () => JSON.parse(readFileSync(pidFile, "utf8"));
  try {
    await t.waitFor(
      () => assert.equal(readRecord().supervisorPid, watchdog.pid),
      {
        timeout: 10000,
      },
    );
    const first = readRecord();
    const reader = openSync(pidFile, "r");
    try {
      process.kill(first.pid, "SIGTERM");
      await t.waitFor(
        () => {
          const next = readRecord();
          assert.notEqual(next.pid, first.pid);
          assert.equal(
            readFileSync(logPath, "utf8").trim().split("\n").at(-1),
            String(next.pid),
          );
        },
        { timeout: 10000 },
      );
      assert.deepEqual(JSON.parse(readFileSync(reader, "utf8")), first);
    } finally {
      closeSync(reader);
    }
  } finally {
    await stopLauncher(watchdog);
  }
});
