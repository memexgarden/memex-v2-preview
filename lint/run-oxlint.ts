// The one lint policy of every project: a warning fails the run, as an error
// does. A project that runs lint its own way, such as on a list of changed
// files or through a shared runner, calls this script in place of oxlint and
// keeps the same policy.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { resolveLocalWorkers, withDevSlot } from "../scripts/dev-slot.ts";

const oxlint = path.join(import.meta.dirname, "../node_modules/.bin/oxlint");
const forwardedArgs = process.argv.slice(2);
const hasExplicitThreads = forwardedArgs.some(
  (arg) => arg === "--threads" || arg.startsWith("--threads="),
);
const localWorkers = resolveLocalWorkers();
const threadArgs =
  !hasExplicitThreads && localWorkers !== undefined
    ? [`--threads=${localWorkers}`]
    : [];

const exitCode = await withDevSlot(
  "heavy",
  () => {
    const result = spawnSync(
      oxlint,
      ["--deny-warnings", ...threadArgs, ...forwardedArgs],
      { stdio: "inherit" },
    );
    if (result.error) {
      console.error(result.error.message);
      return 1;
    }
    return result.status ?? 1;
  },
  { command: `oxlint ${forwardedArgs.join(" ")}` },
);
process.exit(exitCode);
