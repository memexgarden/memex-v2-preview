import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { reviewRoot } from "./agent-review-constants.ts";
import type { Range } from "./agent-review-types.ts";
import {
  PATHS_FILE,
  VERSION_FILE,
  isProjectPath,
  matchesPath,
  type VersionFile,
} from "./template-files.ts";

interface PathsFile {
  templateOwned?: string[];
}

function readAt(commit: string, file: string): string | undefined {
  const shown = spawnSync("git", ["show", `${commit}:${file}`], {
    cwd: reviewRoot(),
    encoding: "utf8",
  });
  return shown.status === 0 ? shown.stdout : undefined;
}

function parseJson<Value>(text: string | undefined): Value | undefined {
  if (!text) {
    return undefined;
  }
  try {
    return JSON.parse(text) as Value;
  } catch {
    return undefined;
  }
}

export function syncedTemplateFiles({ base, head }: Range): Set<string> {
  const versionPath = path.join(reviewRoot(), VERSION_FILE);
  if (!existsSync(versionPath)) {
    return new Set();
  }
  const headVersion = parseJson<Partial<VersionFile>>(
    readAt(head, VERSION_FILE) ?? readFileSync(versionPath, "utf8"),
  );
  if (typeof headVersion?.commit !== "string" || !headVersion.commit) {
    return new Set();
  }
  const baseVersion = parseJson<Partial<VersionFile>>(
    readAt(base, VERSION_FILE),
  );
  // Only a pull request that moves `template-version.json` to another
  // template commit is a sync. Other pull requests still get a full review.
  if (baseVersion?.commit === headVersion.commit) {
    return new Set();
  }
  const pathsPath = path.join(reviewRoot(), PATHS_FILE);
  const pathsFile = parseJson<PathsFile>(
    readAt(head, PATHS_FILE) ??
      (existsSync(pathsPath) ? readFileSync(pathsPath, "utf8") : undefined),
  );
  const templateOwned = pathsFile?.templateOwned ?? [];
  if (templateOwned.length === 0) {
    return new Set();
  }
  const changed = spawnSync("git", ["diff", "--name-only", "-z", base, head], {
    cwd: reviewRoot(),
    encoding: "utf8",
  });
  if (changed.status !== 0) {
    return new Set();
  }
  const ownPaths = [
    ...(baseVersion?.ownPaths ?? []),
    ...(headVersion.ownPaths ?? []),
  ];
  return new Set(
    changed.stdout
      .split("\0")
      .filter(
        (file) =>
          file.length > 0 &&
          templateOwned.some((entry) => matchesPath({ entry, file })) &&
          !isProjectPath({ ownPaths, file }),
      ),
  );
}

export function syncedTemplateChanges(range: Range): string {
  const files = [...syncedTemplateFiles(range)];
  if (files.length === 0) {
    return "";
  }
  return [
    "This pull request syncs files from the template. Do not report findings or notes in these synced template-owned files, except for a secret or personal data. They already passed review in the template, and this project cannot edit them. This applies to all other review rules and earlier issues:",
    ...files.map((file) => `- ${JSON.stringify(file)}`),
  ].join("\n");
}
