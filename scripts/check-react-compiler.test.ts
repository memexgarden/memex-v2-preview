import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeFiles, resolveWorkerCount } from "./check-react-compiler.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

test("resolveWorkerCount respects thresholds, CI defaults, and rejects invalid overrides", () => {
  assert.equal(resolveWorkerCount(8, { REACT_COMPILER_WORKERS: "4" }), 1);
  assert.equal(resolveWorkerCount(24, { REACT_COMPILER_WORKERS: "3" }), 3);
  assert.equal(resolveWorkerCount(20, { REACT_COMPILER_WORKERS: "99" }), 20);
  assert.throws(
    () => resolveWorkerCount(24, { REACT_COMPILER_WORKERS: "0" }),
    /REACT_COMPILER_WORKERS must be a positive integer/,
  );
  assert.throws(
    () => resolveWorkerCount(24, { REACT_COMPILER_WORKERS: "abc" }),
    /REACT_COMPILER_WORKERS must be a positive integer/,
  );
});

test("worker pool produces identical compiled, skipped, and failure results to single-threaded mode", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "react-compiler-workers-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "client/src"), { recursive: true });
  symlinkSync(
    path.join(repoRoot, "client/package.json"),
    path.join(dir, "client/package.json"),
  );
  symlinkSync(
    path.join(repoRoot, "client/node_modules"),
    path.join(dir, "client/node_modules"),
  );

  const files: string[] = [];
  for (let index = 0; index < 20; index++) {
    const file = `client/src/comp-${String(index).padStart(2, "0")}.tsx`;
    files.push(file);
    if (index === 5) {
      writeFileSync(
        path.join(dir, file),
        `export function OptedOut() {\n  "use no memo";\n  return <div>skip</div>;\n}\n`,
      );
    } else if (index === 12) {
      writeFileSync(
        path.join(dir, file),
        `export function Broken( {\n  return <div/>;\n}\n`,
      );
    } else {
      writeFileSync(
        path.join(dir, file),
        `export function Comp${index}({ label }: { label: string }) {\n  return <span>{label}</span>;\n}\n`,
      );
    }
  }

  const single = await analyzeFiles({ root: dir, files, workerCount: 1 });
  const parallel = await analyzeFiles({ root: dir, files, workerCount: 3 });

  assert.equal(parallel.compiled, single.compiled);
  assert.equal(parallel.compiled, 18);
  assert.deepEqual(
    [...parallel.skipped.entries()],
    [...single.skipped.entries()],
  );
  assert.equal(parallel.skipped.size, 1);
  assert.deepEqual(parallel.failures, single.failures);
  assert.equal(parallel.failures.length, 1);
});
