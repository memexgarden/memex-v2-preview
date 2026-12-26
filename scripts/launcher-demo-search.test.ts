import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { seedLocalDemoSearch } from "../server/launcher/prepare-local.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function createLocalStack(t: TestContext) {
  const pgDataDir = mkdtempSync(path.join(os.tmpdir(), "demo-search-"));
  t.after(() => rmSync(pgDataDir, { recursive: true, force: true }));
  const calls = path.join(pgDataDir, "calls");
  const nodeBin = path.join(pgDataDir, "node");
  writeFileSync(nodeBin, `#!/bin/sh\necho "$*" >> "${calls}"\n`, {
    mode: 0o755,
  });
  // The SQL seed writes this marker first.
  writeFileSync(path.join(pgDataDir, ".seeded"), "");
  const config = {
    mode: "local",
    repoRoot,
    nodeBin,
    pgDataDir,
    portOffset: 0,
  };
  return {
    seed: (options?: { items?: boolean }) =>
      Effect.runPromise(seedLocalDemoSearch(config, options)),
    readCalls: () => readFileSync(calls, "utf8").trim().split("\n"),
    isSeeded: () =>
      existsSync(path.join(pgDataDir, ".landing-demo-search-seeded")),
  };
}

const SCRIPT = "--import tsx server/scripts/dev/seed-landing-demo-search.ts";

test("a start without the demo items still makes the search collection", async (t) => {
  const stack = createLocalStack(t);

  await stack.seed({ items: false });

  assert.deepEqual(stack.readCalls(), [`${SCRIPT} --collection-only`]);
  assert.equal(stack.isSeeded(), false);
});

test("a later start indexes the demo items one time", async (t) => {
  const stack = createLocalStack(t);

  await stack.seed({ items: false });
  await stack.seed();
  await stack.seed();

  assert.deepEqual(stack.readCalls(), [`${SCRIPT} --collection-only`, SCRIPT]);
  assert.equal(stack.isSeeded(), true);
});
