// Stops an agent's edit of a file that a project gets from the template, or of
// a file that only a person changes. Claude Code and Codex run it before each
// edit, with the agent's name:
//
//   pnpm exec node .agents/hooks/guard-template-owned-files.ts claude|codex
//
// `templateOwned` in `scripts/template-paths.json` lists the first kind. A
// project takes their changes only with a sync, because an edit in the project
// makes the next sync conflict. A file that `ownPaths` in
// `template-version.json` names is the project's own. `personOnly` lists the
// second kind, because each can loosen a rule of the project. The version file
// is of the second kind too, because a new entry there turns this hook off for
// a file. The hook does nothing in the template, which has no
// `template-version.json`. While a sync waits for a person to resolve a
// conflict, it allows the edit of a template file.
//
// The hook does not see a file that a shell command writes, so it stops only
// a mistake. The "Template-owned files" check of CI sees each change in a
// pull request.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GUARDED_FILES,
  PATHS_FILE,
  VERSION_FILE,
  isProjectPath,
  matchesPath,
} from "../../scripts/template-files.ts";
import type { VersionFile } from "../../scripts/template-files.ts";
import { parsePatchFiles } from "./format-edited-files.ts";
import type { EditEvent } from "./format-edited-files.ts";

interface GuardEvent extends EditEvent {
  permission_mode?: string;
}

interface PathLists {
  personOnly?: string[];
  templateOwned?: string[];
}

interface GuardedFiles {
  owned: string[];
  personOnly: string[];
}

// The file that `scripts/sync-template.ts` keeps in the Git directory while
// a template commit is in the working tree.
const SYNC_STOPPED = "template-sync-stopped";
// In these Claude Code modes, nobody sees a prompt, so "ask" would not stop
// the edit or give the agent the reason.
const MODES_WITHOUT_PROMPT = new Set<string | undefined>([
  "bypassPermissions",
  "dontAsk",
]);

function editedPaths(event: GuardEvent | undefined): string[] {
  const input = event?.tool_input;
  if (typeof input?.file_path === "string") {
    return [input.file_path];
  }
  if (
    event?.tool_name === "apply_patch" &&
    typeof input?.command === "string"
  ) {
    // A deleted file and the old path of a moved file are edits too.
    return parsePatchFiles(input.command).flatMap((file) =>
      file.moveTo ? [file.path, file.moveTo] : [file.path],
    );
  }
  return [];
}

function readGit({
  directory,
  args,
}: {
  directory: string;
  args: string[];
}): string | undefined {
  try {
    return execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trimEnd();
  } catch {
    return undefined;
  }
}

/**
 * The repository of a file, and the file's path in it with `/` separators.
 * The file can be new, and it can be under a symbolic link, such as a skill
 * in `.claude/skills/`. The path is then the path of the real file.
 */
function locate(file: string): { root: string; file: string } | undefined {
  let existing = file;
  while (!existsSync(existing)) {
    existing = path.dirname(existing);
  }
  const realExisting = realpathSync(existing);
  const real = path.join(realExisting, path.relative(existing, file));
  const directory = statSync(realExisting).isDirectory()
    ? realExisting
    : path.dirname(realExisting);
  const top = readGit({ directory, args: ["rev-parse", "--show-toplevel"] });
  if (!top) {
    return undefined;
  }
  const root = realpathSync(top);
  return {
    root,
    file: path.relative(root, real).split(path.sep).join("/"),
  };
}

function guardedFiles({
  root,
  files,
}: {
  root: string;
  files: string[];
}): GuardedFiles {
  const versionFile = path.join(root, VERSION_FILE);
  if (!existsSync(versionFile)) {
    return { owned: [], personOnly: [] };
  }
  const pathsFile = path.join(root, PATHS_FILE);
  const lists: PathLists = existsSync(pathsFile)
    ? (JSON.parse(readFileSync(pathsFile, "utf8")) as PathLists)
    : {};
  const listed = (entries: string[] = []) =>
    files.filter((file) =>
      entries.some((entry) => matchesPath({ entry, file })),
    );
  const personOnly = [
    ...files.filter((file) => GUARDED_FILES.includes(file)),
    ...listed(lists.personOnly),
  ];
  const stopped = readGit({
    directory: root,
    args: ["rev-parse", "--git-path", SYNC_STOPPED],
  });
  if (stopped && existsSync(path.resolve(root, stopped))) {
    return { owned: [], personOnly };
  }
  const { ownPaths } = JSON.parse(readFileSync(versionFile, "utf8")) as Pick<
    VersionFile,
    "ownPaths"
  >;
  return {
    owned: listed(lists.templateOwned).filter(
      (file) => !isProjectPath({ ownPaths, file }),
    ),
    personOnly,
  };
}

const nameOf = (file: string) => `\`${file}\``;

async function readHookInput(): Promise<string> {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  return input;
}

async function main(): Promise<void> {
  const agent = process.argv[2];
  if (agent !== "claude" && agent !== "codex") {
    throw new Error("Give the agent as the argument: claude or codex.");
  }
  const input = await readHookInput();
  if (!input) {
    return;
  }
  const event = JSON.parse(input) as GuardEvent;
  const cwd = typeof event.cwd === "string" ? event.cwd : process.cwd();

  const byRoot = new Map<string, string[]>();
  for (const edited of editedPaths(event)) {
    const located = locate(path.resolve(cwd, edited));
    if (located) {
      byRoot.set(located.root, [
        ...(byRoot.get(located.root) ?? []),
        located.file,
      ]);
    }
  }
  const guarded = [...byRoot].map(([root, files]) =>
    guardedFiles({ root, files }),
  );
  const owned = [...new Set(guarded.flatMap((files) => files.owned))];
  const personOnly = [...new Set(guarded.flatMap((files) => files.personOnly))];
  if (owned.length + personOnly.length === 0) {
    return;
  }

  // Codex does not support "ask" yet. It reports the hook as failed and
  // makes the edit, so its answer must be "deny".
  const decision =
    agent === "claude" && !MODES_WITHOUT_PROMPT.has(event.permission_mode)
      ? "ask"
      : "deny";
  // A person reads the reason in the prompt. An agent reads it when the edit
  // is denied, also when Claude Code denies an "ask" that nobody can answer.
  const listedOnly = personOnly.filter((file) => !GUARDED_FILES.includes(file));
  const isEdited = (file: string) => personOnly.includes(file);
  const reason = [
    ...(listedOnly.length > 0
      ? [
          `${listedOnly.map(nameOf).join(", ")} can loosen a rule of this`,
          `project (\`personOnly\` in \`${PATHS_FILE}\`), so a person decides`,
          "each change.",
        ]
      : []),
    ...(isEdited(VERSION_FILE)
      ? [
          `\`${VERSION_FILE}\` records what this project took over from the`,
          "template, and a new entry there turns off this check for a file. A",
          "person changes it, with `pnpm run template:sync own`.",
        ]
      : []),
    ...(owned.length > 0
      ? [
          `${owned.map(nameOf).join(", ")} ${owned.length === 1 ? "comes" : "come"} from the template`,
          `(\`templateOwned\` in \`${PATHS_FILE}\`). This project takes changes to`,
          "those files only with a sync, and an edit here makes the next sync",
          "conflict. Make the change in the template first.",
        ]
      : []),
    "An agent must not write these files in another way, such as with a shell",
    "command. It describes the change to the person.",
  ].join(" ");
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: reason,
      },
    }),
  );
}

if (
  process.argv[1] &&
  // Real paths on both sides: on macOS, /var is a link to /private/var, and
  // Node gives the module its real path.
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main().catch((error) => {
    console.error(`[template-owned-hook] ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
