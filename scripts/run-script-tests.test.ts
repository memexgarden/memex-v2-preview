import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  estimateScriptTestWeight,
  parseShard,
  selectScriptTests,
} from "./run-script-tests.ts";

test("parseShard accepts valid 1-based shards and rejects invalid specs", () => {
  assert.deepEqual(parseShard("1/3"), { index: 1, count: 3 });
  assert.deepEqual(parseShard(" 3/3 "), { index: 3, count: 3 });
  assert.throws(() => parseShard("0/3"), /between 1 and 3/);
  assert.throws(() => parseShard("4/3"), /between 1 and 3/);
  assert.throws(() => parseShard("1/0"), /at least 1/);
  assert.throws(() => parseShard("one/three"), /<index>\/<count>/);
});

test("selectScriptTests orders heaviest files first and partitions every file across shards once", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "script-shards-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "scripts"), { recursive: true });

  const fixtureFiles: Record<string, string> = {
    "scripts/heavy.test.ts": Array.from(
      { length: 12 },
      (_, i) => `test("case ${i}", () => {});\n`,
    ).join(""),
    "scripts/medium-a.test.ts": Array.from(
      { length: 6 },
      (_, i) => `test("case ${i}", () => {});\n`,
    ).join(""),
    "scripts/medium-b.test.ts": Array.from(
      { length: 6 },
      (_, i) => `test("case ${i}", () => {});\n`,
    ).join(""),
    "scripts/light-a.test.ts": 'test("case", () => {});\n',
    "scripts/light-b.test.ts": 'test("case", () => {});\n',
    "scripts/light-c.test.ts": 'test("case", () => {});\n',
  };
  for (const [file, content] of Object.entries(fixtureFiles)) {
    writeFileSync(path.join(dir, file), content);
  }

  const all = selectScriptTests({ root: dir });
  assert.equal(all[0], "scripts/heavy.test.ts");
  assert.equal(all.length, Object.keys(fixtureFiles).length);

  const shards = [1, 2, 3].map((index) =>
    selectScriptTests({ root: dir, shard: { index, count: 3 } }),
  );
  const combined = shards.flat().toSorted();
  assert.deepEqual(combined, Object.keys(fixtureFiles).toSorted());

  const weights = shards.map((shard) =>
    shard.reduce(
      (sum, file) => sum + estimateScriptTestWeight(path.join(dir, file)),
      0,
    ),
  );
  // Heavy file lands alone or with only light files; mediums balance the other bins.
  assert.ok(
    Math.max(...weights) - Math.min(...weights) <=
      estimateScriptTestWeight(path.join(dir, "scripts/heavy.test.ts")),
    `Expected balanced shard weights, got ${weights.join(", ")}`,
  );
});
