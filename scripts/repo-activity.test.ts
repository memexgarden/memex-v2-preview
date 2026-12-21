import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildRepoActivity,
  type PullRequestEvent,
  type ReleaseEvent,
} from "./repo-activity.ts";

const SCRIPT = fileURLToPath(new URL("repo-activity.ts", import.meta.url));
const HOSTILE = "Ping <!channel> & <@U123> *bold*";

type Message = {
  text: string;
  unfurl_links: boolean;
  unfurl_media: boolean;
  blocks: {
    type: string;
    text?: { type: string; text: string };
    elements?: { type: string; text: string }[];
  }[];
};

const shared = {
  repository: {
    full_name: "acme/app",
    html_url: "https://github.com/acme/app",
  },
  sender: { login: "ada", html_url: "https://github.com/ada" },
};

function pullRequest(
  action: string,
  pr: Partial<PullRequestEvent["pull_request"]> = {},
): PullRequestEvent {
  return {
    ...shared,
    action,
    pull_request: {
      number: 12,
      title: `${HOSTILE}\nsecond line`,
      html_url: "https://github.com/acme/app/pull/12",
      draft: false,
      merged: false,
      head: { label: "fork:feature/<!here>" },
      base: { ref: "main" },
      additions: 10,
      deletions: 2,
      changed_files: 3,
      body: "Description text that must not appear",
      ...pr,
    } as PullRequestEvent["pull_request"],
  };
}

function release(action: string, name: string | null = HOSTILE): ReleaseEvent {
  return {
    ...shared,
    action,
    release: {
      tag_name: "v1.0<&>",
      name,
      html_url: "https://github.com/acme/app/releases/tag/v1.0",
      body: "Release notes that must not appear",
    } as ReleaseEvent["release"],
  };
}

function build(
  eventName: string | undefined,
  event: PullRequestEvent | ReleaseEvent,
): Message {
  const activity = buildRepoActivity({ eventName, event });
  assert.ok("message" in activity, JSON.stringify(activity));
  return activity.message as Message;
}

function mrkdwnTexts(message: Message): string[] {
  return message.blocks
    .filter((block) => block.text?.type === "mrkdwn")
    .map((block) => block.text?.text ?? "");
}

function runScript(
  t: TestContext,
  {
    eventName,
    event,
    env,
  }: {
    eventName: string;
    event: PullRequestEvent | ReleaseEvent;
    env: Record<string, string>;
  },
) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "repo-activity-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const eventPath = path.join(dir, "event.json");
  writeFileSync(eventPath, JSON.stringify(event));
  const result = spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GITHUB_EVENT_NAME: eventName,
      GITHUB_EVENT_PATH: eventPath,
      ...env,
    },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

test("skips other events and actions", () => {
  for (const [eventName, event, reason] of [
    [
      "pull_request_target",
      pullRequest("synchronize"),
      /action is synchronize/,
    ],
    ["pull_request_target", pullRequest("edited"), /action is edited/],
    ["release", release("created"), /action is created/],
    ["release", release("prereleased"), /action is prereleased/],
    ["pull_request", pullRequest("opened"), /event is pull_request/],
    ["push", release("published"), /event is push/],
    [undefined, pullRequest("opened"), /event is unknown/],
  ] as const) {
    const activity = buildRepoActivity({ eventName, event });
    assert.ok("skipReason" in activity);
    assert.match(activity.skipReason, reason);
  }
});

test("an opened pull request links the number and actor and shows the branches", () => {
  const message = build("pull_request_target", pullRequest("opened"));

  assert.equal(message.text, "Pull request #12 opened in acme/app");
  assert.equal(message.unfurl_links, false);
  assert.equal(message.unfurl_media, false);
  assert.deepEqual(mrkdwnTexts(message), [
    ":large_green_circle: *Pull request <https://github.com/acme/app/pull/12|#12> opened* in <https://github.com/acme/app|acme/app> by <https://github.com/ada|ada>",
  ]);
  assert.deepEqual(message.blocks[1]?.text, {
    type: "plain_text",
    text: HOSTILE,
    emoji: false,
  });
  assert.deepEqual(message.blocks[2], {
    type: "context",
    elements: [
      { type: "plain_text", text: "fork:feature/<!here> → main", emoji: false },
    ],
  });
  assert.doesNotMatch(JSON.stringify(message), /Description text|second line/);
});

test("an opened draft pull request carries the draft label", () => {
  const [headline] = mrkdwnTexts(
    build("pull_request_target", pullRequest("opened", { draft: true })),
  );
  assert.match(headline ?? "", /opened \(draft\)\*/);

  const [reopened] = mrkdwnTexts(
    build("pull_request_target", pullRequest("reopened", { draft: true })),
  );
  assert.match(reopened ?? "", /#12> reopened\* in/);
});

test("a closed pull request reports exactly one of merged or closed", () => {
  const merged = build(
    "pull_request_target",
    pullRequest("closed", { merged: true }),
  );
  assert.equal(merged.text, "Pull request #12 merged in acme/app");
  assert.equal(mrkdwnTexts(merged).length, 1);
  assert.match(
    mrkdwnTexts(merged)[0] ?? "",
    /^:large_purple_circle: .*#12> merged\*/,
  );
  assert.doesNotMatch(JSON.stringify(merged), /closed/);
  assert.deepEqual(merged.blocks[2]?.elements, [
    { type: "plain_text", text: "+10 −2 · 3 files", emoji: false },
  ]);

  const closed = build("pull_request_target", pullRequest("closed"));
  assert.equal(closed.text, "Pull request #12 closed in acme/app");
  assert.match(mrkdwnTexts(closed)[0] ?? "", /^:red_circle: .*#12> closed\*/);
  assert.doesNotMatch(JSON.stringify(closed), /merged|fork:|\+10/);
  assert.equal(closed.blocks.length, 2);
});

test("a merged pull request without diff stats has no stats line", () => {
  const event = pullRequest("closed", { merged: true });
  delete event.pull_request.additions;
  delete event.pull_request.changed_files;
  const merged = build("pull_request_target", event);
  assert.equal(merged.blocks.length, 2);
  const oneFile = build(
    "pull_request_target",
    pullRequest("closed", { merged: true, changed_files: 1 }),
  );
  assert.match(JSON.stringify(oneFile), /· 1 file"/);
});

test("a published release links the escaped tag and puts the name in plain text", () => {
  const message = build("release", release("published"));

  assert.equal(message.text, "Release v1.0&lt;&amp;&gt; published in acme/app");
  assert.deepEqual(mrkdwnTexts(message), [
    ":rocket: *Release <https://github.com/acme/app/releases/tag/v1.0|v1.0&lt;&amp;&gt;> published* in <https://github.com/acme/app|acme/app> by <https://github.com/ada|ada>",
  ]);
  assert.deepEqual(message.blocks[1]?.text, {
    type: "plain_text",
    text: HOSTILE,
    emoji: false,
  });
  assert.equal(message.blocks.length, 2);
  assert.doesNotMatch(JSON.stringify(message), /Release notes/);

  const unnamed = build("release", release("published", null));
  assert.equal(unnamed.blocks[1]?.text?.text, "v1.0<&>");
});

test("escapes untrusted text in every mrkdwn field and cuts long titles", () => {
  const event = pullRequest("opened", { title: "x".repeat(300) });
  event.sender = { login: "<!channel>", html_url: "https://github.com/x" };
  event.repository = {
    full_name: "acme/<@U1>",
    html_url: "https://github.com/acme/app",
  };
  const message = build("pull_request_target", event);

  for (const text of [...mrkdwnTexts(message), message.text]) {
    assert.doesNotMatch(text, /<!channel>|<@U1>/);
  }
  const title = message.blocks[1]?.text?.text ?? "";
  assert.equal(title.length, 200);
  assert.ok(title.endsWith("…"));
});

test("sends nothing and passes without a webhook, or for an event it skips", (t) => {
  const noSecret = runScript(t, {
    eventName: "pull_request_target",
    event: pullRequest("opened"),
    env: {},
  });
  assert.equal(noSecret.status, 0, noSecret.output);
  assert.match(noSecret.output, /SLACK_REPO_ACTIVITY_WEBHOOK_URL is not set/);

  const skipped = runScript(t, {
    eventName: "release",
    event: release("created"),
    env: {
      SLACK_REPO_ACTIVITY_WEBHOOK_URL:
        "https://127.0.0.1:9/services/T0/B0/hidden-key",
    },
  });
  assert.equal(skipped.status, 0, skipped.output);
  assert.match(skipped.output, /action is created\. No Slack message/);
});

test("fails the step when the message cannot be sent, and never prints the URL", (t) => {
  for (const [webhook, line] of [
    ["http://hooks.example.test/services/T0/B0/hidden-key", /must use https/],
    ["not a url hidden-key", /is not a valid URL/],
    // Port 9 refuses the connection, so no request leaves the machine.
    ["https://127.0.0.1:9/services/T0/B0/hidden-key", /could not be sent/],
  ] as const) {
    const result = runScript(t, {
      eventName: "release",
      event: release("published"),
      env: { SLACK_REPO_ACTIVITY_WEBHOOK_URL: webhook },
    });

    assert.equal(result.status, 1, result.output);
    assert.match(result.output, line);
    assert.doesNotMatch(result.output, /hidden-key/);
  }
});
