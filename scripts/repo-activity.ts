// Sends a Slack message when a pull request opens, reopens, merges or
// closes, or when a release is published.
// `.github/workflows/repo-activity.yml` runs it on these events.
//
//   node scripts/repo-activity.ts
//
// Inputs come from the environment:
//   GITHUB_EVENT_NAME                 `pull_request_target` or `release`
//   GITHUB_EVENT_PATH                 the event payload
//   SLACK_REPO_ACTIVITY_WEBHOOK_URL   a Slack incoming webhook; without it no message
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sendSlackWebhook } from "./slack-webhook.ts";

type Actor = { login: string; html_url: string };
type Repository = { full_name: string; html_url: string };

export type PullRequestEvent = {
  action: string;
  pull_request: {
    number: number;
    title: string;
    html_url: string;
    draft?: boolean;
    merged?: boolean;
    head: { label: string };
    base: { ref: string };
    additions?: number;
    deletions?: number;
    changed_files?: number;
  };
  repository: Repository;
  sender: Actor;
};

export type ReleaseEvent = {
  action: string;
  release: { tag_name: string; name: string | null; html_url: string };
  repository: Repository;
  sender: Actor;
};

const SECRET_NAME = "SLACK_REPO_ACTIVITY_WEBHOOK_URL";
const MAX_TITLE_LENGTH = 200;
const PULL_REQUEST_ACTIONS = new Set(["opened", "reopened", "closed"]);

// Slack reads `&`, `<` and `>` as control characters in mrkdwn text.
function escapeMrkdwn(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function link(url: string, text: string): string {
  return `<${url}|${escapeMrkdwn(text)}>`;
}

function shortTitle(
  title: string | null | undefined,
  fallback: string,
): string {
  const line = title?.split("\n")[0]?.trim();
  if (!line) {
    return fallback;
  }
  return line.length > MAX_TITLE_LENGTH
    ? `${line.slice(0, MAX_TITLE_LENGTH - 1)}…`
    : line;
}

function plainText(text: string) {
  return { type: "plain_text", text, emoji: false };
}

function diffStats(pr: PullRequestEvent["pull_request"]): string | undefined {
  const { additions, deletions, changed_files: files } = pr;
  if (
    typeof additions !== "number" ||
    typeof deletions !== "number" ||
    typeof files !== "number"
  ) {
    return undefined;
  }
  return `+${additions} −${deletions} · ${files} ${files === 1 ? "file" : "files"}`;
}

/**
 * Titles, branch names and tags come from whoever opened the pull request
 * or made the release. They go in `plain_text` objects, where Slack does not
 * read mentions such as `<!channel>`, or in escaped link text. The message
 * turns off unfurls, so no link in it shows a preview.
 */
export function buildRepoActivity({
  eventName,
  event,
}: {
  eventName: string | undefined;
  event: PullRequestEvent | ReleaseEvent;
}): { skipReason: string } | { message: object } {
  const repoLink = link(event.repository.html_url, event.repository.full_name);
  const actorLink = link(event.sender.html_url, event.sender.login);
  const repoName = escapeMrkdwn(event.repository.full_name);
  let summary: string;
  let headline: string;
  let title: string;
  let details: string | undefined;

  if (eventName === "pull_request_target" && "pull_request" in event) {
    const pr = event.pull_request;
    if (!PULL_REQUEST_ACTIONS.has(event.action)) {
      return { skipReason: `The pull request action is ${event.action}.` };
    }
    const merged = event.action === "closed" && pr.merged === true;
    const verb = merged ? "merged" : event.action;
    const emoji = merged
      ? ":large_purple_circle:"
      : event.action === "closed"
        ? ":red_circle:"
        : ":large_green_circle:";
    const draft = event.action === "opened" && pr.draft ? " (draft)" : "";
    summary = `Pull request #${pr.number} ${verb} in ${repoName}`;
    headline = `${emoji} *Pull request ${link(pr.html_url, `#${pr.number}`)} ${verb}${draft}* in ${repoLink} by ${actorLink}`;
    title = shortTitle(pr.title, "(no title)");
    details =
      event.action === "opened"
        ? `${pr.head.label} → ${pr.base.ref}`
        : merged
          ? diffStats(pr)
          : undefined;
  } else if (eventName === "release" && "release" in event) {
    const release = event.release;
    if (event.action !== "published") {
      return { skipReason: `The release action is ${event.action}.` };
    }
    summary = `Release ${escapeMrkdwn(release.tag_name)} published in ${repoName}`;
    headline = `:rocket: *Release ${link(release.html_url, release.tag_name)} published* in ${repoLink} by ${actorLink}`;
    title = shortTitle(release.name, release.tag_name);
  } else {
    return { skipReason: `The event is ${eventName ?? "unknown"}.` };
  }

  return {
    message: {
      text: summary,
      unfurl_links: false,
      unfurl_media: false,
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: headline } },
        { type: "section", text: plainText(title) },
        ...(details
          ? [{ type: "context", elements: [plainText(details)] }]
          : []),
      ],
    },
  };
}

async function main(): Promise<void> {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    throw new Error("Set GITHUB_EVENT_PATH.");
  }
  const event = JSON.parse(readFileSync(eventPath, "utf8")) as
    PullRequestEvent | ReleaseEvent;
  const activity = buildRepoActivity({
    eventName: process.env.GITHUB_EVENT_NAME,
    event,
  });
  if ("skipReason" in activity) {
    console.log(`${activity.skipReason} No Slack message.`);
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
    message: activity.message,
  });
  if (result.ok) {
    console.log(result.line);
    return;
  }
  console.log(`::error title=Repository activity::${result.line}`);
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await main();
}
