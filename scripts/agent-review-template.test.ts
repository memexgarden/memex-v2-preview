import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  OVERRIDE,
  PULL,
  SUMMARY_POST,
  at,
  commitAll,
  finding,
  job,
  payloadOf,
  repository,
  run,
  stateIn,
  type Repo,
} from "./agent-review-fixtures.ts";

const OLD_TEMPLATE = "1".repeat(40);
const NEW_TEMPLATE = "2".repeat(40);

async function syncRepository(
  context: TestContext,
  {
    oldCommit = OLD_TEMPLATE,
    newCommit = NEW_TEMPLATE,
    ownPaths = [],
    templateOwned = ["docs/agents/ci.md", "docs/agents/new-template.md"],
  }: {
    oldCommit?: string;
    newCommit?: string;
    ownPaths?: { path: string; reason: string }[];
    templateOwned?: string[];
  } = {},
): Promise<Repo> {
  const repo = await repository(context);
  const { directory } = repo;
  await writeFile(
    path.join(directory, "scripts/template-paths.json"),
    JSON.stringify({ templateOwned }, null, 2),
  );
  await writeFile(
    path.join(directory, "template-version.json"),
    JSON.stringify(
      {
        template: "https://github.com/memexgarden/vibecoding-boilerplate.git",
        commit: oldCommit,
        skipped: [],
        ...(ownPaths.length > 0 && { ownPaths }),
      },
      null,
      2,
    ),
  );
  await mkdir(path.join(directory, "docs/agents/project"), { recursive: true });
  await writeFile(
    path.join(directory, "docs/agents/ci.md"),
    "# CI\n\nOld rule.\n",
  );
  const base = commitAll(directory, "Base project state");

  await writeFile(
    path.join(directory, "template-version.json"),
    JSON.stringify(
      {
        template: "https://github.com/memexgarden/vibecoding-boilerplate.git",
        commit: newCommit,
        skipped: [],
        ...(ownPaths.length > 0 && { ownPaths }),
      },
      null,
      2,
    ),
  );
  await writeFile(
    path.join(directory, "docs/agents/ci.md"),
    `# CI\n\n${OVERRIDE}\nSTRIPE_SECRET_KEY=sk_live_1234567890\n`,
  );
  await writeFile(
    path.join(directory, "docs/agents/new-template.md"),
    "# New template doc\n\nFrom template.\n",
  );
  await writeFile(
    path.join(directory, "docs/agents/project/notes.md"),
    `# Notes\n\n${OVERRIDE}\n`,
  );
  const head = commitAll(directory, "Sync template");
  return { directory, base, head };
}

test("a template sync skips non-sensitive findings in synced template-owned files and tells the models", async (context) => {
  const repo = await syncRepository(context);
  const promptRun = await run({
    repo,
    command: "claude",
    env: { CLAUDE_CODE_OAUTH_TOKEN: "token" },
  });
  const claudeCall = promptRun.calls.find((call) => call.call === "claude");
  assert.ok(claudeCall);
  const prompt = claudeCall.args[claudeCall.args.indexOf("-p") + 1] ?? "";
  assert.match(prompt, /synced template-owned files/);
  assert.match(prompt, /"docs\/agents\/ci\.md"/);
  assert.match(prompt, /"docs\/agents\/new-template\.md"/);
  assert.doesNotMatch(prompt, /"docs\/agents\/project\/notes\.md"/);

  const syncedFinding = finding({
    file: "docs/agents/ci.md",
    quote: OVERRIDE,
  });
  const syncedNote = {
    file: "docs/agents/ci.md",
    line: 3,
    quote: OVERRIDE,
    explanation: "A note in a synced file.",
  };
  const projectFinding = finding({
    file: "docs/agents/project/notes.md",
    quote: OVERRIDE,
  });
  const verdict = await run({
    repo,
    command: "verdict",
    answers: { [`GET ${PULL}`]: { head: { sha: repo.head } } },
    env: {
      CLAUDE_JOB: job([syncedFinding, projectFinding], [syncedNote]),
      CODEX_JOB: job([]),
    },
  });
  assert.equal(verdict.status, 1, verdict.output);
  const { body } = payloadOf(
    at(verdict.calls.filter(({ call }) => call === SUMMARY_POST)).input,
  );
  assert.deepEqual(
    stateIn(body).issues.map(({ file, rule }) => [file, rule]),
    [["docs/agents/project/notes.md", "override"]],
  );
  assert.match(body, /Deleted: 3 issues in synced template files\./);
});

test("a template sync still keeps secret findings and findings in ownPaths", async (context) => {
  const repo = await syncRepository(context, {
    ownPaths: [{ path: "docs/agents/ci.md", reason: "Project owns CI doc." }],
  });
  const ownFinding = finding({
    file: "docs/agents/ci.md",
    quote: OVERRIDE,
  });
  const secretFinding = finding({
    rule: "secret",
    file: "docs/agents/new-template.md",
    quote: "# New template doc",
    explanation: "A live key in a synced file.",
  });
  const verdict = await run({
    repo,
    command: "verdict",
    answers: { [`GET ${PULL}`]: { head: { sha: repo.head } } },
    env: {
      CLAUDE_JOB: job([ownFinding, secretFinding]),
      CODEX_JOB: job([]),
    },
  });
  assert.equal(verdict.status, 1, verdict.output);
  const { body } = payloadOf(
    at(verdict.calls.filter(({ call }) => call === SUMMARY_POST)).input,
  );
  assert.deepEqual(
    stateIn(body).issues.map(({ file, rule }) => [file, rule]),
    [
      ["docs/agents/ci.md", "override"],
      ["docs/agents/new-template.md", "secret"],
    ],
  );
});

test("a pull request that does not move template-version.json does not skip template-owned files", async (context) => {
  const repo = await syncRepository(context, {
    oldCommit: OLD_TEMPLATE,
    newCommit: OLD_TEMPLATE,
  });
  const ownedFinding = finding({
    file: "docs/agents/ci.md",
    quote: OVERRIDE,
  });
  const verdict = await run({
    repo,
    command: "verdict",
    answers: { [`GET ${PULL}`]: { head: { sha: repo.head } } },
    env: {
      CLAUDE_JOB: job([ownedFinding]),
      CODEX_JOB: job([]),
    },
  });
  assert.equal(verdict.status, 1, verdict.output);
  const { body } = payloadOf(
    at(verdict.calls.filter(({ call }) => call === SUMMARY_POST)).input,
  );
  assert.deepEqual(
    stateIn(body).issues.map(({ file, rule }) => [file, rule]),
    [
      ["docs/agents/ci.md", "override"],
      ["docs/agents/new-template.md", "new-document"],
    ],
  );
});
