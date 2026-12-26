import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { stagePart } from "../testing/e2e/scripts/namespace-build.mjs";

function fixture(t: TestContext, name = "web") {
  const root = mkdtempSync(path.join(os.tmpdir(), "namespace-build-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const primary = path.join(root, "primary");
  const slots = path.join(root, "slots");
  const staging = path.join(root, "local");
  const dir = `${name}-20261218T162829928Z-84836`;
  const source = path.join(primary, "parts", dir);
  const stateFile = path.join(primary, "state.json");
  const hash = "b5c6cd0cda4cd6f4";
  function put(file: string, value: string) {
    const target = path.join(source, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, value);
  }
  if (name === "web") {
    put(
      "index.html",
      '<script type="module" src="/assets/web-app-8RhOGXG0.js"></script>',
    );
    put("runtime-config.js", "export {}");
    put("assets/web-app-8RhOGXG0.js", "export {}");
  } else {
    put("functions/manifest.json", JSON.stringify({ functions: [] }));
    for (const file of [
      "runtime/server.js",
      "runtime/workers.js",
      "runtime/provider-runtime.js",
      "functions/server.mjs",
      "auth/server.mjs",
    ]) {
      put(file, "export {}");
    }
  }
  writeFileSync(
    stateFile,
    JSON.stringify({ parts: { [name]: { dir, hash } } }),
  );
  const buildLocally = async () => {
    mkdirSync(staging);
    writeFileSync(path.join(staging, "local"), name);
  };
  return {
    source,
    stateFile,
    options: { name, hash, staging, primary, slots, buildLocally },
  };
}

for (const name of ["web", "runtime"]) {
  test(`an exact ${name} hash clones the primary part without building`, async (t) => {
    const { source, options } = fixture(t, name);
    const reused = await stagePart({
      ...options,
      buildLocally: () => assert.fail("unexpected local build"),
    });
    assert.equal(reused, true);
    assert.equal(existsSync(options.slots), false);
    const file = name === "web" ? "index.html" : "runtime/server.js";
    const original = readFileSync(path.join(source, file));
    const copy = path.join(options.staging, file);
    assert.deepEqual(readFileSync(copy), original);
    writeFileSync(copy, "");
    assert.deepEqual(readFileSync(path.join(source, file)), original);
  });
}

for (const problem of [
  "different hash",
  "missing part",
  "invalid state",
  "missing asset",
  "empty runtime",
]) {
  test(`a primary cache with ${problem} leaves a clean local build`, async (t) => {
    const { source, stateFile, options } = fixture(
      t,
      problem === "empty runtime" ? "runtime" : "web",
    );
    if (problem === "different hash") options.hash = "17f6227dcc7412d2";
    if (problem === "missing part") rmSync(source, { recursive: true });
    if (problem === "invalid state") writeFileSync(stateFile, "{");
    if (problem === "missing asset")
      rmSync(path.join(source, "assets"), { recursive: true });
    if (problem === "empty runtime")
      writeFileSync(path.join(source, "runtime/server.js"), "");
    assert.equal(await stagePart(options), false);
    assert.deepEqual(readdirSync(options.staging), ["local"]);
  });
}

test("a single slot serializes local builds and is released on failure", async (t) => {
  const { options } = fixture(t);
  const previous = process.env.MEMEX_E2E_BUILD_CONCURRENCY;
  process.env.MEMEX_E2E_BUILD_CONCURRENCY = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.MEMEX_E2E_BUILD_CONCURRENCY;
    else process.env.MEMEX_E2E_BUILD_CONCURRENCY = previous;
  });
  let active = 0;
  let peak = 0;
  const results = await Promise.allSettled(
    [0, 1].map((i) =>
      stagePart({
        ...options,
        primary: null,
        staging: options.staging + i,
        buildLocally: async () => {
          active++;
          peak = Math.max(peak, active);
          await sleep(50);
          active--;
          if (i === 0) throw new Error("build failed");
        },
      }),
    ),
  );
  assert.equal(peak, 1);
  assert.deepEqual(
    results.map((result) => result.status),
    ["rejected", "fulfilled"],
  );
  assert.deepEqual(readdirSync(options.slots), []);
});
