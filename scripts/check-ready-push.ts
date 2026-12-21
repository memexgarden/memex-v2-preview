// Git runs this as the pre-push hook. A plain push to a branch with a ready
// pull request starts the agent review on GitHub, and it posts no sign-off of
// the local review. `pnpm run pr:push` does both in the right order, so the
// hook stops the plain push. A failed check never stops a push: the hook is a
// guard against mistakes, and a person must always be able to push.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface PushedRef {
  branch: string;
}

export interface PullInfo {
  number: number;
  draft: boolean;
}

export type Decision =
  { allow: true; warning?: string } | { allow: false; message: string };

const ZERO_SHA = /^0+$/;

export function parsePushedBranches(stdin: string): PushedRef[] {
  const refs: PushedRef[] = [];
  for (const line of stdin.split("\n")) {
    const [, localSha, remoteRef] = line.trim().split(/\s+/);
    if (!localSha || !remoteRef || ZERO_SHA.test(localSha)) {
      continue;
    }
    if (remoteRef.startsWith("refs/heads/")) {
      refs.push({ branch: remoteRef.slice("refs/heads/".length) });
    }
  }
  return refs;
}

export function parseGitHubRemote(
  url: string,
): { owner: string; repo: string } | undefined {
  const match = url
    .trim()
    .match(
      /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/(?:[^/@]+@)?github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/,
    );
  return match ? { owner: match[1]!, repo: match[2]! } : undefined;
}

export function decidePush({
  env,
  stdin,
  remoteUrl,
  readPulls,
}: {
  env: Record<string, string | undefined>;
  stdin: string;
  remoteUrl: string;
  readPulls: (options: {
    owner: string;
    repo: string;
    branch: string;
  }) => PullInfo[];
}): Decision {
  if (env.PR_READY_PUSH === "1") {
    return { allow: true };
  }
  const remote = parseGitHubRemote(remoteUrl);
  if (!remote) {
    return { allow: true };
  }
  for (const { branch } of parsePushedBranches(stdin)) {
    let pulls: PullInfo[];
    try {
      pulls = readPulls({ ...remote, branch });
    } catch {
      return {
        allow: true,
        warning: `Could not check if ${branch} has a ready pull request, so the push goes on.`,
      };
    }
    const ready = pulls.find((pull) => !pull.draft);
    if (ready) {
      return {
        allow: false,
        message: `${branch} has a ready pull request (#${ready.number}). A push to it starts the agent review on GitHub, and a plain git push posts no sign-off of the local review. Push with \`pnpm run pr:push\`.`,
      };
    }
  }
  return { allow: true };
}

export function readPullsWithGh({
  owner,
  repo,
  branch,
}: {
  owner: string;
  repo: string;
  branch: string;
}): PullInfo[] {
  const output = execFileSync(
    "gh",
    [
      "api",
      `repos/${owner}/${repo}/pulls?head=${encodeURIComponent(`${owner}:${branch}`)}&state=open`,
    ],
    { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "ignore"] },
  );
  const parsed: unknown = JSON.parse(output);
  if (!Array.isArray(parsed)) {
    throw new Error("Unexpected answer.");
  }
  return parsed.map((pull: { number: number; draft?: boolean }) => ({
    number: pull.number,
    draft: pull.draft === true,
  }));
}

function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const decision = decidePush({
    env: process.env,
    stdin: readStdin(),
    remoteUrl: process.argv[3] ?? "",
    readPulls: readPullsWithGh,
  });
  if (decision.allow && decision.warning) {
    console.error(decision.warning);
  } else if (!decision.allow) {
    console.error(decision.message);
    process.exitCode = 1;
  }
}
