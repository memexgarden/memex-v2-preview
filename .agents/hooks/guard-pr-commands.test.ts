import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { denyReason, splitCommands } from "./guard-pr-commands.ts";

const hookPath = fileURLToPath(
  new URL("./guard-pr-commands.ts", import.meta.url),
);

const denied = (command: string) =>
  assert.ok(denyReason(command), `should deny: ${command}`);
const allowed = (command: string) =>
  assert.equal(denyReason(command), undefined, `should allow: ${command}`);

test("splits on operators, newlines, and keeps quoted text together", () => {
  assert.deepEqual(
    splitCommands(`cd x && git commit -m "a; b" || echo 'c | d'\nls & pwd`),
    [
      ["cd", "x"],
      ["git", "commit", "-m", "a; b"],
      ["echo", "c | d"],
      ["ls"],
      ["pwd"],
    ],
  );
});

test("skips heredoc bodies", () => {
  const command = "cat <<'EOF' > f\ngh pr create\nEOF\necho done";
  assert.deepEqual(splitCommands(command), [
    ["cat", ">", "f"],
    ["echo", "done"],
  ]);
  allowed("git commit -F - <<-EOF\n\tgh pr ready\n\tEOF\n");
  denied("cat <<EOF\nx\nEOF\ngh pr ready");
});

test("denies gh pr create without a draft flag", () => {
  denied("gh pr create --title x");
  denied("cd x && gh pr create --fill");
  denied("rtk gh pr create");
  denied("GH_TOKEN=a rtk proxy gh pr create");
  denied("env FOO=1 command gh -R a/b pr create");
  allowed("gh pr create --draft");
  allowed("gh pr create --title x -d");
  allowed("rtk gh pr create --draft --fill");
});

test("denies gh pr ready except with --undo", () => {
  denied("gh pr ready");
  denied("gh pr ready 12 --repo a/b");
  allowed("gh pr ready --undo");
});

test("denies a ready pull request opened with gh api", () => {
  denied("gh api repos/a/b/pulls -f title=x -f head=h -f base=main");
  denied("gh api /repos/a/b/pulls -X POST");
  denied("gh api --method=POST repos/a/b/pulls?x=1");
  denied("gh api repos/a/b/pulls -F draft=false -f title=x");
  denied("gh api repos/a/b/pulls --input body.json");
  allowed("gh api repos/a/b/pulls -f title=x -F draft=true");
  allowed("gh api repos/a/b/pulls");
  allowed("gh api repos/a/b/pulls -X GET -f state=open");
  allowed("gh api repos/a/b/pulls/12");
  allowed("gh api repos/a/b/pulls/12/comments -f body=x");
});

test("denies the GraphQL mutation that marks a pull request ready", () => {
  denied(
    `gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {pullRequestId: "x"}) { clientMutationId } }'`,
  );
  allowed("gh api graphql -f query='query { viewer { login } }'");
});

test("denies git push with --no-verify only", () => {
  denied("git push --no-verify");
  denied("git -C x push origin HEAD --no-verify");
  allowed("git push -n origin HEAD");
  allowed("git push origin HEAD");
  allowed("git commit --no-verify -m x");
});

test("ignores text inside quotes", () => {
  allowed(`git commit -m "Explain gh pr create and gh pr ready"`);
  allowed(`echo 'git push --no-verify'`);
  allowed(`grep "gh pr create" docs.md`);
});

function run(input: string) {
  return execFileSync("pnpm", ["exec", "node", hookPath, "claude"], {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

test("prints a deny answer, and nothing for bad input", () => {
  const answer = JSON.parse(
    run(JSON.stringify({ tool_input: { command: "gh pr create" } })),
  );
  assert.equal(answer.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(answer.hookSpecificOutput.permissionDecision, "deny");
  assert.match(answer.hookSpecificOutput.permissionDecisionReason, /--draft/);
  assert.equal(run(""), "");
  assert.equal(run("not json"), "");
  assert.equal(run(JSON.stringify({ tool_input: { command: "ls" } })), "");
});
