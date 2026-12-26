import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

export const programCachePath = ".cache/native-backend/programs";

/** The checkout that all worktrees of this repository belong to. */
export function primaryCheckout(repoRoot) {
  return execFileSync("git", ["worktree", "list", "--porcelain", "-z"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\0")[0]
    .slice("worktree ".length);
}

export function primaryCheckoutBuildCache(repoRoot) {
  try {
    const primary = primaryCheckout(repoRoot);
    if (realpathSync(primary) === realpathSync(repoRoot)) return null;
    return path.join(primary, ".cache/e2e/_build");
  } catch {
    // A checkout without worktree metadata can still build locally.
    return null;
  }
}

/**
 * The primary checkout's launcher programs (1.2 GB), for a worktree that has
 * none. Each version has its own folder, so checkouts can share them.
 */
export function primaryCheckoutProgramCache(repoRoot) {
  if (existsSync(path.join(repoRoot, programCachePath))) return null;
  try {
    const candidate = path.join(primaryCheckout(repoRoot), programCachePath);
    return existsSync(candidate) ? candidate : null;
  } catch {
    // Ignore worktree lookup errors.
    return null;
  }
}
