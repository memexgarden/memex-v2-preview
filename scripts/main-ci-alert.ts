// Sends a Slack message when CI fails on a push to the default branch.
// `.github/workflows/main-ci-alert.yml` runs it after each CI run.
//
//   node scripts/main-ci-alert.ts
//
// Inputs come from the environment:
//   GITHUB_EVENT_PATH     the `workflow_run` event of the finished CI run
//   MAIN_CI_WEBHOOK_URL   a Slack incoming webhook; without it no message
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sendSlackWebhook } from "./slack-webhook.ts";

export type WorkflowRunEvent = {
  workflow_run: {
    name: string;
    event: string;
    conclusion: string | null;
    head_branch: string | null;
    head_sha: string;
    html_url: string;
    run_attempt: number;
    head_commit: { message: string; author: { name: string } | null } | null;
  };
  repository: { full_name: string; html_url: string; default_branch: string };
};

const SECRET_NAME = "MAIN_CI_WEBHOOK_URL";
const MAX_TITLE_LENGTH = 200;

// Slack reads `&`, `<` and `>` as control characters in mrkdwn text.
function escapeMrkdwn(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function commitTitle(message: string | undefined): string {
  const title = message?.split("\n")[0]?.trim();
  if (!title) {
    return "(no commit message)";
  }
  return title.length > MAX_TITLE_LENGTH
    ? `${title.slice(0, MAX_TITLE_LENGTH - 1)}…`
    : title;
}

/**
 * The commit title and author come from whoever wrote the commit. They go in
 * `plain_text` objects only, because Slack does not read mentions such as
 * `<!channel>` there.
 */
export function buildMainCiAlert(
  event: WorkflowRunEvent,
): { skipReason: string } | { message: object } {
  const run = event.workflow_run;
  const repo = event.repository;
  if (run.event !== "push") {
    return { skipReason: `The run came from a ${run.event} event.` };
  }
  if (run.conclusion !== "failure") {
    return { skipReason: `The run ended with ${run.conclusion}.` };
  }
  if (run.head_branch !== repo.default_branch) {
    return {
      skipReason: `The run is not on the default branch ${repo.default_branch}.`,
    };
  }
  const branch = escapeMrkdwn(repo.default_branch);
  const repoName = escapeMrkdwn(repo.full_name);
  const workflow = escapeMrkdwn(run.name);
  const author = run.head_commit?.author?.name || "unknown author";
  const details = `${run.head_sha.slice(0, 7)} by ${author} · attempt ${run.run_attempt}`;
  return {
    message: {
      text: `${workflow} failed on ${branch} in ${repoName}`,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `:red_circle: *${workflow} failed on \`${branch}\` in <${repo.html_url}|${repoName}>*`,
          },
        },
        {
          type: "section",
          text: {
            type: "plain_text",
            text: commitTitle(run.head_commit?.message),
            emoji: false,
          },
        },
        {
          type: "context",
          elements: [{ type: "plain_text", text: details, emoji: false }],
        },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Open the run" },
              url: run.html_url,
            },
            {
              type: "button",
              text: { type: "plain_text", text: "Open the commit" },
              url: `${repo.html_url}/commit/${run.head_sha}`,
            },
          ],
        },
      ],
    },
  };
}

async function main(): Promise<void> {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    throw new Error("Set GITHUB_EVENT_PATH.");
  }
  const event = JSON.parse(readFileSync(eventPath, "utf8")) as WorkflowRunEvent;
  const alert = buildMainCiAlert(event);
  if ("skipReason" in alert) {
    console.log(`${alert.skipReason} No Slack message.`);
    return;
  }
  const webhookUrl = process.env[SECRET_NAME]?.trim();
  if (!webhookUrl) {
    console.log(`${SECRET_NAME} is not set, so no Slack message.`);
    return;
  }
  const result = await sendSlackWebhook({
    webhookUrl,
    secretName: SECRET_NAME,
    message: alert.message,
  });
  if (result.ok) {
    console.log(result.line);
    return;
  }
  console.log(`::error title=Main CI alert::${result.line}`);
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await main();
}
