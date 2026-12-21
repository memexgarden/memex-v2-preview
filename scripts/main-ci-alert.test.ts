import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { buildMainCiAlert, type WorkflowRunEvent } from "./main-ci-alert.ts";

const SCRIPT = fileURLToPath(new URL("main-ci-alert.ts", import.meta.url));
const SHA = "abcdef1234567890abcdef1234567890abcdef12";

function failedPush(
  overrides: {
    run?: Partial<WorkflowRunEvent["workflow_run"]>;
    defaultBranch?: string;
  } = {},
): WorkflowRunEvent {
  return {
    workflow_run: {
      name: "CI",
      event: "push",
      conclusion: "failure",
      head_branch: overrides.defaultBranch ?? "main",
      head_sha: SHA,
      html_url: "https://github.com/acme/app/actions/runs/20",
      run_attempt: 2,
      head_commit: {
        message: "Ping <!channel> & <@U123> in the title\n\nBody text",
        author: { name: "Ada <admin>" },
      },
      ...overrides.run,
    },
    repository: {
      full_name: "acme/app",
      html_url: "https://github.com/acme/app",
      default_branch: overrides.defaultBranch ?? "main",
    },
  };
}

function runScript(
  t: TestContext,
  event: WorkflowRunEvent,
  env: Record<string, string>,
) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "main-ci-alert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const eventPath = path.join(dir, "event.json");
  writeFileSync(eventPath, JSON.stringify(event));
  const result = spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, GITHUB_EVENT_PATH: eventPath, ...env },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

test("alerts only for a failed push run on the default branch, main or master", () => {
  assert.ok("message" in buildMainCiAlert(failedPush()));
  assert.ok(
    "message" in buildMainCiAlert(failedPush({ defaultBranch: "master" })),
  );

  for (const [event, reason] of [
    [failedPush({ run: { event: "pull_request" } }), /pull_request event/],
    [failedPush({ run: { conclusion: "cancelled" } }), /ended with cancelled/],
    [failedPush({ run: { conclusion: "success" } }), /ended with success/],
    [
      failedPush({ run: { head_branch: "feature/x" } }),
      /not on the default branch main/,
    ],
  ] as const) {
    const alert = buildMainCiAlert(event);
    assert.ok("skipReason" in alert);
    assert.match(alert.skipReason, reason);
  }
});

test("puts the commit text in plain_text only, and links the run and the commit", () => {
  const alert = buildMainCiAlert(failedPush({ defaultBranch: "master" }));
  assert.ok("message" in alert);
  const json = JSON.stringify(alert.message);
  const message = alert.message as {
    text: string;
    blocks: { type: string; text?: { type: string; text: string } }[];
  };

  assert.equal(message.text, "CI failed on master in acme/app");
  assert.deepEqual(message.blocks[1]?.text, {
    type: "plain_text",
    text: "Ping <!channel> & <@U123> in the title",
    emoji: false,
  });
  assert.match(json, /abcdef1 by Ada <admin> · attempt 2/);
  assert.match(
    json,
    /"url":"https:\/\/github.com\/acme\/app\/actions\/runs\/20"/,
  );
  assert.match(json, new RegExp(`/commit/${SHA}"`));
  for (const block of message.blocks) {
    if (block.text?.type === "mrkdwn") {
      assert.doesNotMatch(block.text.text, /<!channel>|<@|Ada/);
    }
  }
});

test("gives a placeholder title when the commit has no message", () => {
  const alert = buildMainCiAlert(failedPush({ run: { head_commit: null } }));
  assert.ok("message" in alert);
  assert.match(
    JSON.stringify(alert.message),
    /\(no commit message\).*unknown author/,
  );
});

test("sends nothing and passes without a webhook, or for a run it skips", (t) => {
  const noSecret = runScript(t, failedPush(), {});
  assert.equal(noSecret.status, 0, noSecret.output);
  assert.match(noSecret.output, /MAIN_CI_WEBHOOK_URL is not set/);

  const passed = runScript(t, failedPush({ run: { conclusion: "success" } }), {
    MAIN_CI_WEBHOOK_URL: "https://127.0.0.1:9/services/T0/B0/hidden-key",
  });
  assert.equal(passed.status, 0, passed.output);
  assert.match(passed.output, /ended with success\. No Slack message/);
});

test("fails the step when the message cannot be sent, and never prints the URL", (t) => {
  for (const [webhook, line] of [
    ["http://hooks.example.test/services/T0/B0/hidden-key", /must use https/],
    ["not a url hidden-key", /is not a valid URL/],
    // Port 9 refuses the connection, so no request leaves the machine.
    ["https://127.0.0.1:9/services/T0/B0/hidden-key", /could not be sent/],
  ] as const) {
    const result = runScript(t, failedPush(), { MAIN_CI_WEBHOOK_URL: webhook });

    assert.equal(result.status, 1, result.output);
    assert.match(result.output, line);
    assert.doesNotMatch(result.output, /hidden-key/);
  }
});
