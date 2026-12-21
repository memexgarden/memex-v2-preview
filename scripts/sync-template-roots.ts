// The template renamed its workspace roots: `frontend/` is now `client/`, and
// `backend/` is now `server/`. A project that started before the rename has
// the old roots until a sync reaches the template commit that moved them. The
// sync then moves the project's roots itself, with each file that only the
// project has, and does not cherry-pick that commit. A cherry-pick would see
// each file that the project changed as a conflict.
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  PATHS_FILE,
  VERSION_FILE,
  fail,
  git,
  matchesPath,
  readVersionFile,
  writeVersionFile,
} from "./template-files.ts";
import { LOCKFILE, holds, list, read, root } from "./sync-template-common.ts";
import type { TemplatePaths } from "./sync-template-common.ts";

export const MOVED_ROOTS = [
  { from: "frontend", to: "client" },
  { from: "backend", to: "server" },
];

/** The path in the template's layout after the rename. */
export function currentPath(file: string): string {
  const moved = MOVED_ROOTS.find(({ from }) => file.startsWith(`${from}/`));
  return moved ? `${moved.to}${file.slice(moved.from.length)}` : file;
}

/** The path in the project's last commit, which can still have an old root. */
export function projectPath(file: string): string {
  const moved = MOVED_ROOTS.find(
    ({ from, to }) =>
      file.startsWith(`${to}/`) && holds("cat-file", "-e", `HEAD:${from}`),
  );
  return moved ? `${moved.from}${file.slice(moved.to.length)}` : file;
}

/**
 * True for a template commit that only moves files from old roots to the new
 * roots, with no change to a file's content or mode.
 */
export function isRootMove(commit: string): boolean {
  // `--no-renames` gives each moved file as a `D` and an `A`. Rename
  // detection can pair two files with the same content in other directories.
  const fields = list(
    "diff-tree",
    "--no-commit-id",
    "-r",
    "--no-renames",
    commit,
  );
  const removed = new Map<string, string>();
  const added = new Map<string, string>();
  for (let index = 0; index < fields.length; index += 2) {
    const [oldMode = "", newMode, oldBlob, newBlob, status] = (
      fields[index] ?? ""
    ).split(" ");
    const file = fields[index + 1] ?? "";
    if (status === "D" && currentPath(file) !== file) {
      removed.set(currentPath(file), `${oldMode.slice(1)} ${oldBlob}`);
    } else if (status === "A") {
      added.set(file, `${newMode} ${newBlob}`);
    } else {
      return false;
    }
  }
  return (
    removed.size > 0 &&
    removed.size === added.size &&
    [...removed].every(([file, blob]) => added.get(file) === blob)
  );
}

// The index, not HEAD: a run that stopped after a move has it only there.
const tracked = (directory: string) =>
  holds("ls-files", "--error-unmatch", "--", directory);

/**
 * Move each old root that the project has to its new name, with `git mv`, and
 * give the paths in `ownPaths` the new roots. `finish` commits the version
 * file.
 */
export async function moveRoots(): Promise<void> {
  for (const { from, to } of MOVED_ROOTS) {
    if (!tracked(from)) {
      continue;
    }
    if (tracked(to)) {
      fail(
        `The project has both ${from}/ and ${to}/. Move the files of ${from}/ into ${to}/ with \`git mv\`, commit the move, and run \`apply\` again.`,
      );
    }
    read("mv", from, to);
    console.log(`Moved ${from}/ to ${to}/.`);
  }
  const version =
    readVersionFile({ root }) ??
    fail(`This repository has no ${VERSION_FILE}.`);
  if (
    version.ownPaths?.some(({ path: entry }) => currentPath(entry) !== entry)
  ) {
    await writeVersionFile({
      root,
      version: {
        ...version,
        ownPaths: version.ownPaths.map((entry) => ({
          ...entry,
          path: currentPath(entry.path),
        })),
      },
    });
  }
}

/**
 * After a sync that moved the roots, name the project's files that still have
 * an old root in a path or in `pnpm --filter`. The template's own files have
 * the new names, so the list leaves them out.
 */
export function reportOldRoots(before: string): void {
  const moved = MOVED_ROOTS.filter(
    ({ from }) =>
      holds("cat-file", "-e", `${before}:${from}`) &&
      !holds("cat-file", "-e", `HEAD:${from}`),
  );
  if (moved.length === 0) {
    return;
  }
  const names = moved.map(({ from }) => from).join("|");
  const owned =
    (
      JSON.parse(
        readFileSync(path.join(root, PATHS_FILE), "utf8"),
      ) as TemplatePaths
    ).templateOwned ?? [];
  const files = git({
    root,
    args: [
      "grep",
      "-l",
      "-I",
      "-E",
      `(^|[^[:alnum:]_@.-])(${names})/|--filter[ =]"?(${names})([^[:alnum:]_-]|$)`,
    ],
    allowFailure: true,
  })
    .stdout.split("\n")
    .filter(
      (file) =>
        file &&
        file !== LOCKFILE &&
        !owned.some((entry) => matchesPath({ entry, file })),
    );
  console.log(
    `\nThe sync moved ${moved.map(({ from, to }) => `${from}/ to ${to}/`).join(" and ")}, and the template renamed its packages to ${moved.map(({ to }) => `"${to}"`).join(" and ")}.`,
  );
  if (files.length === 0) {
    return;
  }
  console.log(
    `These files of the project still name an old root. The sync does not change them. Change each path and each \`pnpm --filter\` to the new name, and commit the change before \`verify check\`:\n${files.map((file) => `  ${file}`).join("\n")}`,
  );
}
