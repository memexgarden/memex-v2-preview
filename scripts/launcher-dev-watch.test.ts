import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { watchServiceBundles } from "../server/launcher/functions-watch.mjs";
import { tailServiceLogs } from "../server/launcher/tail-service-logs.mjs";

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

test("a rebuilt bundle in a custom runtime directory reloads its service", async (t) => {
  const dir = makeTempDir(t);
  const runtimeRoot = path.join(dir, "custom-runtime");
  mkdirSync(path.join(runtimeRoot, "runtime"), { recursive: true });
  const bundle = path.join(runtimeRoot, "runtime/workers.js");
  writeFileSync(bundle, "// first build");

  const reloads: string[][] = [];
  const stop = watchServiceBundles({
    config: {
      mode: "local",
      repoRoot: path.join(dir, "repo"),
      env: { MEMEX_RUNTIME_ROOT: runtimeRoot },
    },
    reload: async (targets: string[]) => {
      reloads.push(targets);
    },
  });
  t.after(stop);

  // The watcher compares with its first look at the file.
  await delay(700);
  writeFileSync(bundle, "// second build, which is longer");

  assert.equal(await waitUntil(() => reloads.length > 0), true);
  assert.deepEqual(reloads, [["workers"]]);
});

test("following a service that has not woken yet shows its later output", async (t) => {
  const logsDir = makeTempDir(t);
  const moduleUrl = pathToFileURL(
    path.resolve("server/launcher/tail-service-logs.mjs"),
  ).href;
  const follower = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { tailServiceLogs } from ${JSON.stringify(moduleUrl)};
       await tailServiceLogs({ config: { logsDir: process.argv[1] }, serviceName: "workers", follow: true });`,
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
    tailServiceLogs({
      config: { logsDir },
      serviceName: "wrokers",
      follow: true,
    }),
    /No log file found for "wrokers"/,
  );
  assert.equal(existsSync(path.join(logsDir, "wrokers.log")), false);
});
