import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

// Each case runs the `check:knip` command of package.json in a small project.
const repository = fileURLToPath(new URL("..", import.meta.url));
const KNIP = path.join(repository, "node_modules/knip/bin/knip.js");
const BASELINE = "scripts/baselines/knip.json";

interface Baseline {
  version: number;
  suppressions: Record<string, Record<string, Record<string, object>>>;
}

const checkArguments = (() => {
  const manifest = JSON.parse(
    readFileSync(path.join(repository, "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  let parts = (manifest.scripts["check:knip"] ?? "").split(" ");
  if (parts[0] === "node" && parts[1] === "scripts/dev-slot.ts") {
    const separator = parts.indexOf("--");
    assert.ok(separator > 0, "dev-slot wrapper must use `--` before knip");
    parts = parts.slice(separator + 1);
  }
  const [command, ...args] = parts;
  assert.equal(command, "knip");
  return args;
})();

function project(t: TestContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), "check-knip-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write(
    "package.json",
    '{ "name": "fixture", "private": true, "type": "module" }\n',
  );
  write(
    "knip.jsonc",
    '{ "entry": ["src/main.ts"], "project": ["src/**/*.ts"] }\n',
  );
  write(
    "src/main.ts",
    'import { used } from "./used.ts";\nconsole.log(used);\n',
  );
  write("src/used.ts", "export const used = 1;\nexport const oldName = 2;\n");
  write("src/orphan.ts", "export const orphan = 3;\n");
  mkdirSync(path.join(root, path.dirname(BASELINE)), { recursive: true });
  const check = (...extra: string[]) => {
    const result = spawnSync(
      process.execPath,
      [KNIP, ...checkArguments, ...extra],
      { cwd: root, encoding: "utf8", env: { ...process.env, CI: "" } },
    );
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const baseline = () =>
    JSON.parse(readFileSync(path.join(root, BASELINE), "utf8")) as Baseline;
  return { root, write, check, baseline };
}

function acceptAll(fixture: ReturnType<typeof project>) {
  const result = fixture.check("--suppress-all");
  assert.equal(result.status, 0, result.output);
}

function assertSorted(baseline: Baseline) {
  const sorted = (keys: string[]) => [...keys].sort();
  const files = Object.keys(baseline.suppressions);
  assert.deepEqual(files, sorted(files));
  for (const [file, types] of Object.entries(baseline.suppressions)) {
    assert.ok(!path.isAbsolute(file) && !file.startsWith(".."), file);
    assert.deepEqual(Object.keys(types), sorted(Object.keys(types)), file);
    for (const [type, names] of Object.entries(types)) {
      const keys = Object.keys(names);
      assert.ok(keys.length > 0, `${file} ${type}`);
      assert.deepEqual(keys, sorted(keys), `${file} ${type}`);
    }
  }
}

test("passes when the baseline lists each finding by its path and name", (t) => {
  const fixture = project(t);
  assert.equal(fixture.check().status, 1);
  acceptAll(fixture);
  assert.deepEqual(fixture.baseline().suppressions, {
    "src/orphan.ts": { files: { "src/orphan.ts": {} } },
    "src/used.ts": { exports: { oldName: {} } },
  });
  assertSorted(fixture.baseline());
  const result = fixture.check();
  assert.equal(result.status, 0, result.output);
});

test("fails a new finding, and pruning does not add it", (t) => {
  const fixture = project(t);
  acceptAll(fixture);
  fixture.write("src/new-orphan.ts", "export const newOrphan = 4;\n");
  const before = readFileSync(path.join(fixture.root, BASELINE), "utf8");
  const result = fixture.check();
  assert.equal(result.status, 1);
  assert.match(result.output, /src\/new-orphan\.ts/);
  assert.equal(fixture.check("--prune-suppressions").status, 0);
  assert.equal(readFileSync(path.join(fixture.root, BASELINE), "utf8"), before);
  assert.equal(fixture.check().status, 1);
});

test("fails a resolved finding until pruning removes only it", (t) => {
  const fixture = project(t);
  acceptAll(fixture);
  rmSync(path.join(fixture.root, "src/orphan.ts"));
  const result = fixture.check();
  assert.equal(result.status, 1);
  assert.match(result.output, /1 suppression no longer applies/);
  assert.equal(fixture.check("--prune-suppressions").status, 0);
  assert.deepEqual(fixture.baseline().suppressions, {
    "src/used.ts": { exports: { oldName: {} } },
  });
  assert.equal(fixture.check().status, 0);
});

test("fails a finding that replaces a listed one at the same count", (t) => {
  const fixture = project(t);
  acceptAll(fixture);
  fixture.write(
    "src/used.ts",
    "export const used = 1;\nexport const newName = 2;\n",
  );
  const result = fixture.check();
  assert.equal(result.status, 1);
  assert.match(result.output, /newName/);
  assert.match(result.output, /1 suppression no longer applies/);
});

test("fails a listed file that moves to another path", (t) => {
  const fixture = project(t);
  acceptAll(fixture);
  mkdirSync(path.join(fixture.root, "src/moved"));
  renameSync(
    path.join(fixture.root, "src/orphan.ts"),
    path.join(fixture.root, "src/moved/orphan.ts"),
  );
  const result = fixture.check();
  assert.equal(result.status, 1);
  assert.match(result.output, /src\/moved\/orphan\.ts/);
  assert.match(result.output, /1 suppression no longer applies/);
});

test("fails when Knip cannot read its configuration or the baseline", (t) => {
  const fixture = project(t);
  acceptAll(fixture);
  fixture.write(BASELINE, "{ not json\n");
  assert.equal(fixture.check().status, 2);
  fixture.write(BASELINE, '{ "version": 2, "suppressions": {} }\n');
  assert.equal(fixture.check().status, 2);
  fixture.write(BASELINE, '{ "version": 1, "suppressions": {} }\n');
  fixture.write("knip.jsonc", '{ "entry": [\n');
  const result = fixture.check();
  assert.equal(result.status, 2);
  assert.match(result.output, /Error loading .*knip\.jsonc/);
});

test("fails a configuration entry that matches no file", (t) => {
  const fixture = project(t);
  fixture.write(
    "knip.jsonc",
    '{ "entry": ["src/main.ts", "src/gone.ts"], "project": ["src/**/*.ts"] }\n',
  );
  acceptAll(fixture);
  const result = fixture.check();
  assert.equal(result.status, 1);
  assert.match(result.output, /src\/gone\.ts/);
});

test("the repository baseline is sorted and uses repository paths", () => {
  assertSorted(
    JSON.parse(
      readFileSync(path.join(repository, BASELINE), "utf8"),
    ) as Baseline,
  );
});
