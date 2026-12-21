import { readFileSync } from "node:fs";

export function pullRequestIntent(body: string | null): string {
  const lines = (body ?? "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .split(/\r?\n/);
  const intent: string[] = [];
  let inIntent = false;
  let fence = "";
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line.trim()) {
        fence = "";
      }
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    if (inIntent) {
      if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) {
        break;
      }
      if (line.trim()) {
        intent.push(line.trim());
      }
    } else if (/^ {0,3}##[ \t]+Intent\s*$/i.test(line)) {
      inIntent = true;
    }
  }
  return intent.join(" ");
}

if (import.meta.main) {
  const file = process.env.GITHUB_EVENT_PATH;
  if (!file) {
    throw new Error("GitHub did not supply the event file.");
  }
  const event = JSON.parse(readFileSync(file, "utf8"));
  if (!pullRequestIntent(event.pull_request.body)) {
    console.error(
      'Add a "## Intent" heading to the pull request description. Below it, describe the requested outcome in plain text.',
    );
    process.exitCode = 1;
  }
}
