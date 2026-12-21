/* oxlint-disable no-console -- The result of a check goes to the terminal. */
// Runs the secret check of the template on each commit that the branch adds.
// `pnpm run check` and CI run it:
//
//   node scripts/checks/check-secrets.ts [--base <ref>]
//
// The template's `scripts/check-staged-secrets.ts --branch` passes without a
// word when it finds no `origin/main` or `main`, so a branch could pass unread.
// This script finds the base as `publication-base.ts` says, fails without one,
// and gives the merge base to the template's check as the publication base.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { BaseError, findBase, mergeBase } from "./publication-base.ts";

const SCANNER = fileURLToPath(
  new URL("../check-staged-secrets.ts", import.meta.url),
);

function main(): number {
  const { values } = parseArgs({ options: { base: { type: "string" } } });
  const repo = process.cwd();
  let base: ReturnType<typeof findBase>;
  try {
    base = findBase(repo, process.env, values.base);
  } catch (error) {
    if (error instanceof BaseError) {
      console.error(`Secret check: ${error.message}`);
      return 1;
    }
    throw error;
  }
  const commit = mergeBase(repo, base.commit);
  if (!commit) {
    console.error(
      `Secret check: HEAD has no commit in common with ${base.from}, so the check cannot find the commits of the branch.`,
    );
    return 1;
  }
  console.log(
    `Secret check: reads the commits after ${base.from} (${commit.slice(0, 12)}).`,
  );
  const result = spawnSync(process.execPath, [SCANNER, "--branch"], {
    cwd: repo,
    stdio: "inherit",
    env: {
      ...process.env,
      PROJECT_PUBLISH_ROOT: repo,
      PROJECT_PUBLISH_BASE: commit,
    },
  });
  return result.status ?? 1;
}

process.exitCode = main();
