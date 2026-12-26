import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  COMMENTS,
  LINE_COMMENTS,
  OVERRIDE,
  PULL,
  REPOSITORY,
  SUMMARY_POST,
  at,
  bot,
  commitAll,
  git,
  issue,
  pack,
  payloadOf,
  repository,
  run,
  stateIn,
  unpack,
  type Repo,
} from "./agent-review-fixtures.ts";
import {
  localPassBody,
  pullTextHash,
  type LocalApproval,
} from "./agent-review-local-pass.ts";

const TITLE = "Add the plan";
const BODY = "The plan of the work.";
const URL = "https://github.com/acme/project/pull/7#issuecomment-5";
const SKIPPED = JSON.stringify({ result: "skipped", outputs: {} });

const signOff = (
  repo: Repo,
  {
    login = "Owner",
    head = repo.head,
    base = repo.base,
    text = pullTextHash({ title: TITLE, body: BODY }),
    updated = "2026-12-01T10:00:00Z",
    approved,
  }: {
    login?: string;
    head?: string;
    base?: string;
    text?: string;
    updated?: string;
    approved?: LocalApproval[];
  } = {},
) => ({
  id: 5,
  user: { login },
  html_url: URL,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: updated,
  body: localPassBody({ head, base, text, approved }),
});

test("plan trusts only an unedited sign-off of a maintainer for this head, merge base, and text", async (context) => {
  const repo = await repository(context);
  git(repo.directory, "sparse-checkout", "set", "scripts", ".agents/review");
  const plan = async (comments: unknown[], mergeBase = repo.base) =>
    (
      await run({
        repo,
        command: "plan",
        action: "ready_for_review",
        title: TITLE,
        body: BODY,
        answers: {
          [`GET ${COMMENTS}`]: comments,
          [`GET ${LINE_COMMENTS}`]: [],
          [`GET repos/${REPOSITORY}/compare/${repo.base}...${repo.head}?per_page=1`]:
            { merge_base_commit: { sha: mergeBase } },
        },
      })
    ).outputs;

  const signed = await plan([signOff(repo)]);
  assert.equal(signed.mode, "local");
  assert.deepEqual(unpack(signed.local), { login: "Owner", url: URL });

  // The runs share the files of the repository, so they run one at a time.
  const refused: [unknown[], string?][] = [
    [[signOff(repo, { login: "contributor" })]],
    [[signOff(repo, { updated: "2026-12-01T11:00:00Z" })]],
    [[signOff(repo, { head: "a".repeat(40) })]],
    [[signOff(repo, { text: "b".repeat(64) })]],
    [[signOff(repo)], "c".repeat(40)],
  ];
  for (const [comments, mergeBase] of refused) {
    const outputs = await plan(comments, mergeBase);
    assert.equal(outputs.mode, "review");
    assert.equal(outputs.local, "");
  }

  const master = (issues: unknown[]) =>
    bot(
      `<!-- agent-review-master head=${repo.base} blockers=1 reviewed=${repo.base} base=${repo.base} -->\n<!-- agent-review-state ${pack({ issues, reviews: [] })} -->\n### Agent review`,
      98,
    );
  const modelFinding = await plan([
    master([issue("F1", { file: "docs/agents/plan.md" })]),
    signOff(repo),
  ]);
  assert.equal(modelFinding.mode, "review");
  const scriptFinding = await plan([
    master([
      issue("F1", {
        rule: "new-document",
        file: "docs/agents/plan.md",
        models: ["script"],
      }),
    ]),
    signOff(repo),
  ]);
  assert.equal(scriptFinding.mode, "local");
  assert.equal(unpack<{ head: string }>(scriptFinding.earlier).head, repo.base);
});

test("plan starts no model for a pull request from a fork, and accepts the sign-off of a maintainer", async (context) => {
  const repo = await repository(context);
  const plan = async (comments: unknown[], headRepository?: string) =>
    (
      await run({
        repo,
        command: "plan",
        action: "synchronize",
        title: TITLE,
        body: BODY,
        ...(headRepository && { headRepository }),
        answers: {
          [`GET ${COMMENTS}`]: comments,
          [`GET ${LINE_COMMENTS}`]: [],
          [`GET repos/${REPOSITORY}/compare/${repo.base}...${repo.head}?per_page=1`]:
            { merge_base_commit: { sha: repo.base } },
        },
      })
    ).outputs.mode;

  assert.equal(await plan([]), "review");
  assert.equal(await plan([], "contributor/project"), "fork");
  const stale = signOff(repo, { head: repo.base });
  assert.equal(await plan([stale], "contributor/project"), "fork");
  assert.equal(await plan([signOff(repo)], "contributor/project"), "local");
});

test("verdict of a sign-off runs only the checks of the scripts", async (context) => {
  const repo = await repository(context);
  const verdict = (head: string) =>
    run({
      repo,
      command: "verdict",
      action: "ready_for_review",
      head,
      answers: { [`GET ${PULL}`]: { head: { sha: head } } },
      env: {
        MODE: "local",
        LOCAL_SIGN_OFF: pack({ login: "Owner", url: URL }),
        CLAUDE_JOB: SKIPPED,
        CODEX_JOB: SKIPPED,
      },
    });

  // The head of the fixture adds a document, which the script reports.
  const newDocument = await verdict(repo.head);
  assert.equal(newDocument.status, 1, newDocument.output);
  const { body } = payloadOf(
    at(newDocument.calls.filter(({ call }) => call === SUMMARY_POST)).input,
  );
  assert.ok(
    body.includes(`- Local review ([signed off by Owner](${URL}))`),
    body,
  );
  assert.deepEqual(
    stateIn(body).issues.map(({ id, rule }) => [id, rule]),
    [["F1", "new-document"]],
  );

  git(repo.directory, "switch", "--quiet", "--detach", repo.base);
  await mkdir(path.join(repo.directory, "src"), { recursive: true });
  await writeFile(path.join(repo.directory, "src/app.ts"), "export {};\n");
  const app = commitAll(repo.directory, "Add the app");
  const clean = await verdict(app);
  assert.equal(clean.status, 0, clean.output);
  const posted = payloadOf(
    at(clean.calls.filter(({ call }) => call === SUMMARY_POST)).input,
  ).body;
  assert.match(
    posted,
    new RegExp(
      `^<!-- agent-review-master head=${app} blockers=0 reviewed=${app} base=${repo.base} -->`,
    ),
  );
  assert.ok(
    !clean.calls.some(({ call }) => call === "claude" || call === "codex"),
  );
});

test("a sign-off carries maintainer approvals for permitted rules and ignores fix-required ones", async (context) => {
  const repo = await repository(context);
  const newDocApproval: LocalApproval = {
    rule: "new-document",
    file: "docs/agents/plan.md",
    line: 1,
    quote: "# The plan",
    explanation: "The pull request adds a document in docs/agents/.",
  };
  const decisionApproval: LocalApproval = {
    rule: "decision-change",
    file: "docs/agents/plan.md",
    line: 3,
    quote: OVERRIDE,
    explanation: "Changes a recorded decision.",
  };
  const forbiddenApproval: LocalApproval = {
    rule: "override",
    file: "docs/agents/plan.md",
    line: 3,
    quote: OVERRIDE,
    explanation: "Overrides setup.md.",
  };
  const approved = [newDocApproval, decisionApproval, forbiddenApproval];

  const planned = (
    await run({
      repo,
      command: "plan",
      action: "ready_for_review",
      title: TITLE,
      body: BODY,
      answers: {
        [`GET ${COMMENTS}`]: [signOff(repo, { approved })],
        [`GET ${LINE_COMMENTS}`]: [],
        [`GET repos/${REPOSITORY}/compare/${repo.base}...${repo.head}?per_page=1`]:
          { merge_base_commit: { sha: repo.base } },
      },
    })
  ).outputs;
  assert.equal(planned.mode, "local");
  assert.deepEqual(unpack(planned.local), {
    login: "Owner",
    url: URL,
    approved,
  });

  const verdict = await run({
    repo,
    command: "verdict",
    action: "ready_for_review",
    head: repo.head,
    answers: { [`GET ${PULL}`]: { head: { sha: repo.head } } },
    env: {
      MODE: "local",
      LOCAL_SIGN_OFF: planned.local,
      CLAUDE_JOB: SKIPPED,
      CODEX_JOB: SKIPPED,
    },
  });
  assert.equal(verdict.status, 0, verdict.output);
  const { body } = payloadOf(
    at(verdict.calls.filter(({ call }) => call === SUMMARY_POST)).input,
  );
  assert.match(body, /blockers=0/);
  const stored = stateIn(body).issues;
  assert.deepEqual(
    stored.map(({ rule, status, acceptedBy }) => [rule, status, acceptedBy]),
    [
      ["new-document", "accepted", "Owner"],
      ["decision-change", "accepted", "Owner"],
    ],
  );
});
