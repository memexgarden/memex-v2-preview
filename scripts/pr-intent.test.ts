import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pullRequestIntent } from "./pr-intent.ts";

test("the check reads the PR body as data and rejects the unchanged template", async (context) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "pr-intent-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const event = path.join(folder, "event.json");
  const template = await readFile(
    new URL("../.github/pull_request_template.md", import.meta.url),
    "utf8",
  );
  const check = async (body: string) => {
    await writeFile(event, JSON.stringify({ pull_request: { body } }));
    return spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, "pr-intent.ts")],
      {
        env: { ...process.env, GITHUB_EVENT_PATH: event },
        encoding: "utf8",
      },
    );
  };
  const empty = await check(template);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /## Intent/);
  const filled = await check(
    template.replace("## Intent", "## Intent\nSearch saved pages offline."),
  );
  assert.equal(filled.status, 0, filled.stderr);
});

test("the example of the template does not count, and text below it does", async () => {
  const template = await readFile(
    new URL("../.github/pull_request_template.md", import.meta.url),
    "utf8",
  );
  assert.equal(pullRequestIntent(template), "");
  assert.equal(
    pullRequestIntent(
      template.replace(
        "\n## Changes",
        "\nSearch saved pages offline.\n\n## Changes",
      ),
    ),
    "Search saved pages offline.",
  );
});

test("only text in the intent section counts", () => {
  for (const body of [
    null,
    "Other text",
    "## Intent\n\n## Changes\nSomething",
    "## Intent\n<!-- a\ncomment -->\n### Tests\nPassed",
    "```md\n## Intent\nAn example\n```",
    "## Intent\n~~~\nexample\n~~~",
  ]) {
    assert.equal(pullRequestIntent(body), "");
  }
  assert.equal(
    pullRequestIntent(
      "Summary\r\n## intent\r\nSearch saved\r\npages offline.\r\n## Checks\r\nPassed",
    ),
    "Search saved pages offline.",
  );
});

test("a project can state several outcomes under one intent heading", () => {
  assert.equal(
    pullRequestIntent(
      "## Intent\n\n- Search saved pages offline.\n- Show each result once.\n\n## Checks\nPassed",
    ),
    "- Search saved pages offline. - Show each result once.",
  );
});

test("a project can turn the check off before a runner starts", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/pr-intent.yml", import.meta.url),
    "utf8",
  );
  const condition = /\n {4}if: >-\n((?: {6}.+\n)+)/.exec(workflow)?.[1];
  assert.ok(condition, "the intent job has no condition");
  assert.match(condition, /^ {6}vars\.PR_INTENT != 'off' &&$/m);
  assert.match(condition, /draft == false/);
  assert.match(condition, /'renovate\[bot\]'/);
  assert.match(condition, /'dependabot\[bot\]'/);
  // A pull request from a fork must not run its own copy of the script.
  assert.match(
    workflow,
    /^ {2}pull_request_target:\n {4}types: \[.*\bedited\b.*\]$/m,
  );
});
