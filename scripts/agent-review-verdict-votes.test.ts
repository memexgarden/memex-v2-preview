// Run with pnpm run test:scripts. A quote that is not in its file now cannot
// clear an issue that a model says is open.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  LINE_COMMENTS,
  MASTER_GET,
  MASTER_PATCH,
  NOT_SET_UP,
  OVERRIDE,
  POSTED,
  PULL,
  SUMMARY_POST,
  SUMMARY_URL,
  boxes,
  commitAll,
  earlierOf,
  editsAnswer,
  finding,
  inputOf,
  issue,
  job,
  masterComment,
  repository,
  run,
  stateIn,
  versions,
  type IssueFixture,
  type Repo,
} from "./agent-review-fixtures.ts";
import { localRepository, localReview } from "./agent-review-local-fixture.ts";

const SETUP = "docs/agents/setup.md";
const GONE = "Run `pnpm run db:reset` for a fresh database.";
const GONE_REASON = "The quoted text is not in the file now.";
const HELD_REASON =
  "The quoted text is not in the file now, but a model says that the issue is open.";
const UNCHECKED_REASON =
  "The quoted text is not in the file now, but a model failed and no model gave a status for it.";
const stale = (fields: Partial<IssueFixture> = {}) =>
  issue("F1", {
    rule: "stale-document",
    file: SETUP,
    line: 9,
    quote: GONE,
    ...fields,
  });
const says = (...statuses: ("open" | "addressed" | undefined)[]) =>
  statuses.map((status) =>
    job([], [], status ? [{ id: "F1", status, explanation: "A reason." }] : []),
  );

const localVote = (status: string) => ({
  findings: [],
  earlier: [{ id: "F1", status, explanation: "A reason." }],
});

/** The verdict of a head without a new document, so only F1 can block. */
async function verdict({
  repo,
  master,
  jobs: [claude, codex = NOT_SET_UP],
  head,
  graphql = editsAnswer(),
}: {
  repo: Repo;
  master: ReturnType<typeof masterComment>;
  jobs: string[];
  head: string;
  graphql?: unknown;
}) {
  const result = await run({
    repo,
    command: "verdict",
    action: "synchronize",
    head,
    answers: {
      [`GET ${PULL}`]: { head: { sha: head } },
      [MASTER_GET]: master,
      "POST graphql": graphql,
      [SUMMARY_POST]: { id: 124, html_url: SUMMARY_URL, node_id: "IC_124" },
      [`GET ${LINE_COMMENTS}`]: [],
    },
    env: {
      MODE: "review",
      EARLIER_REVIEW: earlierOf(master),
      CLAUDE_JOB: claude,
      CODEX_JOB: codex,
    },
  });
  const summary = inputOf(result, SUMMARY_POST).body;
  const body = inputOf(result, MASTER_PATCH).body;
  return { result, summary, body, issues: stateIn(body).issues };
}

async function withoutPlan(context: TestContext) {
  const repo = await repository(context);
  await rm(path.join(repo.directory, "docs/agents/plan.md"));
  return { repo, head: commitAll(repo.directory, "Delete the plan") };
}

test("an open vote keeps a finding open without its quote, and the state, summary, master comment and check agree", async (context) => {
  const { repo, head } = await withoutPlan(context);
  for (const { jobs, split } of [
    { jobs: says("open", "open"), split: false },
    { jobs: says("open", "addressed"), split: true },
    { jobs: says("addressed", "open"), split: true },
    { jobs: says("open", undefined), split: false },
    { jobs: says("open"), split: false },
  ]) {
    const { result, summary, body, issues } = await verdict({
      repo,
      head,
      master: masterComment({ issues: [stale()] }),
      jobs,
    });
    assert.equal(result.status, 1, result.output);
    assert.deepEqual(
      issues.map(({ id, status, line, quote, head: at, reason }) => [
        id,
        status,
        line,
        quote,
        at,
        reason,
      ]),
      [["F1", "open", 9, GONE, "abc1234def", HELD_REASON]],
    );
    assert.match(summary, /: the check fails\n\n1 open rule violation /);
    assert.doesNotMatch(summary, /\*\*Addressed/);
    assert.equal(/\*\*The models disagree: 1\*\*/.test(summary), split);
    assert.match(body, /blockers=1 /);
    // The line is right only at the last commit that had the quote.
    assert.match(
      body,
      /\*\*F1 · [^\n]*\/blob\/abc1234def\/docs\/agents\/setup\.md#L9\) at commit abc1234 \(Claude\)/,
    );
    assert.ok(body.includes(`> Not yet addressed: ${HELD_REASON}`), body);
  }
});

test("an open vote keeps a finding open when its file is deleted", async (context) => {
  const { repo, head } = await withoutPlan(context);
  const { result, issues } = await verdict({
    repo,
    head,
    master: masterComment({
      issues: [stale({ file: "docs/agents/plan.md", quote: OVERRIDE })],
    }),
    jobs: says("addressed", "open"),
  });
  assert.equal(result.status, 1, result.output);
  assert.deepEqual(
    issues.map(({ status, line }) => [status, line]),
    [["open", 9]],
  );
});

test("a finding without its quote is addressed when each vote says so, or when no model votes", async (context) => {
  const { repo, head } = await withoutPlan(context);
  for (const jobs of [
    says("addressed", "addressed"),
    says("addressed", undefined),
    says(undefined, undefined),
  ]) {
    const { result, summary, body, issues } = await verdict({
      repo,
      head,
      master: masterComment({ issues: [stale()] }),
      jobs,
    });
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(
      issues.map(({ status, reason }) => [status, reason]),
      [["fixed", GONE_REASON]],
    );
    assert.match(summary, /: the check passes\n\n0 open rule violations /);
    assert.match(summary, /\*\*Addressed: 1\*\*/);
    assert.match(body, /blockers=0 /);
  }
});

test("a finding without its quote and without a vote stays open when a model failed, and the next review asks about it", async (context) => {
  const { repo, head } = await withoutPlan(context);
  const failed = JSON.stringify({ result: "failure", outputs: {} });
  const [silent = ""] = says(undefined);
  for (const jobs of [
    [silent, failed],
    [failed, silent],
    [failed, failed],
  ]) {
    const first = await verdict({
      repo,
      head,
      master: masterComment({ issues: [stale()] }),
      jobs,
    });
    assert.equal(first.result.status, 1, first.result.output);
    assert.deepEqual(
      first.issues.map(({ status, line, reason }) => [status, line, reason]),
      [["open", 9, UNCHECKED_REASON]],
    );
    assert.doesNotMatch(first.summary, /\*\*Addressed/);

    const master = { ...masterComment({ issues: [] }), body: first.body };
    const asked = await run({
      repo,
      command: "claude",
      action: "synchronize",
      head,
      env: {
        CLAUDE_CODE_OAUTH_TOKEN: "test-token",
        EARLIER_REVIEW: earlierOf(master),
        FAKE_CLAUDE_OUTPUT: JSON.stringify({
          structured_output: { findings: [], notes: [], earlier: [] },
        }),
      },
    });
    assert.equal(asked.status, 0, asked.output);
    const file = path.join(repo.directory, ".agent-review/earlier-issues.md");
    const questions = await readFile(file, "utf8");
    assert.match(questions, /^## F1: stale-document in /m);
    await rm(file);

    const next = await verdict({
      repo,
      head,
      master,
      jobs: says(undefined, undefined),
    });
    assert.equal(next.result.status, 0, next.result.output);
    assert.deepEqual(
      next.issues.map(({ status, reason }) => [status, reason]),
      [["fixed", GONE_REASON]],
    );
  }
});

test("a maintainer approval accepts a finding without its quote only when its rule permits approval", async (context) => {
  const { repo, head } = await withoutPlan(context);
  for (const { rule, status, exit } of [
    { rule: "decision-change", status: "accepted", exit: 0 },
    { rule: "stale-document", status: "open", exit: 1 },
  ]) {
    const { result, summary, issues } = await verdict({
      repo,
      head,
      master: masterComment({ issues: [stale({ rule })] }),
      jobs: says("open", "addressed"),
      graphql: editsAnswer({
        comment: versions(
          [POSTED, "github-actions", boxes({ F1: " " })],
          ["2026-10-25T10:01:00Z", "Owner", boxes({ F1: "x" })],
        ),
      }),
    });
    assert.equal(result.status, exit, result.output);
    assert.deepEqual(
      issues.map((item) => [item.status, item.acceptedBy]),
      [[status, exit === 0 ? "Owner" : undefined]],
    );
    assert.equal(/accepted by Owner\./.test(summary), exit === 0);
  }
});

test("the next review finds the issue without its quote by its ID and by a new report of the text", async (context) => {
  const { repo, head } = await withoutPlan(context);
  const first = await verdict({
    repo,
    head,
    master: masterComment({ issues: [stale()] }),
    jobs: says("open", "addressed"),
  });
  const master = {
    ...masterComment({ issues: [] }),
    body: first.body,
  };

  const report = job([
    finding({
      rule: "stale-document",
      file: SETUP,
      quote: "Run `pnpm run db:reset`",
    }),
  ]);
  const again = await verdict({
    repo,
    head,
    master,
    jobs: [report, ...says("addressed")],
  });
  assert.equal(again.result.status, 1, again.result.output);
  // The issue takes the quote and the line that the head has.
  assert.deepEqual(
    again.issues.map(({ id, status, quote, line, head: at }) => [
      id,
      status,
      quote,
      line,
      at,
    ]),
    [["F1", "open", "Run `pnpm run db:reset`", 3, head]],
  );

  const fixed = await verdict({
    repo,
    head,
    master,
    jobs: says("addressed", "addressed"),
  });
  assert.equal(fixed.result.status, 0, fixed.result.output);
  assert.deepEqual(
    fixed.issues.map(({ id, status, fixedIn }) => [id, status, fixedIn]),
    [["F1", "fixed", 3]],
  );
});

test("the local review gives no sign-off result while one model says that a finding without its quote is open", async (context) => {
  const repo = await localRepository(context);
  const file = path.join(repo.directory, SETUP);
  const resultFile = path.join(repo.codexHome, "result.json");
  const found = {
    ...finding({
      rule: "stale-document",
      file: SETUP,
      quote: "for a new database.",
    }),
  };
  const env = { AGENT_REVIEW_RESULT: resultFile };
  const first = await localReview({ repo, env, claude: { findings: [found] } });
  assert.equal(first.status, 1, first.output);

  await writeFile(
    file,
    "# Setup\n\nRun `pnpm run db:reset` for an empty database.\n",
  );
  commitAll(repo.directory, "Change the setup");
  const split = await localReview({
    repo,
    env,
    claude: localVote("open"),
    codex: localVote("addressed"),
  });
  assert.equal(split.status, 1, split.output);
  assert.match(
    split.output,
    /\n1 open findings, 0 open notes, 0 fixed issues\./,
  );
  assert.equal(existsSync(resultFile), false);

  const both = await localReview({
    repo,
    env,
    args: ["--full"],
    claude: localVote("addressed"),
    codex: localVote("addressed"),
  });
  assert.equal(both.status, 0, both.output);
  assert.match(both.output, /F1 is fixed: /);
  assert.equal(existsSync(resultFile), true);
});
