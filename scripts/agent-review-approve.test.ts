import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  COMMENTS,
  LINE_COMMENTS,
  PULL,
  REPOSITORY,
  at,
  bot,
  boxes,
  git,
  issue,
  lineBody,
  masterComment,
  repository,
  stateIn,
  type Call,
  type IssueFixture,
} from "./agent-review-fixtures.ts";

const HEAD = "abc1234def";
const MASTER_PATCH = `PATCH repos/${REPOSITORY}/issues/comments/99`;
const LABELS = `repos/${REPOSITORY}/issues/7/labels`;
const LABEL_POST = `POST ${LABELS}`;
const LABEL_DELETE = `DELETE ${LABELS}/agent-review-accepted`;
const VARIABLE = `GET repos/${REPOSITORY}/actions/variables/TEMPLATE_MAINTAINERS`;
const BRANCH_PULLS = `GET repos/${REPOSITORY}/pulls?head=acme:feature-test&state=open`;

const required = (id: string, extra: Partial<IssueFixture> = {}) =>
  issue(id, { rule: "override", file: "a.md", quote: "q", ...extra });
const permitted = (id: string, extra: Partial<IssueFixture> = {}) =>
  issue(id, { rule: "new-document", ...extra });

interface Result {
  status: number | null;
  output: string;
  calls: Call[];
}

async function approve({
  context,
  args,
  issues = [],
  marks = {},
  head = HEAD,
  labels = [],
  login = "Owner",
  variable = { value: "Owner, second-owner" },
  lines = [],
}: {
  context: TestContext;
  args: string[];
  issues?: IssueFixture[];
  marks?: Record<string, string>;
  head?: string;
  labels?: string[];
  login?: string;
  variable?: unknown;
  lines?: unknown[];
}): Promise<Result & { master: ReturnType<typeof masterComment> }> {
  const repo = await repository(context);
  const { directory } = repo;
  git(directory, "branch", "-M", "feature-test");
  git(
    directory,
    "remote",
    "add",
    "origin",
    `https://github.com/${REPOSITORY}.git`,
  );
  const master = masterComment({ issues, text: boxes(marks) });
  const answers = {
    [BRANCH_PULLS]: [{ number: 7 }],
    [`GET ${PULL}`]: {
      number: 7,
      head: { sha: head },
      labels: labels.map((name) => ({ name })),
    },
    [`GET ${COMMENTS}`]: [
      { ...master, user: { login: "github-actions[bot]" } },
    ],
    [`GET ${LINE_COMMENTS}`]: lines,
    "GET user": { login },
    [VARIABLE]: variable,
  };
  await writeFile(
    path.join(directory, "answers.json"),
    JSON.stringify(answers),
  );
  await writeFile(path.join(directory, "calls.txt"), "");
  const result = spawnSync(
    process.execPath,
    ["scripts/agent-review-approve.ts", ...args],
    {
      cwd: directory,
      encoding: "utf8",
      env: {
        PATH: `${path.join(directory, "bin")}${path.delimiter}${process.env.PATH}`,
        HOME: process.env.HOME,
        FAKE_GH_ANSWERS: path.join(directory, "answers.json"),
        FAKE_CALLS: path.join(directory, "calls.txt"),
      },
    },
  );
  const calls = (await readFile(path.join(directory, "calls.txt"), "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Call);
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    calls,
    master,
  };
}

const writes = (result: Result) =>
  result.calls.filter((call) => /^(POST|PATCH|PUT|DELETE) /.test(call.call));
const names = (result: Result) => writes(result).map((call) => call.call);

test("approving one finding changes only its box, then adds the label", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1"), permitted("F2")],
    marks: { F1: " ", F2: " " },
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(names(result), [MASTER_PATCH, LABEL_POST]);
  const sent = (JSON.parse(at(writes(result)).input) as { body: string }).body;
  const old = result.master.body;
  assert.equal(
    sent,
    old.replace(
      '- [ ] <a id="agent-review-f1">',
      '- [x] <a id="agent-review-f1">',
    ),
  );
  assert.deepEqual(stateIn(sent), stateIn(old));
  assert.deepEqual(JSON.parse(at(writes(result), 1).input), {
    labels: ["agent-review-accepted"],
  });
  assert.match(result.output, /Checked the boxes of F1/);
  assert.match(result.output, /acme\/project\/pull\/7\/checks/);
});

test("a label on the pull request is removed before it is added again", async (context) => {
  const result = await approve({
    context,
    args: ["--", "F1"],
    issues: [permitted("F1")],
    marks: { F1: " " },
    labels: ["agent-review-accepted"],
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(names(result), [MASTER_PATCH, LABEL_DELETE, LABEL_POST]);
});

test("an accepted finding changes no box and still adds the label", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1", { status: "accepted", acceptedBy: "Owner" })],
    marks: { F1: "x" },
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(names(result), [LABEL_POST]);
});

test("a finding that the master comment leaves out is checked in its line comment only when that box is clear", async (context) => {
  const accepted = permitted("F1", { status: "accepted", acceptedBy: "Owner" });
  const checked = await approve({
    context,
    args: ["F1"],
    issues: [accepted],
    lines: [bot(lineBody("F1", "x"), 55)],
  });
  assert.equal(checked.status, 0, checked.output);
  assert.deepEqual(names(checked), [LABEL_POST]);
  assert.match(checked.output, /The box of F1 is checked already/);
  const cleared = await approve({
    context,
    args: ["F1"],
    issues: [accepted],
    lines: [bot(lineBody("F1", " "), 55)],
  });
  assert.equal(cleared.status, 0, cleared.output);
  assert.deepEqual(names(cleared), [
    `PATCH repos/${REPOSITORY}/pulls/comments/55`,
    LABEL_POST,
  ]);
});

test("an open finding with a checked box gives a warning and adds the label", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1")],
    marks: { F1: "x" },
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(names(result), [LABEL_POST]);
  assert.match(result.output, /no review counted it yet/);
});

test("an accepted finding whose box a maintainer cleared gets its box again", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1", { status: "accepted", acceptedBy: "Owner" })],
    marks: { F1: " " },
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(names(result), [MASTER_PATCH, LABEL_POST]);
  assert.match(result.output, /Checked the boxes of F1/);
});

test("an unknown, a fixed, or a fix-required ID exits with 2 and writes nothing", async (context) => {
  for (const id of ["F9", "F2", "F3"]) {
    const result = await approve({
      context,
      args: ["F1", id],
      issues: [
        permitted("F1"),
        permitted("F2", { status: "fixed" }),
        required("F3"),
      ],
      marks: { F1: " ", F3: " " },
    });
    assert.equal(result.status, 2, result.output);
    assert.deepEqual(writes(result), []);
  }
});

test("each refusal reason is printed", async (context) => {
  const result = await approve({
    context,
    args: ["F9", "F2", "F3"],
    issues: [permitted("F2", { status: "fixed" }), required("F3")],
  });
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /F9 is not an issue/);
  assert.match(result.output, /F2 is already fixed/);
  assert.match(result.output, /F3 has a rule that requires a fix/);
});

test("a master comment of an older head exits with 2 and writes nothing", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1")],
    marks: { F1: " " },
    head: "fffffff",
  });
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /has not finished/);
  assert.deepEqual(writes(result), []);
});

test("a login outside TEMPLATE_MAINTAINERS exits with 2 and writes nothing", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1")],
    marks: { F1: " " },
    login: "stranger",
  });
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /stranger is not in TEMPLATE_MAINTAINERS/);
  assert.deepEqual(writes(result), []);
});

test("a refused read of TEMPLATE_MAINTAINERS gives a warning, and the command continues", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1")],
    marks: { F1: " " },
    variable: { fail: "HTTP 403" },
  });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /warning: .*cannot confirm/);
  assert.deepEqual(names(result), [MASTER_PATCH, LABEL_POST]);
});

test("a box that only a line comment has is checked in that comment", async (context) => {
  const line = { ...bot(lineBody("F1", " "), 55) };
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1")],
    lines: [line],
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(names(result), [
    `PATCH repos/${REPOSITORY}/pulls/comments/55`,
    LABEL_POST,
  ]);
  assert.equal(
    (JSON.parse(at(writes(result)).input) as { body: string }).body,
    lineBody("F1", "x"),
  );
});

test("an ID with no box in any comment exits with 2 and writes nothing", async (context) => {
  const result = await approve({
    context,
    args: ["F1"],
    issues: [permitted("F1")],
  });
  assert.equal(result.status, 2, result.output);
  assert.deepEqual(writes(result), []);
});

test("--pr uses that pull request with no branch lookup, and no ID prints the usage", async (context) => {
  const result = await approve({
    context,
    args: ["--pr", "7", "F1"],
    issues: [permitted("F1")],
    marks: { F1: " " },
  });
  assert.equal(result.status, 0, result.output);
  assert.ok(!result.calls.some((call) => call.call === BRANCH_PULLS));

  const none = await approve({ context, args: ["--pr", "7"] });
  assert.equal(none.status, 2, none.output);
  assert.match(none.output, /Usage: pnpm run review:approve/);
  assert.deepEqual(none.calls, []);

  const bad = await approve({ context, args: ["--pr", "x", "F1"] });
  assert.equal(bad.status, 2, bad.output);
  assert.match(bad.output, /Usage: /);

  const both = await approve({
    context,
    args: ["--local", "--pr", "7", "F1"],
  });
  assert.equal(both.status, 2, both.output);
  assert.match(both.output, /Usage: /);
});

async function approveLocal({
  context,
  args,
  issues,
  stateHead,
  pulls = [],
  login = "Owner",
  variable = { value: "Owner, second-owner" },
}: {
  context: TestContext;
  args: string[];
  issues: IssueFixture[];
  stateHead?: string;
  pulls?: unknown[];
  login?: string;
  variable?: unknown;
}): Promise<Result & { statePath: string }> {
  const repo = await repository(context);
  const { directory } = repo;
  git(directory, "branch", "-M", "feature-test");
  git(
    directory,
    "remote",
    "add",
    "origin",
    `https://github.com/${REPOSITORY}.git`,
  );
  const statePath = path.join(
    directory,
    ".git/agent-review-local/feature-test.json",
  );
  await mkdir(path.dirname(statePath), { recursive: true });
  await writeFile(
    statePath,
    JSON.stringify({
      head: stateHead ?? repo.head,
      base: repo.base,
      reviewed: stateHead ?? repo.head,
      issues,
      reviews: [
        {
          number: 1,
          head: stateHead ?? repo.head,
          added: issues.length,
          addressed: 0,
          open: issues.length,
        },
      ],
    }),
  );
  await writeFile(
    path.join(directory, "answers.json"),
    JSON.stringify({
      [BRANCH_PULLS]: pulls,
      [`GET ${COMMENTS}`]: [],
      "GET user": { login },
      [VARIABLE]: variable,
    }),
  );
  await writeFile(path.join(directory, "calls.txt"), "");
  const result = spawnSync(
    process.execPath,
    ["scripts/agent-review-approve.ts", ...args],
    {
      cwd: directory,
      encoding: "utf8",
      env: {
        PATH: `${path.join(directory, "bin")}${path.delimiter}${process.env.PATH}`,
        HOME: process.env.HOME,
        FAKE_GH_ANSWERS: path.join(directory, "answers.json"),
        FAKE_CALLS: path.join(directory, "calls.txt"),
      },
    },
  );
  const calls = (await readFile(path.join(directory, "calls.txt"), "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Call);
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    calls,
    statePath,
  };
}

test("approving a local finding saves it in the local state with no GitHub write", async (context) => {
  const result = await approveLocal({
    context,
    args: ["F1"],
    issues: [permitted("F1", { rule: "decision-change" })],
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(writes(result), []);
  assert.match(result.output, /Accepted F1 in the local review\./);
  assert.match(result.output, /No finding is open in the local review now\./);
  const saved = JSON.parse(await readFile(result.statePath, "utf8")) as {
    issues: { id: string; status: string; acceptedBy?: string }[];
  };
  assert.equal(saved.issues[0]?.status, "accepted");
  assert.equal(saved.issues[0]?.acceptedBy, "Owner");
});

test("local approval refuses fix-required findings, stale heads, and non-maintainers", async (context) => {
  const fixRequired = await approveLocal({
    context,
    args: ["--local", "F1"],
    issues: [required("F1")],
  });
  assert.equal(fixRequired.status, 2, fixRequired.output);
  assert.match(fixRequired.output, /F1 has a rule that requires a fix/);

  const stale = await approveLocal({
    context,
    args: ["F1"],
    issues: [permitted("F1")],
    stateHead: "0".repeat(40),
  });
  assert.equal(stale.status, 2, stale.output);
  assert.match(
    stale.output,
    /local review of the head commit has not finished/,
  );

  const stranger = await approveLocal({
    context,
    args: ["--local", "F1"],
    issues: [permitted("F1")],
    login: "stranger",
  });
  assert.equal(stranger.status, 2, stranger.output);
  assert.match(stranger.output, /stranger is not in TEMPLATE_MAINTAINERS/);
});
