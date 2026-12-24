import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  GITLEAKS_SHA256,
  GITLEAKS_VERSION,
  gitleaksAsset,
} from "./pr-check.ts";
import { localCiCommands } from "./pr-ready-checks.ts";

// Each case runs `pnpm run pr:check` as a contributor does, in a clone of a
// fork with an `upstream` remote. Fake `pnpm`, `gitleaks` and `curl` write
// their arguments to a log.
// Only the fast checks read a scenario of the full browser suite.
const SCENARIO = "testing/e2e/scenarios/a.e2e.ts";
const SCRIPT = fileURLToPath(new URL("./pr-check.ts", import.meta.url));
const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

function commit(repo: string, files: Record<string, string>, message: string) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

function executable(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${text}\n`);
  chmodSync(file, 0o755);
}

interface Fixture {
  dir: string;
  work: string;
  log: string;
  /** The newer `main` of upstream, which the fork does not have. */
  upstreamMain: string;
  forkMain: string;
}

function fixture(
  context: TestContext,
  {
    branch = "main",
    files = {},
  }: { branch?: string; files?: Record<string, string> } = {},
): Fixture {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pr-check-")));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "source");
  mkdirSync(source);
  git(source, "init", "--quiet", "--initial-branch", branch);
  git(source, "config", "user.email", "test@example.test");
  git(source, "config", "user.name", "Test");
  const forkMain = commit(
    source,
    {
      ".gitignore": "node_modules\n.cache\n",
      "package.json": JSON.stringify({
        scripts: { "ci:local:project": "true" },
      }),
      "docs/guide.md": "Guide\n",
      ...files,
    },
    "base",
  );
  git(dir, "clone", "--quiet", "--bare", source, "upstream.git");
  git(dir, "clone", "--quiet", "--bare", source, "fork.git");
  const upstreamMain = commit(source, { "docs/news.md": "News\n" }, "newer");
  git(source, "push", "--quiet", path.join(dir, "upstream.git"), branch);
  const work = path.join(dir, "work");
  git(dir, "clone", "--quiet", path.join(dir, "fork.git"), work);
  git(work, "config", "user.email", "test@example.test");
  git(work, "config", "user.name", "Test");
  git(work, "remote", "add", "upstream", path.join(dir, "upstream.git"));
  git(work, "fetch", "--quiet", "upstream");
  git(work, "switch", "--quiet", "-c", "feature", `upstream/${branch}`);
  mkdirSync(path.join(work, "node_modules"));
  const log = path.join(dir, "log");
  writeFileSync(log, "");
  executable(
    path.join(dir, "bin/pnpm"),
    `echo "pnpm $* base=$MEMEX_PUBLISH_BASE" >> "${log}"\n[ "$*" = "$PNPM_FAIL" ] && exit 3\nexit 0`,
  );
  executable(
    path.join(dir, "bin/curl"),
    `echo "curl $*" >> "${log}"\nwhile [ "$1" != "--output" ]; do shift; done\necho broken > "$2"`,
  );
  executable(
    path.join(work, `.cache/tools/gitleaks-${GITLEAKS_VERSION}/gitleaks`),
    `[ "$1" = version ] && echo ${GITLEAKS_VERSION} && exit 0\necho "gitleaks $*" >> "${log}"`,
  );
  return { dir, work, log, upstreamMain, forkMain };
}

function check(fixture: Fixture, env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd: fixture.work,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${path.join(fixture.dir, "bin")}:${process.env.PATH}`,
      ...env,
    },
  });
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    log: readFileSync(fixture.log, "utf8").trim().split("\n").filter(Boolean),
  };
}

test("a fork compares with the newer main of upstream, not its own main", (context) => {
  const setup = fixture(context);
  const head = commit(setup.work, { [SCENARIO]: "export {};\n" }, "change");
  const result = check(setup);
  assert.equal(result.status, 0, result.output);
  assert.notEqual(setup.upstreamMain, setup.forkMain);
  assert.deepEqual(result.log, [
    `pnpm run ci:checks:fast base=${setup.upstreamMain}`,
    `gitleaks git --redact --verbose --no-banner --log-opts=${setup.upstreamMain}..HEAD .`,
    `pnpm run ci:local:project base=${setup.upstreamMain}`,
  ]);
  assert.match(result.output, /against upstream\/main \(merge base /);
  assert.match(result.output, /All applicable checks passed at /);
  assert.equal(git(setup.work, "rev-parse", "HEAD"), head);
});

test("each job that does not run says why", (context) => {
  const setup = fixture(context);
  commit(setup.work, { [SCENARIO]: "export {};\n" }, "change");
  const { output } = check(setup);
  for (const line of [
    "- Script tests: not needed, no script test input changed",
    "- App tests: not needed, no app test input changed",
    "- Browser tests: not needed, no browser test input changed",
    "- Live start: not needed, no live start input changed",
    "- Rendering benchmark: not needed, no rendering input changed",
  ]) {
    assert.ok(output.includes(line), `${line}\n${output}`);
  }
});

test("without upstream, the base is the default branch of origin", (context) => {
  const setup = fixture(context);
  git(setup.work, "remote", "remove", "upstream");
  commit(setup.work, { "docs/change.md": "Change\n" }, "change");
  const result = check(setup);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /against origin\/main \(merge base /);
  assert.ok(result.log[0]!.endsWith(`base=${setup.forkMain}`));
});

test("the default branch of upstream can be master", (context) => {
  const setup = fixture(context, { branch: "master" });
  commit(setup.work, { "docs/change.md": "Change\n" }, "change");
  const result = check(setup);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /against upstream\/master /);
  assert.ok(result.log[0]!.endsWith(`base=${setup.upstreamMain}`));
});

// The real benchmark runner with a valid registration, as in Memex.
const RUNNER = ["project", "report", "run", "session", "probe"].map(
  (name) => `testing/performance/${name}.mjs`,
);
const REGISTRATION = `export default {
  dataset: "demo",
  journeyVersion: "1",
  automatic: { local: true, hosted: true },
  paths: { include: ["client/src/"] },
  metrics: ["commits"],
  threshold: 0.1,
  probe: { rows: "li", rowKey: "id" },
  chromium() {},
  start() {},
  journey() {},
};
`;
const benchmark = () => ({
  ...Object.fromEntries(RUNNER.map((file) => [file, read(`../${file}`)])),
  "testing/performance.project.mjs": REGISTRATION,
  "client/src/app.ts": "export {};\n",
});

// The contributor runs the hosted-only jobs of `pr:ship` too.
function toolchainChange(context: TestContext) {
  const setup = fixture(context, { files: benchmark() });
  commit(
    setup.work,
    {
      "package.json": JSON.stringify({
        scripts: { "ci:local:project": "true", other: "true" },
      }),
      "scripts/ci-inputs.project.json": JSON.stringify({
        hostedOnly: ["appTests", "browser", "liveStart"],
      }),
      "client/src/app.ts": "export const changed = true;\n",
    },
    "change",
  );
  const result = check(setup);
  assert.equal(result.status, 0, result.output);
  return { setup, result };
}

test("a change outside the rendering inputs skips the benchmark", (context) => {
  const setup = fixture(context, { files: benchmark() });
  commit(setup.work, { [SCENARIO]: "export {};\n" }, "change");
  const result = check(setup);
  assert.equal(result.status, 0, result.output);
  assert.ok(
    result.output.includes(
      "- Rendering benchmark: not needed, no rendering input changed",
    ),
    result.output,
  );
  assert.ok(!result.log.some((line) => line.includes("playwright")));
});

test("a change of the toolchain runs each job, also the hosted-only ones", (context) => {
  const { setup, result } = toolchainChange(context);
  const base = `base=${setup.upstreamMain}`;
  assert.deepEqual(result.log, [
    `pnpm run ci:checks ${base}`,
    `gitleaks git --redact --verbose --no-banner --log-opts=${setup.upstreamMain}..HEAD .`,
    `pnpm run test:app ${base}`,
    `pnpm run test:browser:install ${base}`,
    `pnpm run test:browser --forbid-only ${base}`,
    `pnpm run test:live-start ${base}`,
    `pnpm exec playwright install --only-shell chromium ${base}`,
    `pnpm run ci:local:project ${base}`,
  ]);
});

test("the selection is the one of local shipping without hosted-only jobs", (context) => {
  for (const files of [
    { "docs/change.md": "Change\n" },
    { "scripts/tool.ts": "export {};\n" },
    { "client/src/app.ts": "export {};\n" },
    { "testing/e2e/scenarios/a.e2e.ts": "export {};\n" },
    { "package.json": "{}\n" },
  ]) {
    const setup = fixture(context);
    commit(setup.work, files, "change");
    const result = check(setup);
    assert.equal(result.status, 0, result.output);
    const expected = localCiCommands({
      root: setup.work,
      changedFiles: Object.keys(files),
    }).map((args) => `pnpm ${args.join(" ")}`);
    const ran = result.log
      .filter((line) => line.startsWith("pnpm ") && !line.includes("install"))
      .map((line) => line.replace(/ base=\w+$/, ""));
    assert.deepEqual(ran, expected, Object.keys(files).join());
  }
});

test("a failed check fails the command and stops the later checks", (context) => {
  const setup = fixture(context);
  commit(
    setup.work,
    {
      "package.json": JSON.stringify({
        scripts: { "ci:local:project": "true", other: "true" },
      }),
    },
    "change",
  );
  const result = check(setup, { PNPM_FAIL: "run test:app" });
  assert.equal(result.status, 1, result.output);
  assert.match(
    result.output,
    /App tests failed: pnpm run test:app ended with exit code 3\. The checks after it did not run\./,
  );
  assert.equal(
    result.log.at(-1),
    `pnpm run test:app base=${setup.upstreamMain}`,
  );
  assert.doesNotMatch(result.output, /All applicable checks passed/);
});

test("missing prerequisites stop the command before any check", async (context) => {
  const cases: [string, (setup: Fixture) => void, RegExp][] = [
    [
      "uncommitted changes",
      (setup) => writeFileSync(path.join(setup.work, "new.md"), "New\n"),
      /Commit your changes first/,
    ],
    [
      "no install",
      (setup) =>
        rmSync(path.join(setup.work, "node_modules"), { recursive: true }),
      /Run pnpm install first/,
    ],
    [
      "no remote",
      (setup) => {
        git(setup.work, "remote", "remove", "upstream");
        git(setup.work, "remote", "remove", "origin");
      },
      /no `upstream` or `origin` remote/,
    ],
    [
      "an unreachable upstream",
      (setup) =>
        git(
          setup.work,
          "remote",
          "set-url",
          "upstream",
          path.join(setup.dir, "gone.git"),
        ),
      /Git could not read the default branch of upstream/,
    ],
    [
      "no change",
      (setup) => git(setup.work, "reset", "--quiet", "--hard", "upstream/main"),
      /The branch changes no file/,
    ],
    [
      "a download with another checksum",
      (setup) =>
        rmSync(path.join(setup.work, ".cache/tools"), { recursive: true }),
      /has the checksum [0-9a-f]{64}, not /,
    ],
    [
      "another Gitleaks version",
      (setup) =>
        executable(
          path.join(
            setup.work,
            `.cache/tools/gitleaks-${GITLEAKS_VERSION}/gitleaks`,
          ),
          "echo 8.0.0",
        ),
      /is not Gitleaks 8\.30\.1/,
    ],
  ];
  for (const [name, change, message] of cases) {
    const setup = fixture(context);
    commit(setup.work, { "docs/change.md": "Change\n" }, "change");
    change(setup);
    const result = check(setup);
    assert.equal(result.status, 1, `${name}: ${result.output}`);
    assert.match(result.output, message, name);
    assert.ok(
      result.log.every((line) => line.startsWith("curl ")),
      `${name}: ${result.log.join("\n")}`,
    );
  }
});

test("Gitleaks has the release and options of the hosted job", () => {
  const workflow = read("../.github/workflows/secret-scan.yml");
  assert.match(
    workflow,
    new RegExp(`GITLEAKS_VERSION: ${GITLEAKS_VERSION}\\n`),
  );
  assert.match(
    workflow,
    new RegExp(
      `GITLEAKS_SHA256: ${GITLEAKS_SHA256[gitleaksAsset("linux", "x64")]}\\n`,
    ),
  );
  assert.match(
    workflow,
    /gitleaks" git --redact --verbose --no-banner \\\n\s+--log-opts="\$range" \./,
  );
  assert.throws(
    () => gitleaksAsset("win32", "x64"),
    /no release for win32 x64/,
  );
  assert.equal(existsSync(SCRIPT), true);
});

// Each command of the hosted jobs runs when all inputs changed. The
// package scripts expand to the commands of the hosted jobs.
test("each command of the hosted CI jobs runs in the contributor check", (context) => {
  const { result } = toolchainChange(context);
  const scripts = (
    JSON.parse(read("../package.json")) as { scripts: Record<string, string> }
  ).scripts;
  const ran = result.log
    .filter((line) => line.startsWith("pnpm "))
    .map((line) => line.replace(/ base=\w+$/, ""))
    .flatMap((line) => {
      const name = /^pnpm run ([^ ]+)$/.exec(line)?.[1];
      return name && scripts[name]?.includes(" && ")
        ? scripts[name].split(" && ")
        : [line];
    });
  const workflow = read("../.github/workflows/ci.yml");
  const benchmark = read("../.github/actions/rendering-benchmark/action.yml");
  assert.match(workflow, /uses: \.\/\.github\/actions\/rendering-benchmark\n/);
  const hosted = [
    ...`${workflow}\n${benchmark}`.matchAll(
      /^\s+run: (pnpm (?:run|exec) [^\n]+)$/gm,
    ),
  ].map((match) => match[1]!.replace(/ --shard=.*$/, ""));
  assert.equal(hosted.length, 8);
  for (const command of hosted) {
    assert.ok(ran.includes(command), `${command}\n${ran.join("\n")}`);
  }
  // Locally the benchmark runs through `ci:local:project`, which compares
  // with the same baseline as `check.mjs --hosted`.
  assert.match(
    benchmark,
    /run: node testing\/performance\/check\.mjs --hosted\n/,
  );
  assert.match(
    scripts["ci:local:project"]!,
    /scripts\/dev\/publication-performance\.mjs/,
  );
});
