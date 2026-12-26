// Prints how long each slow test file took in CI, for weighted-sequencer.ts:
//
//   gh run view <id> --log | node scripts/ci/record-test-weights.mjs > weights.json
//   mv weights.json scripts/ci/test-weights.json
//
// Use a run in which every app test ran and passed.
import { text } from "node:stream/consumers";
import { stripVTControlCharacters } from "node:util";

const SLOW_SECONDS = 8;
const FOLDERS = {
  app: "client",
  backend: "server",
  provider: "server/services/railway/provider-runtime",
};
const FILE_RESULT =
  /✓\s+\|?(app|backend|provider)\|?\s+(\S+\.test\.tsx?) \(\d+ tests?[^)]*\)\s*(\d+)\s*ms/g;

const weights = {};
const log = stripVTControlCharacters(await text(process.stdin));
for (const [, project, file, ms] of log.matchAll(FILE_RESULT)) {
  const seconds = Math.round(Number(ms) / 1000);
  if (seconds >= SLOW_SECONDS) weights[`${FOLDERS[project]}/${file}`] = seconds;
}
if (Object.keys(weights).length === 0) {
  throw new Error("The log on stdin has no slow test file.");
}
const sorted = Object.fromEntries(
  Object.entries(weights).sort(([left], [right]) => (left < right ? -1 : 1)),
);
process.stdout.write(`${JSON.stringify(sorted, null, 2)}\n`);
