import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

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
    export const namespaceTool = () => { throw new Error("unexpected namespace command") };
    export const run = (_, args) => console.log(JSON.stringify(args));
    export const withStack = use => {
      console.log('["backend"]');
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
  const matrix = JSON.parse(workflow.match(/shard: (\[.*\])/)![1]!) as number[];
  // The client shards are a matrix, and shard 4 is a job that waits for the build.
  const [clients, backend] = [
    ...workflow.matchAll(/pnpm run test:app (--shard=.*)/g),
  ].map((match) => match[1]!);
  assert.equal(backend, "--shard=4/4");
  const groups = [
    ...matrix.map((n) =>
      commands(clients!.replace("${{ matrix.shard }}", String(n))),
    ),
    commands(backend),
  ];
  const hosted = groups.flat();
  const client = (args: string[]) => args[1] === "test:ext";
  assert.deepEqual(
    hosted.filter(client).map((args) => args.at(-1)),
    ["--shard=1/3", "--shard=2/3", "--shard=3/3"],
  );
  assert.deepEqual(
    groups.map((group) => group.some((args) => args[0] === "backend")),
    [false, false, false, true],
  );
  const local = commands();
  assert.deepEqual(local.filter(client), [
    ["run", "test:ext", "--fileParallelism", "--maxWorkers=4"],
  ]);
  assert.deepEqual(
    hosted.filter((args) => !client(args)),
    local.filter((args) => !client(args)),
  );
  assert.deepEqual(
    [...commands("--shard=1/2"), ...commands("--shard=2/2")],
    local,
  );
});
