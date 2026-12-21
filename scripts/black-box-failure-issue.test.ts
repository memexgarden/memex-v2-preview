import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  FAILURE_ISSUE_LABEL,
  FAILURE_ISSUE_MARKER,
  syncBlackBoxFailureIssue,
} from "./black-box-failure-issue.ts";

test("opens one tracking issue with summary.md report and ignores PRs or human issues", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bb-failure-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reportPath = path.join(dir, "summary.md");
  writeFileSync(reportPath, "1 failed: session.e2e.ts\n");

  const calls: { args: string[]; input?: string }[] = [];
  const action = syncBlackBoxFailureIssue({
    repository: "acme/app",
    outcome: "failure",
    sha: "a".repeat(40),
    runId: "555",
    runUrl: "https://github.com/acme/app/actions/runs/555",
    reportPath,
    gh(args, input) {
      calls.push({ args, ...(input !== undefined ? { input } : {}) });
      if (args.includes("GET")) {
        return {
          status: 0,
          stdout: JSON.stringify([
            [
              {
                number: 10,
                pull_request: { url: "https://api.github.com/pulls/10" },
                user: { login: "github-actions[bot]", type: "Bot" },
                body: FAILURE_ISSUE_MARKER,
              },
              {
                number: 11,
                user: { login: "alice", type: "User" },
                body: FAILURE_ISSUE_MARKER,
              },
            ],
          ]),
          stderr: "",
        };
      }
      if (args.includes("repos/acme/app/labels")) {
        return {
          status: 1,
          stdout: "",
          stderr: "gh: already_exists (HTTP 422)",
        };
      }
      return { status: 0, stdout: "{}", stderr: "" };
    },
  });

  assert.equal(action, "created");
  assert.ok(calls[0]!.args.includes("--paginate"));
  assert.ok(calls[0]!.args.includes("--slurp"));
  const create = calls.find((call) =>
    call.args.includes("repos/acme/app/issues"),
  );
  assert.ok(create);
  const payload = JSON.parse(create.input ?? "{}") as {
    title: string;
    body: string;
    labels: string[];
  };
  assert.equal(payload.title, "Black box suite failed on main");
  assert.deepEqual(payload.labels, [FAILURE_ISSUE_LABEL]);
  assert.ok(payload.body.includes(FAILURE_ISSUE_MARKER));
  assert.match(payload.body, /gh run view 555 --log-failed/);
  assert.match(payload.body, /1 failed: session\.e2e\.ts/);
});

test("fails loudly when label creation fails for a non-422 reason", () => {
  assert.throws(
    () =>
      syncBlackBoxFailureIssue({
        repository: "acme/app",
        outcome: "failure",
        sha: "a".repeat(40),
        runId: "555",
        runUrl: "https://github.com/acme/app/actions/runs/555",
        gh(args) {
          if (args.includes("GET")) {
            return { status: 0, stdout: "[[]]", stderr: "" };
          }
          return { status: 1, stdout: "", stderr: "HTTP 403 Forbidden" };
        },
      }),
    /Could not ensure label/,
  );
});

test("updates an existing bot failure issue and closes it on recovery without closing PRs", () => {
  const existingIssues = JSON.stringify([
    [
      {
        number: 7,
        pull_request: {},
        user: { login: "github-actions[bot]", type: "Bot" },
        body: FAILURE_ISSUE_MARKER,
      },
    ],
    [
      {
        number: 42,
        user: { login: "github-actions[bot]", type: "Bot" },
        body: `${FAILURE_ISSUE_MARKER}\nold`,
      },
    ],
  ]);

  const updateCalls: { args: string[]; input?: string }[] = [];
  assert.equal(
    syncBlackBoxFailureIssue({
      repository: "acme/app",
      outcome: "failure",
      sha: "b".repeat(40),
      runId: "556",
      runUrl: "https://github.com/acme/app/actions/runs/556",
      gh(args, input) {
        updateCalls.push({ args, ...(input !== undefined ? { input } : {}) });
        if (args.includes("GET")) {
          return { status: 0, stdout: existingIssues, stderr: "" };
        }
        return { status: 0, stdout: "{}", stderr: "" };
      },
    }),
    "updated",
  );
  assert.ok(
    updateCalls.some((call) => call.args.includes("repos/acme/app/issues/42")),
  );
  assert.ok(
    updateCalls.some((call) =>
      call.args.includes("repos/acme/app/issues/42/comments"),
    ),
  );

  const closeCalls: { args: string[]; input?: string }[] = [];
  assert.equal(
    syncBlackBoxFailureIssue({
      repository: "acme/app",
      outcome: "success",
      sha: "c".repeat(40),
      runId: "557",
      runUrl: "https://github.com/acme/app/actions/runs/557",
      gh(args, input) {
        closeCalls.push({ args, ...(input !== undefined ? { input } : {}) });
        if (args.includes("GET")) {
          return { status: 0, stdout: existingIssues, stderr: "" };
        }
        return { status: 0, stdout: "{}", stderr: "" };
      },
    }),
    "closed",
  );
  const closePatch = closeCalls.find((call) => call.args.includes("PATCH"));
  assert.ok(closePatch);
  assert.ok(closePatch.args.includes("repos/acme/app/issues/42"));
  assert.deepEqual(JSON.parse(closePatch.input ?? "{}"), { state: "closed" });
});
