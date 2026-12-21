import { spawnSync } from "node:child_process";

export interface GithubRepository {
  owner: string;
  name: string;
}

// Read the URL from the config, because `git remote get-url` applies
// `insteadOf` rules, which can hide the GitHub host. GitHub redirects the
// old name of a moved or renamed repository, but a `head=<owner>:<branch>`
// filter matches only the current owner. So ask GitHub for the current name.
// If GitHub does not answer, use the name in the URL, and let the next
// request report the failure.
export function githubRepository(root: string): GithubRepository | undefined {
  const url = spawnSync("git", ["config", "--get", "remote.origin.url"], {
    cwd: root,
    encoding: "utf8",
  }).stdout.trim();
  const match = url.match(
    /^(?:git@|ssh:\/\/git@|https:\/\/(?:[^@/]+@)?)github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/,
  );
  if (!match) {
    return undefined;
  }
  const result = spawnSync(
    "gh",
    ["api", "--method", "GET", `repos/${match[1]}/${match[2]}`],
    { cwd: root, encoding: "utf8" },
  );
  const [owner, name] = fullName(result) ?? [];
  return owner && name
    ? { owner, name }
    : { owner: match[1]!, name: match[2]! };
}

function fullName(result: { status: number | null; stdout: string }) {
  try {
    return result.status === 0
      ? (JSON.parse(result.stdout) as { full_name?: string }).full_name?.split(
          "/",
        )
      : undefined;
  } catch {
    return undefined;
  }
}
