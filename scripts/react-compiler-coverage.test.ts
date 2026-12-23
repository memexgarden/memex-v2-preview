import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  listSourceFiles,
  skipKey,
} from "./checks/react-compiler-coverage-lib.mjs";

const isSourceFile = (file: string) => /\.tsx?$/.test(file);

test("lists the source files that sit directly in a root", (context) => {
  const repoRoot = mkdtempSync(join(tmpdir(), "react-compiler-coverage-"));
  context.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  execFileSync("git", ["init", "--quiet"], { cwd: repoRoot });

  const inRoots = [
    "client/src/direct.tsx",
    "client/src/features/nested.tsx",
    "common/src/direct.ts",
    "common/src/features/nested.ts",
  ];
  for (const file of [...inRoots, "server/src/outside.ts"]) {
    mkdirSync(dirname(join(repoRoot, file)), { recursive: true });
    writeFileSync(join(repoRoot, file), "");
  }

  assert.deepEqual(
    listSourceFiles({
      repoRoot,
      sourceRoots: ["client/src", "common/src"],
      isSourceFile,
    }),
    inRoots,
  );
});

test("the skip key holds every reason, sorted and without duplicates", () => {
  const functionKey = "client/src/a.tsx › Card";
  const first = "Mutating a value returned from a function";
  const second = "Cannot reassign variables declared outside of the component";
  assert.equal(
    skipKey(functionKey, [first, second, first]),
    skipKey(functionKey, [second, first]),
  );
  assert.notEqual(
    skipKey(functionKey, [first]),
    skipKey(functionKey, [first, second]),
  );
});
