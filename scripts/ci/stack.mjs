/* oxlint-disable no-console */
// An isolated local backend (a namespace of testing/e2e/scripts/
// backend-namespace.mjs) for one CI job or one local ship step. By default it
// starts with no provider key and an empty database. It is deleted afterwards.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unansweredRequests } from "../../testing/e2e/scripts/unanswered-requests.mjs";

export const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

const namespace = process.env.MEMEX_CI_NAMESPACE?.trim() || "ci";
// 7000 puts the highest ports above the range that Linux gives to outgoing
// connections (32768-60999), so none of them takes a port of the stack.
const portOffset = process.env.MEMEX_CI_PORT_OFFSET?.trim() || "7000";
const home = path.join(repoRoot, ".cache/e2e", namespace);
const lockFile = path.join(repoRoot, `.cache/e2e/${namespace}.ci-lock`);

export function run(command, args, { env, cwd = repoRoot } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      code === 0
        ? resolve()
        : reject(
            new Error(
              `${command} ${args.slice(0, 4).join(" ")} ended with ${signal ?? `exit code ${code}`}.`,
            ),
          ),
    );
  });
}

export const namespaceTool = (...args) =>
  run(process.execPath, ["testing/e2e/scripts/backend-namespace.mjs", ...args]);

function takeLock() {
  mkdirSync(path.dirname(lockFile), { recursive: true });
  if (existsSync(lockFile)) {
    const owner = Number(readFileSync(lockFile, "utf8"));
    let alive = true;
    try {
      process.kill(owner, 0);
    } catch {
      alive = false;
    }
    if (alive) {
      throw new Error(
        `Process ${owner} of this checkout uses the test backend "${namespace}". Wait for it, or set MEMEX_CI_NAMESPACE and MEMEX_CI_PORT_OFFSET.`,
      );
    }
    rmSync(lockFile);
  }
  writeFileSync(lockFile, String(process.pid), { flag: "wx" });
}

function printLogs() {
  const infoFile = path.join(home, "namespace.json");
  if (!existsSync(infoFile)) return;
  const { logsDir } = JSON.parse(readFileSync(infoFile, "utf8"));
  if (!existsSync(logsDir)) return;
  for (const name of readdirSync(logsDir)) {
    if (!name.endsWith(".log")) continue;
    const lines = readFileSync(path.join(logsDir, name), "utf8").split("\n");
    console.log(`--- ${name}\n${lines.slice(-40).join("\n")}`);
  }
}

/** A test that needs an answer which the fake OpenRouter lacks must fail. */
function checkAnswers(logsDir) {
  const requests = unansweredRequests(logsDir);
  if (requests.length === 0) return;
  throw new Error(
    `The fake OpenRouter had no answer for ${requests.length} request(s):\n${[...new Set(requests)].join("\n")}`,
  );
}

/**
 * The first request starts the background workers. They answer 503 until each
 * runner is ready.
 */
export async function startWorkers(origin) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const { status } = await fetch(`${origin}/ping`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (status === 200) return;
    if (status !== 503 || Date.now() > deadline) {
      throw new Error(`The background workers answered ${status} to /ping.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Builds what changed, starts the backend, runs `use`, and deletes it. With
 * `providerKeys`, the lines of its provider-keys.env, it also gets the seeded
 * accounts and the optional programs, as in a full local run. Without `web`,
 * it neither builds nor serves the web app. With `workers`, the background
 * workers run before `use` starts.
 */
export async function withStack(
  use,
  { providerKeys, web = true, workers = false } = {},
) {
  takeLock();
  // Ctrl-C also reaches the running child, so the cleanup below still runs.
  const keepAlive = () => {};
  process.on("SIGINT", keepAlive);
  process.on("SIGTERM", keepAlive);
  try {
    // `up` downloads the pinned programs that this folder does not have.
    mkdirSync(path.join(repoRoot, ".cache/native-backend/programs"), {
      recursive: true,
    });
    const parts = web ? [] : ["--no-web"];
    await namespaceTool("build", ...parts);
    // What an interrupted run left behind.
    if (existsSync(home)) await namespaceTool("destroy", namespace);
    if (providerKeys !== undefined) {
      mkdirSync(home, { recursive: true, mode: 0o700 });
      writeFileSync(path.join(home, "provider-keys.env"), providerKeys, {
        mode: 0o600,
      });
    }
    await namespaceTool(
      "up",
      namespace,
      "--port-offset",
      portOffset,
      ...parts,
      ...(providerKeys === undefined
        ? ["--no-seed", "--no-demo-search", "--no-optional"]
        : []),
    );
    const { baseUrl, logsDir, ports } = JSON.parse(
      readFileSync(path.join(home, "namespace.json"), "utf8"),
    );
    if (workers) await startWorkers(`http://127.0.0.1:${ports.workers}`);
    await use({ namespace, home, baseUrl, portOffset });
    checkAnswers(logsDir);
  } catch (error) {
    // The cleanup deletes the logs, and nobody can look at a CI runner.
    if (process.env.CI) printLogs();
    throw error;
  } finally {
    if (existsSync(home)) await namespaceTool("destroy", namespace);
    rmSync(lockFile, { force: true });
    process.off("SIGINT", keepAlive);
    process.off("SIGTERM", keepAlive);
  }
}
