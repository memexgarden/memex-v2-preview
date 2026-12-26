import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

const command = join(import.meta.dirname, "dev/publication-performance.mjs");

function checkout(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "publication-performance-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const file = (name: string) => join(cwd, name);
  const write = (name: string, value: string) =>
    writeFileSync(file(name), value);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Benchmark test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");
  mkdirSync(file("testing/performance"), { recursive: true });
  write(
    "testing/performance.project.mjs",
    `
    export default {
      automatic: { local: true, hosted: true },
      dataset: "dashboard", journeyVersion: "1", threshold: 0.2,
      metrics: ["commits"], paths: { include: ["client/"], exclude: ["*.md"] },
      probe: { rows: "li", rowKey: "id" }, chromium() {}, start() {}, journey() {}
    };
  `,
  );
  const project = new URL(
    "../testing/performance/project.mjs",
    import.meta.url,
  );
  write(
    "testing/performance/check.mjs",
    `
    import { appendFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
    import { inputKey, loadProject } from "${project.href}";
    import { execFileSync } from "node:child_process";
    const key = inputKey(await loadProject());
    appendFileSync("runs", "x");
    if (process.env.FAIL) process.exit(1);
    if (process.env.WAIT_FOR_PEER) {
      process.stdout.write("measuring");
      while (!existsSync("peer-waiting")) await new Promise(resolve => setTimeout(resolve, 50));
    }
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const flags = [{ key: "1280/open/commits", prior: 1, median: 2, percent: 100 }];
    const summary = { "1280/open/commits": { median: 2, min: 1, max: 3 } };
    mkdirSync(".cache/render-benchmark", { recursive: true });
    writeFileSync(".cache/render-benchmark/passed.json", JSON.stringify({
      runner: "local", runId: "test-run", passed: true, key, head, summary, flags
    }));
    process.stdout.write("[render-benchmark] REVIEW " + JSON.stringify(flags[0]) + "\\n");
    process.stdout.write("[render-benchmark] PASS 1 review flags.\\n");
    if (existsSync("locks/ci-local-project/owner.json")) appendFileSync("locked", "x");
    if (process.env.EDIT) appendFileSync("client/page.ts", "// edited");
  `,
  );
  mkdirSync(file("client"));
  write("client/page.ts", "export {};");
  git("add", ".");
  git("commit", "-qm", "Base");
  const base = git("rev-parse", "HEAD");
  write("client/page.ts", "export const page = 1;");
  git("commit", "-qam", "Change rendering");
  const head = git("rev-parse", "HEAD");
  const options = (mode = "", env: Record<string, string> = {}) => ({
    cwd,
    env: {
      ...process.env,
      DEV_SLOT_ROOT: file("dev-slots"),
      MEMEX_MACHINE_LOCK_ROOT: file("locks"),
      MEMEX_PUBLISH_BASE: base,
      RENDER_BENCHMARK: mode,
      RENDER_SKIP_REASON: "",
      npm_lifecycle_event: "test",
      ...env,
    },
    timeout: 60000,
  });
  const run = (mode = "", env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [command], {
      ...options(mode, env),
      encoding: "utf8",
    });
  const count = (name = "runs") =>
    existsSync(file(name)) ? readFileSync(file(name), "utf8").length : 0;
  return { file, write, git, head, run, count, options };
}

test("a repeat replays the summary and REVIEW without starting Chrome", (t) => {
  const { run, count, write } = checkout(t);
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  write("client/ignored.md", "notes");
  const repeat = run();
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.equal(count(), 1);
  assert.equal(count("locked"), 1);
  assert.match(repeat.stdout, /PASS 1 review flags/);
  assert.ok(repeat.stdout.includes(first.stdout.split("\n")[0]!));
  assert.equal(run("fresh").status, 0);
  assert.equal(count(), 2);
});

test("two simultaneous requests measure once and the waiter replays the pass", async (t) => {
  const { options, write, count } = checkout(t);
  const start = (env: Record<string, string>) => {
    const child = spawn(process.execPath, [command], options("", env));
    t.after(() => {
      if (child.exitCode === null) child.kill();
    });
    return { child, done: once(child, "close") };
  };
  const first = start({ WAIT_FOR_PEER: "1" });
  await once(first.child.stdout, "data", {
    signal: AbortSignal.timeout(30000),
  });
  const second = start({});
  const [message] = await once(second.child.stderr, "data", {
    signal: AbortSignal.timeout(30000),
  });
  assert.match(String(message), /Waiting for ci-local-project/);
  write("peer-waiting", "");
  assert.equal((await first.done)[0], 0);
  assert.equal((await second.done)[0], 0);
  assert.equal(count(), 1);
});

test("changes to registration inputs, base and head invalidate the pass", (t) => {
  const { run, count, write, git, head } = checkout(t);
  assert.equal(run().status, 0);
  write("client/new.ts", "export {};");
  assert.equal(run().status, 0);
  write("client/page.ts", "export const page = 2;");
  assert.equal(run().status, 0);
  git("add", "client/page.ts");
  assert.equal(run().status, 0);
  write("testing/performance.project.baseline.json", "{}");
  assert.equal(run().status, 0);
  assert.equal(run("", { MEMEX_PUBLISH_BASE: head }).status, 0);
  git("commit", "-qm", "Commit staged page");
  assert.equal(run("", { MEMEX_PUBLISH_BASE: head }).status, 0);
  assert.equal(count(), 7);
});

test("skip needs a reason and failures cannot produce or revive a pass", (t) => {
  const { run, count, file } = checkout(t);
  assert.notEqual(run("skip").status, 0);
  assert.match(
    run("skip", { RENDER_SKIP_REASON: "requested" }).stdout,
    /requested/,
  );
  assert.equal(count(), 0);
  assert.equal(existsSync(file("locks")), false);
  assert.equal(run().status, 0);
  assert.notEqual(run("fresh", { FAIL: "yes" }).status, 0);
  assert.equal(existsSync(file("locks/ci-local-project")), false);
  assert.equal(run().status, 0);
  assert.equal(count(), 3);
});

test("a pass cannot describe inputs edited during the run", (t) => {
  const { run, count } = checkout(t);
  const edited = run("", { EDIT: "1" });
  assert.notEqual(edited.status, 0);
  assert.match(edited.stderr, /inputs changed/);
  assert.equal(run().status, 0);
  assert.equal(count(), 2);
});

test("CI reuse requires the latest same-PR Linux job and matching hosted evidence", (t) => {
  const { file, run, count, head, write } = checkout(t);
  const local = run();
  assert.equal(local.status, 0, local.stderr);
  const url = "https://github.com/example/project/actions/runs/10";
  const evidence = JSON.parse(
    readFileSync(file(".cache/render-benchmark/passed.json"), "utf8"),
  );
  write("hosted", JSON.stringify({ ...evidence, runner: "hosted" }));
  writeFileSync(
    file("gh"),
    `#!${process.execPath}
    import { copyFileSync } from "node:fs";
    const [cmd, arg, ...rest] = process.argv.slice(2);
    const head = "${head}";
    const change = process.env.CASE;
    const run = {
      id: 10, event: "pull_request", display_title: "Draft CI", html_url: "${url}",
      head_sha: change === "other-head" ? "wrong" : head, run_number: 10,
      pull_requests: [{ number: change === "other-pr" ? 11 : 12 }]
    };
    const job = {
      name: "Rendering benchmark", status: "completed", head_sha: head,
      conclusion: change === "failed" ? "failure" : "success",
      labels: [change === "mac" ? "macos-15" : "ubuntu-24.04"]
    };
    if (cmd === "pr") {
      process.stdout.write(JSON.stringify({
        state: "OPEN", number: 12, headRefOid: head, isCrossRepository: false,
        url: "https://github.com/example/project/pull/12"
      }));
    } else if (cmd === "api" && arg.includes("workflows/ci.yml")) {
      process.stdout.write(JSON.stringify({ workflow_runs: [run] }));
    } else if (cmd === "api" && arg.includes("runs/10/jobs")) {
      process.stdout.write(JSON.stringify({ jobs: [job] }));
    } else if (cmd === "run" && arg === "download" && rest.includes("render-benchmark-" + head) && change !== "missing") {
      copyFileSync("hosted", rest.at(-1) + "/passed.json");
    } else process.exit(1);
  `,
    { mode: 0o755 },
  );
  const ci = (scenario: string, mode = "ci") =>
    run(mode, {
      npm_lifecycle_event: "ci:local:project",
      PATH: file("") + ":" + process.env.PATH,
      CASE: scenario,
    });
  const reused = ci("pass");
  assert.equal(reused.status, 0, reused.stderr);
  assert.ok(reused.stdout.includes(url));
  assert.match(reused.stdout, /Linux Draft CI/);
  assert.match(reused.stdout, /\[render-benchmark\] REVIEW /);
  for (const scenario of [
    "other-head",
    "other-pr",
    "failed",
    "mac",
    "missing",
  ]) {
    assert.notEqual(ci(scenario).status, 0, scenario);
  }
  if (process.platform === "darwin") {
    rmSync(file(".cache/render-benchmark/passes.json"));
    const automatic = ci("pass", "");
    assert.equal(automatic.status, 0, automatic.stderr);
    assert.ok(automatic.stdout.includes(url));
  }
  write("client/page.ts", "export const page = 3;");
  assert.notEqual(ci("pass").status, 0);
  assert.equal(count(), 1);
  if (process.platform === "darwin") {
    const localAfterMiss = ci("pass", "");
    assert.equal(localAfterMiss.status, 0, localAfterMiss.stderr);
    assert.equal(count(), 2);
  }
});
