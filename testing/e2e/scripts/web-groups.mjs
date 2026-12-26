// The web scenarios of the full suite, in groups that each have a test backend.
// `run-full.mjs` runs them on one computer. `scripts/ci/run-black-box.mjs` runs
// one group in one GitHub job.
import { readdirSync } from "node:fs";

/** `ns` is the name of the group and of its namespace in a local run. */
export const webGroups = [
  {
    ns: "content",
    workers: 2,
    folders:
      "save-outbox facebook instagram kindle-import mobile-bottom-sheet obsidian twitter",
  },
  {
    ns: "library",
    workers: 2,
    folders: "content-viewer dashboard search views",
  },
  {
    ns: "harness",
    workers: 2,
    folders:
      "auth entitlements help onboarding self-hosting ui-theme user-data-migration user-profile annotations editor settings sharing tag-picker",
  },
  {
    ns: "ai",
    workers: 1,
    folders: "agent-chat ai-runtime auto-tagging prompt-templates",
  },
];

/** The scenario folders that no group has. The extension has its own run. */
export function foldersWithoutGroup() {
  const assigned = new Set(webGroups.flatMap((g) => g.folders.split(" ")));
  return readdirSync(new URL("../scenarios", import.meta.url)).filter(
    (name) => name !== "extension" && !assigned.has(name),
  );
}
