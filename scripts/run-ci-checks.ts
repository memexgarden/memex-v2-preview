// Runs the `ci:checks` sequence inside one `heavy` dev-slot with bounded local
// check concurrency.
//
// `pnpm run --no-bail "/^check:/"` starts every matching `check:*` script at
// once, which spikes 20+ compilers, linters, and test runners on a laptop.
// Locally this runner keeps concurrency at `resolveLocalWorkers()` while
// holding a single machine-wide `heavy` slot; on CI it keeps high parallelism.
//
// Usage:
//   node scripts/run-ci-checks.ts "^check:"
//   node scripts/run-ci-checks.ts "^check:(?!scripts$)"
import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { resolveLocalWorkers, withDevSlot } from "./dev-slot.ts";

interface PackageManifest {
  scripts?: Record<string, string>;
}

interface CheckResult {
  name: string;
  code: number;
  output: string;
}

export function selectCheckScripts(
  scripts: Record<string, string>,
  pattern: string,
): string[] {
  const regex = new RegExp(pattern);
  return Object.keys(scripts).filter((name) => regex.test(name));
}

export function resolveCheckConcurrency(
  env: NodeJS.ProcessEnv = process.env,
  parallelism: number = os.availableParallelism(),
): number {
  const local = resolveLocalWorkers(env, { parallelism });
  if (local !== undefined) {
    return local;
  }
  return Math.max(4, parallelism);
}

function pnpmCommand(): string {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

function runStreaming(
  command: string,
  args: string[],
  cwd: string,
): Promise<number> {
  return new Promise((resolveExit, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      env: process.env,
      shell: process.platform === "win32",
    });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      resolveExit(signal ? 1 : (code ?? 1)),
    );
  });
}

function runBuffered(
  command: string,
  args: string[],
  cwd: string,
): Promise<{ code: number; output: string }> {
  return new Promise((resolveExit, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
      shell: process.platform === "win32",
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.once("error", reject);
    child.once("close", (code, signal) => {
      resolveExit({
        code: signal ? 1 : (code ?? 1),
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

export async function runWithConcurrency<Item, Result>(
  items: readonly Item[],
  concurrency: number,
  worker: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results: Result[] = Array.from({ length: items.length });
  let nextIndex = 0;

  async function loop(): Promise<void> {
    while (true) {
      const current = nextIndex;
      if (current >= items.length) {
        return;
      }
      nextIndex++;
      results[current] = await worker(items[current]!);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => loop()));
  return results;
}

async function runChecks(root: string, pattern: string): Promise<number> {
  const manifest = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ) as PackageManifest;
  const checkNames = selectCheckScripts(manifest.scripts ?? {}, pattern);
  const pnpm = pnpmCommand();

  const nodeVersionCode = await runStreaming(
    pnpm,
    ["run", "node-version:check"],
    root,
  );
  if (nodeVersionCode !== 0) {
    return nodeVersionCode;
  }

  const serverBuildCode = await runStreaming(
    pnpm,
    ["--filter", "server...", "run", "build"],
    root,
  );
  if (serverBuildCode !== 0) {
    return serverBuildCode;
  }

  if (checkNames.length === 0) {
    return 0;
  }

  const concurrency = resolveCheckConcurrency();
  const outcomes = await runWithConcurrency(
    checkNames,
    concurrency,
    async (name): Promise<CheckResult> => {
      const { code, output } = await runBuffered(pnpm, ["run", name], root);
      process.stdout.write(`\n> ${name}${code === 0 ? "" : " (FAILED)"}\n`);
      if (output.length > 0) {
        process.stdout.write(output);
        if (!output.endsWith("\n")) {
          process.stdout.write("\n");
        }
      }
      return { name, code, output };
    },
  );

  const failed = outcomes.filter((outcome) => outcome.code !== 0);
  if (failed.length > 0) {
    process.stderr.write(
      `\nFailed checks (${failed.length}/${outcomes.length}): ${failed.map((f) => f.name).join(", ")}\n`,
    );
    return 1;
  }
  return 0;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const pattern = process.argv[2] ?? "^check:";
  const root = fileURLToPath(new URL("..", import.meta.url));
  withDevSlot("heavy", () => runChecks(root, pattern), {
    command: `run-ci-checks ${pattern}`,
    cwd: root,
  })
    .then((code) => {
      process.exit(code);
    })
    .catch((error) => {
      process.stderr.write(
        `[run-ci-checks] ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exit(1);
    });
}
