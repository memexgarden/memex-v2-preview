import { execFileSync } from "node:child_process";
import {
  changedInputs,
  loadProject,
} from "../../testing/performance/project.mjs";

// The template's automatic mode resolves origin/HEAD. Select the same
// inputs against the actual publication base when one was supplied.
const base = process.env.MEMEX_PUBLISH_BASE;
const project = base && (await loadProject());
if (
  !base ||
  (project?.automatic.local && changedInputs(project, base).length)
) {
  const flags = base ? ["--fresh"] : [];
  execFileSync(
    process.execPath,
    [
      "scripts/dev-slot.ts",
      "bench",
      "--",
      process.execPath,
      "testing/performance/check.mjs",
      ...flags,
    ],
    { stdio: "inherit" },
  );
}
