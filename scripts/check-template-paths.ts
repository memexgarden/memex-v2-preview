import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { matchesPath, PATHS_FILE, VERSION_FILE } from "./template-files.ts";

const GROUPS = [
  "templateOwned",
  "templateOnly",
  "example",
  "withExample",
  "projectOwned",
  "personOnly",
] as const;

export function checkTemplatePaths(root: string): void {
  const lists = JSON.parse(
    readFileSync(path.join(root, PATHS_FILE), "utf8"),
  ) as Record<string, unknown>;
  for (const [group, entries] of Object.entries(lists)) {
    if (
      !GROUPS.includes(group as (typeof GROUPS)[number]) ||
      !Array.isArray(entries) ||
      !entries.every(
        (entry) =>
          typeof entry === "string" &&
          entry !== "" &&
          !path.isAbsolute(entry) &&
          !entry.includes("\\") &&
          !entry.split("/").includes("..") &&
          path.posix.normalize(entry) === entry,
      )
    ) {
      throw new Error(`Invalid template file declaration: ${group}.`);
    }
  }
  if (existsSync(path.join(root, VERSION_FILE))) {
    return;
  }
  const tracked = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
  const errors: string[] = [];
  for (const file of tracked) {
    const groups = Object.entries(lists)
      .filter(([, entries]) =>
        (entries as string[]).some((entry) => matchesPath({ entry, file })),
      )
      .map(([group]) => group);
    if (groups.length > 1) {
      errors.push(`${file}: declared in ${groups.join(", ")}`);
    }
  }
  if (errors.length) {
    throw new Error(
      `Template paths must have at most one declaration:\n${errors.join("\n")}`,
    );
  }
}

if (
  process.argv[1] &&
  // Real paths on both sides: on macOS, /var is a link to /private/var, and
  // Node gives the module its real path.
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  checkTemplatePaths(fileURLToPath(new URL("..", import.meta.url)));
  console.log("Checked the template file declaration.");
}
