/* oxlint-disable no-console */
/* global console, process */

// React Compiler skips a whole component or hook when it meets code that it
// cannot handle, and the build does not report it. This check runs the
// compiler as the frontend build does and fails for each skipped function that
// is not in `react-compiler-baseline.json`. `--update` rewrites the baseline.
// A baseline key is `file › function — reasons`: every reason that the compiler
// reports for the function, sorted and without duplicates, so a new problem in
// a skipped function fails the check.
//
// Given file paths, it checks only those files: `validate:touched` and the
// pre-commit hook run it that way on changed files. The functions in
// `react-compiler-required.json` must always compile: the check fails for a
// skip of one of them even when the baseline lists it, and `--update` does
// not write such a skip into the baseline.
//
// `client/touchpoints/mobile/src` is not covered: Metro compiles it through
// babel-preset-expo, with other compiler options than the frontend build.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { Worker } from "node:worker_threads";
import { createFileAnalyzer } from "./check-react-compiler-worker.mjs";
import { listSourceFiles } from "./react-compiler-coverage-lib.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const workerUrl = new URL("./check-react-compiler-worker.mjs", import.meta.url);
const WORKER_THRESHOLD = 16;
const baselinePath = resolve(
  repoRoot,
  "scripts/checks/react-compiler-baseline.json",
);
const requiredPath = resolve(
  repoRoot,
  "scripts/checks/react-compiler-required.json",
);
const sourceRoots = [
  "client/src",
  "client/touchpoints/web",
  "client/touchpoints/extension",
  "client/touchpoints/in-page-runtimes",
  "client/touchpoints/obsidian",
  "common/src",
];
const args = process.argv.slice(2);
const update = args.includes("--update");
const fileArgs = args.filter((arg) => !arg.startsWith("--"));
if (update && fileArgs.length > 0) {
  console.error(
    "`--update` rewrites the whole baseline; run it without file paths.",
  );
  process.exit(1);
}

const isSourceFile = (file) =>
  sourceRoots.some((root) => file.startsWith(`${root}/`)) &&
  /\.tsx?$/.test(file) &&
  !file.endsWith(".d.ts") &&
  !/\.(?:test|spec)\./.test(file) &&
  existsSync(resolve(repoRoot, file));

const listAllSourceFiles = () =>
  listSourceFiles({ repoRoot, sourceRoots, isSourceFile });

// Paths from the command line, relative to the repository root. lint-staged
// passes absolute paths, `validate:touched` relative ones.
const listGivenFiles = () =>
  [
    ...new Set(
      fileArgs.map((file) => relative(repoRoot, resolve(process.cwd(), file))),
    ),
  ]
    .filter(isSourceFile)
    .sort();

const resolveWorkerCount = (fileCount) => {
  const raw = process.env.MEMEX_REACT_COMPILER_WORKERS?.trim();
  let requested;
  if (raw) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || String(parsed) !== raw) {
      console.error(
        `MEMEX_REACT_COMPILER_WORKERS must be a positive integer, got "${raw}".`,
      );
      process.exit(1);
    }
    requested = parsed;
  } else {
    const cores = availableParallelism();
    requested = process.env.CI === "true" ? cores : Math.min(cores, 4);
  }
  if (fileCount <= WORKER_THRESHOLD) return 1;
  return Math.max(1, Math.min(requested, fileCount));
};

const analyzeInProcess = async (files) => {
  const analyzeFile = await createFileAnalyzer({ repoRoot });
  let compiled = 0;
  const skipped = new Map();
  const analyzedFunctionKeys = new Set();
  const transformFailures = [];
  for (const file of files) {
    try {
      const result = analyzeFile(file);
      compiled += result.compiled;
      for (const entry of result.skipped) skipped.set(entry.key, entry);
      for (const key of result.functionKeys) analyzedFunctionKeys.add(key);
    } catch (error) {
      const message = String(error?.message ?? error).split("\n")[0];
      transformFailures.push(`${file}: ${message}`);
    }
  }
  return { compiled, skipped, analyzedFunctionKeys, transformFailures };
};

const analyzeWithWorkers = async (files, workerCount) => {
  const cursor = new Int32Array(new SharedArrayBuffer(4));
  const batchSize = Math.max(
    1,
    Math.min(8, Math.ceil(files.length / (workerCount * 4))),
  );
  const workers = [];
  const results = await Promise.all(
    Array.from({ length: workerCount }, () => {
      const worker = new Worker(workerUrl, {
        workerData: {
          reactCompilerWorker: true,
          repoRoot,
          files,
          cursor,
          batchSize,
        },
      });
      workers.push(worker);
      return new Promise((resolveWorker, rejectWorker) => {
        let summary = null;
        worker.on("message", (message) => {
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
  ).catch(async (error) => {
    await Promise.allSettled(workers.map((worker) => worker.terminate()));
    throw error;
  });

  let compiled = 0;
  const skippedEntries = [];
  const analyzedFunctionKeys = new Set();
  const failureEntries = [];
  for (const result of results) {
    compiled += result.compiled;
    for (const item of result.skipped) skippedEntries.push(item);
    for (const key of result.functionKeys) analyzedFunctionKeys.add(key);
    for (const failure of result.transformFailures)
      failureEntries.push(failure);
  }
  skippedEntries.sort((a, b) => a.index - b.index || a.order - b.order);
  const skipped = new Map();
  for (const { entry } of skippedEntries) skipped.set(entry.key, entry);
  failureEntries.sort((a, b) => a.index - b.index);
  const transformFailures = failureEntries.map(({ message }) => message);

  return { compiled, skipped, analyzedFunctionKeys, transformFailures };
};

const startedAt = Date.now();
const isFileMode = fileArgs.length > 0;
const files = isFileMode ? listGivenFiles() : listAllSourceFiles();
if (isFileMode && files.length === 0) process.exit(0);
const workerCount = resolveWorkerCount(files.length);
const { compiled, skipped, analyzedFunctionKeys, transformFailures } =
  workerCount > 1
    ? await analyzeWithWorkers(files, workerCount)
    : await analyzeInProcess(files);

if (transformFailures.length > 0) {
  console.error("Babel could not transform these files:");
  for (const failure of transformFailures) console.error(`  ${failure}`);
  process.exit(1);
}

const currentKeys = [...skipped.keys()].sort();
const readJsonList = (path) =>
  existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
const analyzedFiles = new Set(files);
const fileOfKey = (key) => key.split(" › ")[0];
const baseline = new Set(readJsonList(baselinePath));
const required = readJsonList(requiredPath).filter((key) =>
  analyzedFiles.has(fileOfKey(key)),
);
const requiredSet = new Set(required);
const requiredSkips = [...skipped.values()].filter((entry) =>
  requiredSet.has(entry.functionKey),
);
const requiredMissing = required.filter(
  (key) => !analyzedFunctionKeys.has(key),
);
const newEntries = currentKeys.filter(
  (key) => !baseline.has(key) && !requiredSet.has(skipped.get(key).functionKey),
);
const fixedEntries = [...baseline]
  .filter((key) => analyzedFiles.has(fileOfKey(key)) && !skipped.has(key))
  .sort();

const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(
  `React Compiler: ${files.length} files, ${compiled} compiled, ${currentKeys.length} skipped, ${newEntries.length} new, ${fixedEntries.length} fixed (${seconds}s)`,
);

let failed = false;

if (requiredSkips.length > 0) {
  failed = true;
  console.error(
    `\nReact Compiler skips ${requiredSkips.length} function(s) that must always compile (${relative(repoRoot, requiredPath)}). The baseline cannot accept these:`,
  );
  for (const { key, stopLine } of requiredSkips) {
    console.error(`  ${key} (compiler stopped at line ${stopLine ?? "?"})`);
  }
}

if (requiredMissing.length > 0) {
  failed = true;
  console.error(
    `\nThese functions from ${relative(repoRoot, requiredPath)} no longer exist. Update the list to their new name or place:`,
  );
  for (const key of requiredMissing) console.error(`  ${key}`);
}

if (update) {
  if (failed) process.exit(1);
  writeFileSync(baselinePath, `${JSON.stringify(currentKeys, null, 4)}\n`);
  console.log(`Wrote ${relative(repoRoot, baselinePath)}`);
  process.exit(0);
}

if (fixedEntries.length > 0) {
  console.log(
    `\n${fixedEntries.length} baseline entries now compile. Tighten the baseline with \`pnpm run check:react-compiler --update\`:`,
  );
  for (const key of fixedEntries) console.log(`  ${key}`);
}

if (newEntries.length > 0) {
  failed = true;
  console.error(
    `\nReact Compiler now skips ${newEntries.length} function(s) that it compiled before. Each one loses its memoization:`,
  );
  for (const key of newEntries) {
    const { stopLine } = skipped.get(key);
    console.error(`  ${key} (compiler stopped at line ${stopLine ?? "?"})`);
  }
  console.error(
    "\nFix the code so the compiler can handle it. If the skip is intended, run `pnpm run check:react-compiler --update` and commit the baseline.",
  );
}

if (failed) process.exit(1);
