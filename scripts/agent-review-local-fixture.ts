// Helpers for the tests of `pnpm run review:local`. They run the script in a
// repository with an origin, with fake models and a fake `gh`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import {
  REPOSITORY,
  commitAll,
  git,
  repoRoot,
  repository,
  writeFakeSettings,
  type Call,
  type Repo,
} from "./agent-review-fixtures.ts";

export const WORKFLOW = ".github/workflows/agent-review.yml";
const PULLS = `GET repos/${REPOSITORY}/pulls?head=acme:feature-test&state=open`;
export const LOGIN = '{"tokens":{"refresh_token":"developer"}}';

export interface Setup extends Repo {
  codexHome: string;
}

/** A repository on a branch, with an origin that `git fetch` can read. */
export async function localRepository(context: TestContext): Promise<Setup> {
  const repo = await repository(context);
  const { directory } = repo;
  const scratch = await mkdtemp(path.join(os.tmpdir(), "agent-review-local-"));
  context.after(() => rm(scratch, { recursive: true, force: true }));
  const codexHome = path.join(scratch, "codex");
  await mkdir(codexHome);
  await writeFile(path.join(codexHome, "auth.json"), LOGIN);

  await mkdir(path.join(directory, ".github/workflows"), { recursive: true });
  await mkdir(path.join(directory, "src"));
  await cp(path.join(repoRoot, WORKFLOW), path.join(directory, WORKFLOW));
  // The base has the document that the head of the fixture adds, so that no
  // script finding about a new document is open.
  const base = repo.head;
  const head = commitAll(directory, "Add the workflow");
  const remote = path.join(scratch, "origin.git");
  git(scratch, "init", "--bare", "--quiet", remote);
  git(directory, "push", "--quiet", remote, `${base}:refs/heads/main`);
  git(
    directory,
    "remote",
    "add",
    "origin",
    `https://github.com/${REPOSITORY}.git`,
  );
  git(
    directory,
    "config",
    `url.${remote}.insteadOf`,
    `https://github.com/${REPOSITORY}.git`,
  );
  git(directory, "branch", "-M", "feature-test");
  return { directory, base, head, codexHome };
}

export interface Review {
  status: number | null;
  output: string;
  calls: Call[];
}

const pullAnswer = (body = "The plan of the work.") => [
  {
    number: 7,
    title: "Add the plan",
    body,
    base: { ref: "main" },
    user: { login: "contributor" },
  },
];

export async function localReview({
  repo,
  body,
  claude = { findings: [] },
  codex = { findings: [] },
  env = {},
  args = [],
  answers = {},
  script = "agent-review-local.ts",
}: {
  repo: Setup;
  script?: string;
  args?: string[];
  body?: string;
  claude?: Record<string, unknown>;
  codex?: Record<string, unknown>;
  env?: Record<string, string>;
  answers?: Record<string, unknown>;
}): Promise<Review> {
  const { directory } = repo;
  await writeFile(
    path.join(directory, "answers.json"),
    JSON.stringify({ [PULLS]: pullAnswer(body), ...answers }),
  );
  await writeFile(path.join(directory, "calls.txt"), "");
  const environment = {
    PATH: `${path.join(directory, "bin")}${path.delimiter}${process.env.PATH}`,
    HOME: process.env.HOME,
    CODEX_HOME: repo.codexHome,
    RUNNER_TEMP: directory,
    FAKE_GH_ANSWERS: path.join(directory, "answers.json"),
    FAKE_CALLS: path.join(directory, "calls.txt"),
    FAKE_CLAUDE_OUTPUT: JSON.stringify({ structured_output: claude }),
    FAKE_CODEX_MESSAGE: JSON.stringify(codex),
    ...env,
  };
  await writeFakeSettings(directory, environment);
  const result = spawnSync(process.execPath, [`scripts/${script}`, ...args], {
    cwd: directory,
    encoding: "utf8",
    env: environment,
  });
  const calls = (await readFile(path.join(directory, "calls.txt"), "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Call);
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    calls,
  };
}

export const callOf = (review: Review, name: string): Call => {
  const call = review.calls.find((candidate) => candidate.call === name);
  assert.ok(call, `${name} was not called`);
  return call;
};

export const modelCalls = (review: Review) =>
  review.calls.filter((call) => ["claude", "codex"].includes(call.call));
