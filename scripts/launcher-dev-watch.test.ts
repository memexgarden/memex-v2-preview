import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Effect } from "effect";
import { watchServiceBundles } from "../server/launcher/functions-watch.mjs";
import {
  startServices,
  stopServices,
  tailServiceLogs,
} from "../server/launcher/supervisor.mjs";

// The launcher is JavaScript, so its types cannot show that these effects need
// no services.
const run = (effect: Effect.Effect<unknown, unknown, unknown>) =>
  Effect.runPromise(effect as Effect.Effect<unknown, unknown>);

function makeTempDir(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "memex-dev-watch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function waitUntil(predicate: () => boolean): Promise<boolean> {
  const deadline = Date.now() + 10_000;
  while (!predicate() && Date.now() < deadline) await delay(50);
  return predicate();
}

test("a rebuilt bundle in a custom runtime directory restarts its service", async (t) => {
  const dir = makeTempDir(t);
  const runtimeRoot = path.join(dir, "custom-runtime");
  mkdirSync(path.join(runtimeRoot, "runtime"), { recursive: true });
  const bundle = path.join(runtimeRoot, "runtime/workers.js");
  const outputPath = path.join(dir, "running-build");
  const writeBundle = (build: string) =>
    writeFileSync(
      bundle,
      `require("node:fs").writeFileSync(${JSON.stringify(outputPath)}, ${JSON.stringify(build)});
       setInterval(() => {}, 1000);`,
    );
  const runningBuild = () =>
    existsSync(outputPath) ? readFileSync(outputPath, "utf8") : "";

  const config = {
    mode: "local",
    repoRoot: dir,
    logsDir: path.join(dir, "logs"),
    pidsDir: path.join(dir, "pids"),
    stateDir: path.join(dir, "state"),
    // Runs the service as a plain process, without the idle-sleep activator.
    env: {
      MEMEX_RUNTIME_ROOT: runtimeRoot,
      MEMEX_IDLE_SLEEP_MINUTES: "0",
      MEMEX_LAUNCHER_DISABLE_WATCH: "true",
    },
  };
  const registry = new Map([
    [
      "workers",
      {
        name: "workers",
        dependsOn: [],
        command: process.execPath,
        args: [bundle],
        // The launcher checks the shape of these values before it starts workers.
        env: {
          MEMEX_SERVICE_ROLE_KEY: `x.${Buffer.from('{"role":"memex_workers"}').toString("base64url")}.x`,
          MEMEX_STORAGE_KEY: "x",
          BACKGROUND_WORKER_DATABASE_URL:
            "postgresql://memex_worker_listener:x@localhost/postgres",
        },
        ready: () => Effect.succeed(true),
      },
    ],
  ]);
  const services = { config, registry, targets: ["workers"], log: () => {} };

  writeBundle("first build");
  let watcher: ReturnType<typeof watchServiceBundles> | undefined;
  // Hooks run in the order they were added, and the first one deletes the PID
  // file that `stopServices` needs.
  try {
    await run(startServices(services));
    assert.equal(await waitUntil(() => runningBuild() === "first build"), true);

    watcher = watchServiceBundles({
      config,
      reload: (targets: string[]) =>
        Effect.andThen(
          stopServices({ ...services, targets }),
          startServices({ ...services, targets }),
        ),
    });

    // The watcher compares with its first look at the file.
    await delay(700);
    writeBundle("second build");

    assert.equal(
      await waitUntil(() => runningBuild() === "second build"),
      true,
    );
  } finally {
    watcher?.cleanup();
    if (watcher) await Effect.runPromise(watcher.settled);
    await run(stopServices(services));
  }
});

test("following a service that has not woken yet shows its later output", async (t) => {
  const logsDir = makeTempDir(t);
  const moduleUrl = pathToFileURL(
    path.resolve("server/launcher/service-status.mjs"),
  ).href;
  const follower = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { Effect } from "effect";
       import { tailServiceLogs } from ${JSON.stringify(moduleUrl)};
       await Effect.runPromise(tailServiceLogs({ config: { logsDir: process.argv[1] }, serviceName: "workers", follow: true }));`,
      logsDir,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  t.after(() => follower.kill("SIGKILL"));
  let output = "";
  follower.stdout.on("data", (chunk) => {
    output += String(chunk);
  });

  const logPath = path.join(logsDir, "workers.log");
  assert.equal(await waitUntil(() => existsSync(logPath)), true);
  appendFileSync(logPath, "worker awake\n");
  assert.equal(await waitUntil(() => output.includes("worker awake")), true);

  const exited = once(follower, "exit");
  follower.kill("SIGTERM");
  await exited;
});

test("following an unknown service fails and creates no log", async (t) => {
  const logsDir = makeTempDir(t);
  await assert.rejects(
    Effect.runPromise(
      tailServiceLogs({
        config: { logsDir },
        serviceName: "wrokers",
        follow: true,
      }),
    ),
    /No log file found for "wrokers"/,
  );
  assert.equal(existsSync(path.join(logsDir, "wrokers.log")), false);
});
