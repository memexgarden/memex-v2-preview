// The one lint policy of every project: a warning fails the run, as an error
// does. A project that runs lint its own way, such as on a list of changed
// files or through a shared runner, calls this script in place of oxlint and
// keeps the same policy.
import { spawnSync } from "node:child_process";
import path from "node:path";

const oxlint = path.join(import.meta.dirname, "../node_modules/.bin/oxlint");
const result = spawnSync(
  oxlint,
  ["--deny-warnings", ...process.argv.slice(2)],
  { stdio: "inherit" },
);
if (result.error) {
  console.error(result.error.message);
}
process.exit(result.status ?? 1);
