import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { GITLEAKS_VERSION } from "./pr-check.ts";

// Each case runs `pnpm run pr:check` as a contributor does, in a clone of a
// fork with an `upstream` remote. Fake `pnpm`, `gitleaks` and `curl` write
// their arguments to a log.
// Only the fast checks read a scenario of the full browser suite.
export const SCENARIO = "testing/e2e/scenarios/a.e2e.ts";
export const RECEPTOR_CHECK =
  "pnpm exec node scripts/checks/check-share-receptor-paths.mjs";
export const SCRIPT = fileURLToPath(new URL("./pr-check.ts", import.meta.url));
export const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");

export function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

export function commit(
  repo: string,
  files: Record<string, string>,
  message: string,
) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

export function executable(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${text}\n`);
  chmodSync(file, 0o755);
}

export interface Fixture {
  dir: string;
  work: string;
  log: string;
  /** The newer `main` of upstream, which the fork does not have. */
  upstreamMain: string;
  forkMain: string;
}

export function fixture(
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

export function check(fixture: Fixture, env: Record<string, string> = {}) {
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
