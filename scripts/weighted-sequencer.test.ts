import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  splitByWeight,
  WeightedSequencer,
  weightOf,
} from "./ci/weighted-sequencer.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const testFiles = (folder: string) =>
  execFileSync(
    "git",
    ["ls-files", `${folder}/src/**/*.test.ts`, `${folder}/src/**/*.test.tsx`],
    { cwd: repoRoot, encoding: "utf8" },
  )
    .trim()
    .split("\n");

const secondsOf = (files: string[]) =>
  files.reduce((sum, file) => sum + weightOf(file), 0);

for (const { folder, count } of [
  { folder: "client", count: 8 },
  { folder: "server", count: 5 },
]) {
  test(`the ${folder} shards run each file once and take about the same time`, () => {
    const files = testFiles(folder);
    const shards = splitByWeight(files, count).map((shard) => shard.files);

    assert.deepEqual(shards.flat().sort(), [...files].sort());
    const seconds = shards.map(secondsOf);
    const average = secondsOf(files) / count;
    assert.ok(
      Math.max(...seconds) < average * 1.05,
      `the shards take ${seconds.join(", ")} seconds`,
    );
  });
}

test("each job makes the same split, whatever the order of its files", () => {
  const files = testFiles("client");
  assert.deepEqual(
    splitByWeight(files.toReversed(), 8),
    splitByWeight(files, 8),
  );
});

function createSequencer(shard?: { index: number; count: number }) {
  const project = {
    name: "app",
    config: { sequence: { groupOrder: 0 }, isolate: true },
  };
  const vitest = {
    config: { shard, root: repoRoot },
    cache: {
      getFileTestResults: () => undefined,
      // Vitest starts the largest file first. This order is the reverse.
      getFileStats: (key: string) => ({ size: -weightOf(key.split(":")[1]!) }),
    },
  };
  const sequencer = new WeightedSequencer(vitest as never);
  const run = async (files: string[]) => {
    const specs = files.map((file) => ({
      project,
      moduleId: path.join(repoRoot, file),
    })) as never[];
    const selected = shard ? await sequencer.shard(specs) : specs;
    const sorted = await sequencer.sort(selected);
    return sorted.map((spec) => path.relative(repoRoot, spec.moduleId));
  };
  return { run };
}

test("the jobs of Vitest partition the files and start the slow ones first", async () => {
  const files = testFiles("client");
  const jobs = await Promise.all(
    [1, 2, 3].map((index) => createSequencer({ index, count: 3 }).run(files)),
  );

  assert.deepEqual(jobs.flat().sort(), [...files].sort());
  for (const job of jobs) {
    const weights = job.map(weightOf);
    assert.deepEqual(
      weights,
      [...weights].sort((left, right) => right - left),
    );
  }
});

test("a run without shards keeps the order of Vitest", async () => {
  const files = testFiles("client");
  const order = (await createSequencer().run(files)).map(weightOf);
  assert.deepEqual(
    order,
    [...order].sort((left, right) => left - right),
  );
});

test("the recorder keeps the slow app tests of a CI log", () => {
  // Lines of the log of run 51885230013.
  const log = [
    "Tests (client-4/6)\tRun tests\t2026-12-26T02:42:01.1Z \u001b[32m✓\u001b[39m \u001b[30m\u001b[46m app \u001b[49m\u001b[39m src/features/tag-picker/logic/tag-folder-changes.test.ts (31 tests) 15438ms",
    "Tests (server-unit-1/2)\tRun tests\t2026-12-26T02:41:03.0Z  ✓  backend  src/features/page-interactions/logic/save-content-entity-logic.processing.test.ts (18 tests) 15841ms",
    "Tests (client-5/6)\tRun tests\t2026-12-26T02:41:03.0Z  ✓  app  src/features/auth/ui/auth-page-logic.unit.test.ts (3 tests) 641ms",
    "Tests (mobile-provider)\tRun tests\t2026-12-26T02:41:03.0Z  ✓  provider  src/features/provider-execution/utils/execution-stop.test.ts (8 tests) 9720ms",
  ].join("\n");
  const output = execFileSync(
    process.execPath,
    [path.join(repoRoot, "scripts/ci/record-test-weights.mjs")],
    { input: log, encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(output), {
    "client/src/features/tag-picker/logic/tag-folder-changes.test.ts": 15,
    "server/services/railway/provider-runtime/src/features/provider-execution/utils/execution-stop.test.ts": 10,
    "server/src/features/page-interactions/logic/save-content-entity-logic.processing.test.ts": 16,
  });
});
