/* oxlint-disable no-console */
// Guards and measures what the scheduled black box suite spends at OpenRouter.
//
//   node scripts/ci/openrouter-spend.mjs before
//   node scripts/ci/openrouter-spend.mjs after
//
// Reads the key in OPENROUTER_API_KEY and never prints it. `before` fails when
// the key has no spending limit or nothing left, and hands the use so far to
// the later job as the output `usage`. `after` reads it from USAGE_BEFORE. All
// groups use one key between the two readings, so no call counts twice. Other
// work with the same key in that time counts too.
import { appendFileSync } from "node:fs";

const RUNS_PER_MONTH = 365 / 12;
const dollars = (value) => `$${value.toFixed(2)}`;

/** @param {{ limit: number | null, limit_remaining?: number | null }} key */
export function keyProblem({ limit, limit_remaining: left }) {
  if (typeof limit !== "number") {
    return "The OpenRouter key has no spending limit. Set one before the suite runs.";
  }
  if (typeof left === "number" && left <= 0) {
    return `The OpenRouter key has used its limit of ${dollars(limit)}.`;
  }
  return undefined;
}

export function spendReport({ before, key }) {
  const spent = Math.max(0, key.usage - before);
  return [
    "### OpenRouter spend",
    "",
    `- This run: ${dollars(spent)}`,
    `- A month of daily runs at this cost, without reruns: ${dollars(spent * RUNS_PER_MONTH)}`,
    `- Limit of the key: ${dollars(key.limit)}${key.limit_reset ? ` (${key.limit_reset})` : ", which does not reset"}, ${dollars(key.limit_remaining)} left`,
    "",
  ].join("\n");
}

async function readKey() {
  const secret = process.env.OPENROUTER_API_KEY?.trim();
  if (!secret) throw new Error("OPENROUTER_API_KEY is not set.");
  const response = await fetch("https://openrouter.ai/api/v1/key", {
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`OpenRouter answered ${response.status} for the key.`);
  }
  const { data } = await response.json();
  return data;
}

const append = (name, text) => {
  if (process.env[name]) appendFileSync(process.env[name], `${text}\n`);
};

async function main(mode) {
  const key = await readKey();
  if (mode === "before") {
    const problem = keyProblem(key);
    if (problem) throw new Error(problem);
    append("GITHUB_OUTPUT", `usage=${key.usage}`);
    console.log(
      `Limit ${dollars(key.limit)} (${key.limit_reset ?? "no reset"}), ${dollars(key.limit_remaining)} left.`,
    );
    return;
  }
  const before = Number(process.env.USAGE_BEFORE || Number.NaN);
  if (Number.isNaN(before)) throw new Error("USAGE_BEFORE is not a number.");
  const report = spendReport({ before, key });
  console.log(report);
  append("GITHUB_STEP_SUMMARY", report);
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode !== "before" && mode !== "after") {
    throw new Error("Use before or after.");
  }
  await main(mode);
}
