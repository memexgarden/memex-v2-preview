// React Compiler skips a component or a hook that it cannot compile. A
// skipped component renders its whole subtree again on each render, and a
// read that is stale under the compiler stays hidden. The frontend build sets
// `panicThreshold: "all_errors"`, so a compile error stops the build. But the
// build does not see a function that `"use no memo"` turns off, a file that
// no page imports yet, or a project that relaxes the threshold. This check
// runs the compiler over each source file as the build does, and fails for
// each skipped function that `baselines/react-compiler.json` does not list.
// `--update` writes the baseline again.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import {
  createFileAnalyzer,
  type SkippedFunction,
  type WorkerSummary,
} from "./check-react-compiler-worker.ts";
import { resolveLocalWorkers } from "./dev-slot.ts";

const defaultRoot = fileURLToPath(new URL("..", import.meta.url));
const workerUrl = new URL("./check-react-compiler-worker.ts", import.meta.url);
const SOURCE_ROOTS = ["client/src", "common/src"];
const WORKER_THRESHOLD = 16;

export interface ReactCompilerAnalysis {
  compiled: number;
  skipped: Map<string, number | null>;
  failures: string[];
}

function sourceFiles(root: string): string[] {
  return execFileSync(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      ...SOURCE_ROOTS.flatMap((source) => [
        `${source}/**/*.ts`,
        `${source}/**/*.tsx`,
      ]),
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 },
  )
    .split("\n")
    .filter(
      (file) =>
        file &&
        !file.endsWith(".d.ts") &&
        !/\.(?:test|spec)\./.test(file) &&
        existsSync(path.join(root, file)),
    )
    .toSorted();
}

export function resolveWorkerCount(
  fileCount: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.REACT_COMPILER_WORKERS?.trim();
  let requested: number;
  if (raw) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || String(parsed) !== raw) {
      throw new Error(
        `REACT_COMPILER_WORKERS must be a positive integer, got "${raw}".`,
      );
    }
    requested = parsed;
  } else {
    const cores = availableParallelism();
    requested =
      env.CI === "true"
        ? cores
        : (resolveLocalWorkers(env) ?? Math.min(cores, 4));
  }
  if (fileCount <= WORKER_THRESHOLD) {
    return 1;
  }
  return Math.max(1, Math.min(requested, fileCount));
}

function analyzeInProcess(
  root: string,
  files: readonly string[],
): ReactCompilerAnalysis {
  const analyze = createFileAnalyzer(root);
  let compiled = 0;
  const skipped = new Map<string, number | null>();
  const failures: string[] = [];
  for (const file of files) {
    try {
      const result = analyze(file);
      compiled += result.compiled;
      for (const { key, stopLine } of result.skipped) {
        skipped.set(key, stopLine);
      }
    } catch (error) {
      failures.push(`${file}: ${String(error).split("\n")[0]}`);
    }
  }
  return { compiled, skipped, failures };
}

async function analyzeWithWorkers(
  root: string,
  files: readonly string[],
  workerCount: number,
): Promise<ReactCompilerAnalysis> {
  const cursor = new Int32Array(new SharedArrayBuffer(4));
  const batchSize = Math.max(
    1,
    Math.min(8, Math.ceil(files.length / (workerCount * 4))),
  );
  const workers: Worker[] = [];
  const summaries = await Promise.all(
    Array.from({ length: workerCount }, () => {
      const worker = new Worker(workerUrl, {
        workerData: {
          reactCompilerWorker: true,
          root,
          files,
          cursor,
          batchSize,
        },
      });
      workers.push(worker);
      return new Promise<WorkerSummary>((resolveWorker, rejectWorker) => {
        let summary: WorkerSummary | null = null;
        worker.on("message", (message: WorkerSummary) => {
          summary = message;
        });
        worker.on("error", rejectWorker);
        worker.on("exit", (code) => {
          if (code !== 0) {
            rejectWorker(
              new Error(`React Compiler worker exited with code ${code}`),
            );
            return;
          }
          if (!summary) {
            rejectWorker(
              new Error("React Compiler worker exited without a result"),
            );
            return;
          }
          resolveWorker(summary);
        });
      });
    }),
  ).catch(async (error: unknown) => {
    await Promise.allSettled(workers.map((worker) => worker.terminate()));
    throw error;
  });

  let compiled = 0;
  const skippedEntries: {
    index: number;
    order: number;
    entry: SkippedFunction;
  }[] = [];
  const failureEntries: { index: number; message: string }[] = [];
  for (const summary of summaries) {
    compiled += summary.compiled;
    skippedEntries.push(...summary.skipped);
    failureEntries.push(...summary.failures);
  }
  skippedEntries.sort((a, b) => a.index - b.index || a.order - b.order);
  const skipped = new Map<string, number | null>();
  for (const { entry } of skippedEntries) {
    skipped.set(entry.key, entry.stopLine);
  }
  failureEntries.sort((a, b) => a.index - b.index);
  const failures = failureEntries.map(({ message }) => message);
  return { compiled, skipped, failures };
}

export async function analyzeFiles({
  root,
  files,
  workerCount,
}: {
  root: string;
  files: readonly string[];
  workerCount: number;
}): Promise<ReactCompilerAnalysis> {
  return workerCount > 1
    ? await analyzeWithWorkers(root, files, workerCount)
    : analyzeInProcess(root, files);
}

async function main(): Promise<void> {
  const started = Date.now();
  const root = defaultRoot;
  const baselinePath = path.join(root, "scripts/baselines/react-compiler.json");
  const files = sourceFiles(root);
  let workerCount: number;
  try {
    workerCount = resolveWorkerCount(files.length);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const { compiled, skipped, failures } = await analyzeFiles({
    root,
    files,
    workerCount,
  });
  if (failures.length > 0) {
    console.error(
      ["Babel could not transform these files:", ...failures].join("\n  "),
    );
    process.exit(1);
  }

  const current = [...skipped.keys()].toSorted();
  const baseline = new Set<string>(
    existsSync(baselinePath)
      ? (JSON.parse(readFileSync(baselinePath, "utf8")) as string[])
      : [],
  );
  const added = current.filter((key) => !baseline.has(key));
  const fixed = [...baseline].filter((key) => !skipped.has(key)).toSorted();
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `React Compiler: ${files.length} files, ${compiled} functions compiled, ${current.length} skipped, ${added.length} new, ${fixed.length} fixed (${seconds} s)`,
  );

  if (process.argv.includes("--update")) {
    writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`Wrote ${path.relative(root, baselinePath)}`);
    process.exit(0);
  }
  if (fixed.length > 0) {
    console.log(
      [
        `\nThe compiler now compiles ${fixed.length} function(s) of the baseline. Remove them from the baseline with \`pnpm run check:react-compiler --update\`:`,
        ...fixed,
      ].join("\n  "),
    );
  }
  if (added.length > 0) {
    console.error(
      [
        `\nReact Compiler skips ${added.length} function(s) that the baseline does not list. Each one loses its memoization:`,
        ...added.map(
          (key) =>
            `${key} (the compiler stopped at line ${skipped.get(key) ?? "?"})`,
        ),
      ].join("\n  "),
    );
    console.error(
      "\nChange the code so that the compiler can compile it. The message names the rule of React that the code breaks. Only a person decides that a skip may stay: then run `pnpm run check:react-compiler --update`, and commit the baseline.",
    );
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await main();
}
