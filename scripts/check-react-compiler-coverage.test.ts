import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { listSourceFiles } from "./checks/react-compiler-coverage-lib.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const coverageScript = resolve(
  repoRoot,
  "scripts/checks/check-react-compiler-coverage.mjs",
);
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

const isSourceFile = (file: string) =>
  sourceRoots.some((root) => file.startsWith(`${root}/`)) &&
  /\.tsx?$/.test(file) &&
  !file.endsWith(".d.ts") &&
  !/\.(?:test|spec)\./.test(file) &&
  existsSync(resolve(repoRoot, file));

const fileOfKey = (key: string) => key.split(" › ")[0] ?? "";

function readRealSubset(minFiles: number): string[] {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as string[];
  const required = JSON.parse(readFileSync(requiredPath, "utf8")) as string[];
  const files = new Set<string>();
  for (const key of [...baseline, ...required]) {
    const file = fileOfKey(key);
    if (file && isSourceFile(file)) files.add(file);
  }
  if (files.size < minFiles) {
    for (const file of listSourceFiles({
      repoRoot,
      sourceRoots,
      isSourceFile,
    })) {
      files.add(file);
      if (files.size >= minFiles) break;
    }
  }
  return [...files].sort();
}

function runCoverage(files: string[], workers?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (workers === undefined) {
    delete env.MEMEX_REACT_COMPILER_WORKERS;
  } else {
    env.MEMEX_REACT_COMPILER_WORKERS = workers;
  }
  const result = spawnSync(process.execPath, [coverageScript, ...files], {
    cwd: repoRoot,
    env,
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout.replace(/\(\d+\.\d+s\)/g, "(Xs)"),
    stderr: result.stderr,
  };
}

test("worker mode matches single-threaded mode on a real subset above the worker threshold", () => {
  const files = readRealSubset(24);
  assert.ok(files.length > 16, `expected > 16 real files, got ${files.length}`);

  const single = runCoverage(files, "1");
  const parallel = runCoverage(files, "3");

  assert.equal(single.status, 0, single.stderr);
  assert.equal(parallel.status, 0, parallel.stderr);
  assert.equal(parallel.stdout, single.stdout);
  assert.equal(parallel.stderr, single.stderr);
  const summary =
    /React Compiler: (\d+) files, (\d+) compiled, (\d+) skipped, 0 new, 0 fixed/.exec(
      parallel.stdout,
    );
  assert.ok(summary, `unexpected summary output: ${parallel.stdout}`);
  assert.equal(Number(summary[1]), files.length);
  assert.ok(Number(summary[2]) > 0, "expected compiled functions in subset");
  assert.ok(Number(summary[3]) > 0, "expected baseline skips in subset");
});

test("small touched-file lists stay in-process and match single-threaded mode", () => {
  const files = readRealSubset(4).slice(0, 4);
  const single = runCoverage(files, "1");
  const defaultRun = runCoverage(files);

  assert.equal(single.status, 0, single.stderr);
  assert.equal(defaultRun.status, 0, defaultRun.stderr);
  assert.equal(defaultRun.stdout, single.stdout);
  assert.equal(defaultRun.stderr, single.stderr);
});

test("rejects invalid MEMEX_REACT_COMPILER_WORKERS values", () => {
  const files = readRealSubset(1).slice(0, 1);
  const invalid = runCoverage(files, "0");

  assert.equal(invalid.status, 1);
  assert.match(
    invalid.stderr,
    /MEMEX_REACT_COMPILER_WORKERS must be a positive integer/,
  );
});
