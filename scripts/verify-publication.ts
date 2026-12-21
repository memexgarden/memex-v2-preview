/* oxlint-disable no-console -- This command reports local publication checks. */
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync, readFileSync } from "node:fs";
import { localCiCommands } from "./pr-ready-checks.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 << 20,
  }).trimEnd();

function verify() {
  const [ref, ...extra] = process.argv.slice(2);
  if (!ref || extra.length) {
    throw new Error("Usage: pnpm run publish:verify <base-ref>");
  }
  const resolveBase = () =>
    git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`);
  const base = resolveBase();
  const head = git("rev-parse", "HEAD");
  if (head === base || git("merge-base", base, head) !== base) {
    throw new Error(
      "Integrate the destination base and commit the change first.",
    );
  }
  const assertCurrent = () => {
    if (
      git("status", "--porcelain") ||
      git("rev-parse", "HEAD") !== head ||
      resolveBase() !== base
    ) {
      throw new Error(
        "Verification needs a clean worktree and unchanged base and head.",
      );
    }
  };
  assertCurrent();
  const evidence = git(
    "rev-parse",
    "--git-path",
    `publish-${base}-${head}.json`,
  );
  rmSync(evidence, { force: true });
  const changedFiles = git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    base,
    head,
  )
    .split("\0")
    .filter(Boolean);
  if (!changedFiles.length) {
    throw new Error("No changes to publish.");
  }
  const commands = localCiCommands({ root: process.cwd(), changedFiles });

  for (const args of commands) {
    console.log("pnpm", ...args);
    execFileSync("pnpm", args, {
      stdio: "inherit",
      env: {
        ...process.env,
        PROJECT_PUBLISH_BASE: base,
        PROJECT_PUBLISH_ROOT: process.cwd(),
      },
    });
  }
  assertCurrent();
  const result = evidence + ".review";
  rmSync(result, { force: true });
  execFileSync(
    process.execPath,
    ["scripts/agent-review-local.ts", "--base", base],
    {
      stdio: "inherit",
      env: { ...process.env, AGENT_REVIEW_RESULT: result },
    },
  );
  const review = JSON.parse(readFileSync(result, "utf8"));
  if (review.head !== head || review.base !== base) {
    throw new Error("Review revision changed.");
  }
  assertCurrent();
  writeFileSync(
    evidence,
    JSON.stringify(
      {
        base,
        head,
        tree: git("rev-parse", "HEAD^{tree}"),
        commands,
        review,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`Local verification passed. Evidence: ${evidence}`);
}

try {
  verify();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
