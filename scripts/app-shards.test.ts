import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

test("the hosted shards cover the local app suite once and start one backend", (t) => {
  // Run the real dispatcher and file selection. Record each command in place
  // of installing services, starting a backend or running the suites again.
  const dir = mkdtempSync(join(tmpdir(), "app-shards-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ci = join(dir, "scripts/ci");
  const e2eScripts = join(dir, "testing/e2e/scripts");
  mkdirSync(ci, { recursive: true });
  mkdirSync(e2eScripts, { recursive: true });
  for (const file of [
    "run-tests.mjs",
    "browser-scenarios.mjs",
    "left-out-tests.mjs",
  ]) {
    copyFileSync(new URL(`./ci/${file}`, import.meta.url), join(ci, file));
  }
  writeFileSync(
    join(e2eScripts, "service-dependencies.mjs"),
    "export const installServiceDependencies = async () => {};",
  );
  writeFileSync(
    join(ci, "stack.mjs"),
    `
    export const repoRoot = process.cwd();
    export const namespaceTool = (...args) => console.log(JSON.stringify(["ns", ...args]));
    export const run = (_, args) => console.log(JSON.stringify(args));
    export const withStack = (use, options) => {
      console.log(JSON.stringify(["backend", options]));
      return use({ namespace: "test" });
    };
  `,
  );
  const commands = (...args: string[]) =>
    execFileSync(
      process.execPath,
      [join(ci, "run-tests.mjs"), "app", ...args],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter((line) => line.startsWith("["))
      .map((line) => JSON.parse(line) as string[]);

  const workflow = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const jobBlock = (name: string) =>
    workflow.split(`\n  ${name}:\n`)[1]!.split(/\n {2}[\w-]+:/)[0]!;
  const matrixOf = (name: string) => {
    const raw = jobBlock(name).match(/shard:\s*(\[[\s\S]*?\])/)![1]!;
    return raw
      .slice(1, -1)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  };
  const nonBackendShards = matrixOf("tests");
  const backendShards = matrixOf("backend-tests");
  const scriptShards = matrixOf("scripts");
  const nonBackendCmd = jobBlock("tests").match(
    /pnpm run test:app (--shard=[^\n]+)/,
  )![1]!;
  const backendCmd = jobBlock("backend-tests").match(
    /pnpm run test:app (--shard=[^\n]+)/,
  )![1]!;
  const scriptCmd = jobBlock("scripts").match(
    /pnpm run test:scripts (--shard=[^\n]+)/,
  )![1]!;
  const nonBackendGroups = nonBackendShards.map((shard) =>
    commands(nonBackendCmd.replace("${{ matrix.shard }}", shard)),
  );
  const backendGroups = backendShards.map((shard) =>
    commands(backendCmd.replace("${{ matrix.shard }}", shard)),
  );
  const hosted = [...nonBackendGroups, ...backendGroups].flat();
  const client = (args: string[]) => args[1] === "test:ext";
  assert.deepEqual(
    hosted.filter(client).map((args) => args.at(-1)),
    [
      "--shard=1/6",
      "--shard=2/6",
      "--shard=3/6",
      "--shard=4/6",
      "--shard=5/6",
      "--shard=6/6",
    ],
  );
  assert.deepEqual(
    nonBackendGroups.map((group) =>
      group.some((args) => args[0] === "backend"),
    ),
    nonBackendShards.map(() => false),
  );
  assert.deepEqual(
    backendGroups.map(
      (group) => group.filter((args) => args[0] === "backend").length,
    ),
    Array(8).fill(1),
  );
  const local = commands();
  assert.deepEqual(local.filter(client), [
    ["run", "test:ext", "--fileParallelism", "--maxWorkers=4"],
  ]);
  const unit = local[1]!;
  assert.deepEqual(
    nonBackendGroups.flat().filter((args) => !client(args)),
    [
      ...["1/2", "2/2"].map((shard) => [
        ...unit.slice(0, 5),
        `--shard=${shard}`,
        ...unit.slice(5),
      ]),
      ...local.slice(
        2,
        local.findIndex((args) => args[0] === "backend"),
      ),
    ],
  );
  assert.deepEqual(backendShards, ["1", "2", "3", "4", "5", "6", "7", "8"]);
  assert.deepEqual(
    [...commands("--shard=1/2"), ...commands("--shard=2/2")],
    local,
  );
  const runScripts = (...args: string[]) =>
    execFileSync(
      process.execPath,
      [join(ci, "run-tests.mjs"), "scripts", ...args],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter((line) => line.startsWith("["))
      .map((line) => JSON.parse(line) as string[]);
  const scriptFiles = (args: string[][]) => args.flat().slice(1);
  assert.deepEqual(
    scriptShards
      .flatMap((shard) =>
        scriptFiles(
          runScripts(scriptCmd.replace("${{ matrix.shard }}", shard)),
        ),
      )
      .sort(),
    scriptFiles(runScripts()).sort(),
  );
});

function createRunTestsHarness(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "app-shards-harness-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ci = join(dir, "scripts/ci");
  const e2eScripts = join(dir, "testing/e2e/scripts");
  mkdirSync(ci, { recursive: true });
  mkdirSync(e2eScripts, { recursive: true });
  for (const file of [
    "run-tests.mjs",
    "browser-scenarios.mjs",
    "left-out-tests.mjs",
  ]) {
    copyFileSync(new URL(`./ci/${file}`, import.meta.url), join(ci, file));
  }
  writeFileSync(
    join(e2eScripts, "service-dependencies.mjs"),
    `export const installServiceDependencies = async () => { console.log('["install-service-dependencies"]'); };`,
  );
  writeFileSync(
    join(ci, "stack.mjs"),
    `
    export const repoRoot = process.cwd();
    export const namespaceTool = (...args) => console.log(JSON.stringify(["ns", ...args]));
    export const run = (_, args) => console.log(JSON.stringify(args));
    export const withStack = (use, options) => {
      console.log(JSON.stringify(["backend", options]));
      return use({ namespace: "test" });
    };
  `,
  );
  const entry = join(ci, "run-tests.mjs");
  const dispatch = (job: string, ...args: string[]) =>
    execFileSync(process.execPath, [entry, job, ...args], { encoding: "utf8" })
      .split("\n")
      .filter((line) => line.startsWith("["))
      .map((line) => JSON.parse(line) as string[]);
  return { entry, dispatch };
}

test("the rebalanced app shards partition client, unit, mobile-provider and backend tests", (t) => {
  const { entry, dispatch } = createRunTestsHarness(t);
  const runApp = (...args: string[]) => dispatch("app", ...args);
  const isInstall = (args: string[]) =>
    args[0] === "install-service-dependencies";
  const isBackendMarker = (args: string[]) => args[0] === "backend";
  const withoutInstall = (cmds: string[][]) =>
    cmds.filter((args) => !isInstall(args));

  const local = runApp();
  assert.equal(local.filter(isInstall).length, 1);
  assert.equal(local.filter(isBackendMarker).length, 1);
  const localCmds = withoutInstall(local);
  const localClient = localCmds[0]!;
  const localServerUnit = localCmds[1]!;
  const localCommon = localCmds[2]!;
  const localMobile = localCmds[3]!;
  const localProvider = localCmds[4]!;
  const localBackend = localCmds[6]!;
  assert.deepEqual(localClient, [
    "run",
    "test:ext",
    "--fileParallelism",
    "--maxWorkers=4",
  ]);
  assert.deepEqual(localCommon, ["run", "test:common"]);
  assert.deepEqual(localCmds[5], ["backend", { web: false }]);

  // Six client shards: client only, no service deps, no backend.
  for (let n = 1; n <= 6; n++) {
    const cmds = runApp(`--shard=client-${n}/6`);
    assert.deepEqual(cmds, [
      [
        "run",
        "test:ext",
        "--fileParallelism",
        "--maxWorkers=4",
        `--shard=${n}/6`,
      ],
    ]);
  }

  // Server unit shard: installs service deps, no backend, same Vitest call as local.
  const serverUnit = runApp("--shard=server-unit");
  assert.deepEqual(serverUnit, [
    ["install-service-dependencies"],
    localServerUnit,
  ]);

  for (const n of [1, 2]) {
    assert.deepEqual(runApp(`--shard=server-unit-${n}/2`), [
      ["install-service-dependencies"],
      [
        ...localServerUnit.slice(0, 5),
        `--shard=${n}/2`,
        ...localServerUnit.slice(5),
      ],
    ]);
  }

  // Common + mobile + provider-runtime shard: no service deps, no backend.
  const mobileProvider = runApp("--shard=mobile-provider");
  assert.deepEqual(mobileProvider, [localCommon, localMobile, localProvider]);

  // Eight backend shards: each installs service deps, starts one backend, and
  // partitions --project=backend; shard 8 also runs --project=backend-serial.
  const vitestPrefix = ["--filter", "server", "exec", "vitest", "run"];
  assert.deepEqual(localBackend.slice(0, vitestPrefix.length), vitestPrefix);
  const backendTail = localBackend.slice(vitestPrefix.length);

  for (let n = 1; n <= 8; n++) {
    const cmds = runApp(`--shard=backend-${n}/8`);
    const expected: unknown[][] = [
      ["install-service-dependencies"],
      ["backend", { web: false }],
      [...vitestPrefix, "--project=backend", `--shard=${n}/8`, ...backendTail],
    ];
    if (n === 8) {
      expected.push([
        ...vitestPrefix,
        "--project=backend-serial",
        "--passWithNoTests",
        ...backendTail,
      ]);
    }
    assert.deepEqual(cmds, expected);
  }

  // Two-way split still matches local.
  assert.deepEqual(
    [
      ...withoutInstall(runApp("--shard=1/2")),
      ...withoutInstall(runApp("--shard=2/2")),
    ],
    localCmds,
  );

  // Invalid shard options fail fast.
  for (const bad of [
    ["--shard=client-7/6"],
    ["--shard=backend-9/8"],
    ["--shard=server-unit-3/2"],
    ["--shard=unknown"],
    ["--shard=client-1/6", "--shard=client-2/6"],
  ]) {
    assert.throws(() =>
      execFileSync(process.execPath, [entry, "app", ...bad], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    );
  }
});

test("the scripts job shards all tracked top-level script tests once and starts heavy files first", (t) => {
  const { entry, dispatch } = createRunTestsHarness(t);
  const runScripts = (...args: string[]) => dispatch("scripts", ...args);

  const unsharded = runScripts();
  const shard1 = runScripts("--shard=1/2");
  const shard2 = runScripts("--shard=2/2");

  for (const cmds of [unsharded, shard1, shard2]) {
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0]![0], "--test");
    assert.ok(cmds[0]!.length > 1);
  }

  const allFiles = unsharded[0]!.slice(1);
  const shard1Files = shard1[0]!.slice(1);
  const shard2Files = shard2[0]!.slice(1);

  const combined = [...shard1Files, ...shard2Files];
  assert.equal(new Set(combined).size, combined.length);
  assert.deepEqual([...combined].sort(), [...allFiles].sort());

  // Matches tracked top-level scripts/*.test.ts files.
  const trackedSet = new Set(
    execFileSync("git", ["ls-files", "--", "scripts"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean),
  );
  const trackedOnDisk = readdirSync(new URL(".", import.meta.url))
    .filter((name) => name.endsWith(".test.ts"))
    .map((name) => `scripts/${name}`)
    .filter((file) => trackedSet.has(file))
    .sort();
  assert.deepEqual([...allFiles].sort(), trackedOnDisk);

  // Heavy file starts first in both unsharded and its shard.
  const heavy = "scripts/release-target-hashes.test.ts";
  assert.equal(allFiles[0], heavy);
  const heavyShard = shard1Files.includes(heavy) ? shard1Files : shard2Files;
  assert.equal(heavyShard[0], heavy);

  for (const bad of [["--shard=3/2"], ["--forbid-only"]]) {
    assert.throws(() =>
      execFileSync(process.execPath, [entry, "scripts", ...bad], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    );
  }
});

test("the browser job shards all scenarios once across the hosted workflow matrix", (t) => {
  const { entry, dispatch } = createRunTestsHarness(t);
  const runBrowser = (...args: string[]) =>
    dispatch("browser", ...args)
      .filter((cmd) => cmd[0] === "ns" && cmd[1] === "run")
      .flatMap((cmd) => cmd.slice(3));

  const workflow = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const browserBlock = workflow
    .split("\n  browser-tests:\n")[1]!
    .split(/\n {2}[\w-]+:/)[0]!;
  const shards = browserBlock
    .match(/shard:\s*(\[[\s\S]*?\])/)![1]!
    .slice(1, -1)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const browserCmd = browserBlock.match(
    /pnpm run test:browser --forbid-only (--shard=[^\n]+)/,
  )![1]!;

  assert.deepEqual(shards, ["1", "2", "3", "4"]);
  const unsharded = runBrowser("--forbid-only");
  const sharded = shards.flatMap((shard) =>
    runBrowser(
      "--forbid-only",
      browserCmd.replace("${{ matrix.shard }}", shard),
    ),
  );
  assert.equal(new Set(sharded).size, sharded.length);
  assert.deepEqual([...sharded].sort(), [...unsharded].sort());

  for (const bad of [
    ["--shard=5/4"],
    ["--shard=3/2"],
    ["--shard=1/2", "--shard=2/2"],
  ]) {
    assert.throws(() =>
      execFileSync(process.execPath, [entry, "browser", ...bad], {
        encoding: "utf8",
        stdio: "pipe",
      }),
    );
  }

  // The canonical `browser` gate job must run even after shard or live-start
  // failures so pr-ready-evidence.ts and browser-skip-blocked.sh see the fail.
  const browserGate = workflow
    .split("\n  browser:\n")[1]!
    .split(/\n {2}[\w-]+:/)[0]!;
  assert.match(
    browserGate,
    /name: Browser tests and live start \(\$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}\)/,
  );
  assert.match(
    browserGate,
    /needs: \[plan, build, browser-tests, live-start\]/,
  );
  assert.match(browserGate, /if: \$\{\{ always\(\) && !cancelled\(\)/);
  assert.match(browserGate, /needs\.browser-tests\.result == 'failure'/);
  assert.match(browserGate, /needs\.live-start\.result == 'failure'/);
});
