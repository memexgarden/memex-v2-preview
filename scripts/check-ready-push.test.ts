import assert from "node:assert/strict";
import test from "node:test";
import {
  decidePush,
  parseGitHubRemote,
  parsePushedBranches,
} from "./check-ready-push.ts";
import type { PullInfo } from "./check-ready-push.ts";

const SHA = "a".repeat(40);
const ZERO = "0".repeat(40);
const pushLine = (ref: string, local = SHA) =>
  `refs/heads/x ${local} ${ref} ${ZERO}\n`;

function decide({
  stdin = pushLine("refs/heads/feature/a"),
  env = {},
  remoteUrl = "git@github.com:acme/app.git",
  pulls = [] as PullInfo[],
  fail = false,
}) {
  const asked: string[] = [];
  const decision = decidePush({
    env,
    stdin,
    remoteUrl,
    readPulls: ({ owner, repo, branch }) => {
      asked.push(`${owner}/${repo}#${branch}`);
      if (fail) {
        throw new Error("gh failed");
      }
      return pulls;
    },
  });
  return { decision, asked };
}

test("reads only pushed branches that are not deletes or tags", () => {
  const stdin = [
    pushLine("refs/heads/one"),
    pushLine("refs/heads/gone", ZERO),
    pushLine("refs/tags/v1"),
    "",
  ].join("");
  assert.deepEqual(parsePushedBranches(stdin), [{ branch: "one" }]);
});

test("reads owner and repo from ssh and https remotes", () => {
  const expected = { owner: "acme", repo: "app" };
  for (const url of [
    "git@github.com:acme/app.git",
    "ssh://git@github.com/acme/app.git",
    "https://github.com/acme/app",
    "https://user@github.com/acme/app.git",
  ]) {
    assert.deepEqual(parseGitHubRemote(url), expected, url);
  }
  assert.equal(parseGitHubRemote("git@gitlab.com:acme/app.git"), undefined);
});

test("stops a push to a branch with a ready pull request", () => {
  const { decision, asked } = decide({ pulls: [{ number: 7, draft: false }] });
  assert.equal(decision.allow, false);
  assert.match((decision as { message: string }).message, /#7/);
  assert.match((decision as { message: string }).message, /pr:push/);
  assert.deepEqual(asked, ["acme/app#feature/a"]);
});

test("allows a push to a draft pull request or no pull request", () => {
  assert.deepEqual(decide({ pulls: [{ number: 7, draft: true }] }).decision, {
    allow: true,
  });
  assert.deepEqual(decide({}).decision, { allow: true });
});

test("allows the push when PR_READY_PUSH is 1, without asking GitHub", () => {
  const { decision, asked } = decide({
    env: { PR_READY_PUSH: "1" },
    pulls: [{ number: 7, draft: false }],
  });
  assert.deepEqual(decision, { allow: true });
  assert.deepEqual(asked, []);
});

test("allows a remote that is not GitHub, a delete, and a tag", () => {
  const ready = [{ number: 7, draft: false }];
  assert.equal(
    decide({ remoteUrl: "git@gitlab.com:a/b.git", pulls: ready }).asked.length,
    0,
  );
  assert.equal(
    decide({ stdin: pushLine("refs/heads/a", ZERO), pulls: ready }).decision
      .allow,
    true,
  );
  assert.equal(
    decide({ stdin: pushLine("refs/tags/v1"), pulls: ready }).decision.allow,
    true,
  );
});

test("allows the push with a warning when the check fails", () => {
  const { decision } = decide({ fail: true });
  assert.equal(decision.allow, true);
  assert.match((decision as { warning: string }).warning, /push goes on/);
});
