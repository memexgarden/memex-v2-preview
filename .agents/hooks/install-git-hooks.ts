// Installs the Git hooks of `package.json` again when a session starts. Claude
// Code and Codex run it:
//
//   pnpm exec node .agents/hooks/install-git-hooks.ts
//
// simple-git-hooks writes the hooks only in the `prepare` script, and
// `pnpm install` skips `prepare` when the dependencies did not change. A
// person who pulls a template sync that adds a hook would get no new hook. All
// worktrees of a repository share one hooks folder, so one run serves them
// all. simple-git-hooks replaces each hook in the folder, so the session
// installs nothing while the folder has a hook that it did not write. The hook
// says nothing when all hooks are current, and it never stops a session.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// simple-git-hooks puts this text in each hook that it writes.
const OWN_MARKER = "SKIP_SIMPLE_GIT_HOOKS";
const INSTALL_TIMEOUT_MS = 30_000;

const isOwn = (content: string) => content.includes(OWN_MARKER);

// The hook names that simple-git-hooks 2.14.0 writes or deletes
// (`VALID_GIT_HOOKS`, which it does not export). It leaves other files alone.
const MANAGED_HOOKS = new Set([
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "pre-receive",
  "update",
  "proc-receive",
  "post-receive",
  "post-update",
  "reference-transaction",
  "push-to-checkout",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "fsmonitor-watchman",
  "p4-changelist",
  "p4-prepare-changelist",
  "p4-post-changelist",
  "p4-pre-submit",
  "post-index-change",
]);

export type HookState = "missing" | "foreign" | "stale" | "current" | "unused";

export function classifyHooks({
  hooksDirectory,
  config,
}: {
  hooksDirectory: string;
  config: Record<string, string>;
}): Record<string, HookState> {
  const states: Record<string, HookState> = {};
  for (const [name, command] of Object.entries(config)) {
    const file = path.join(hooksDirectory, name);
    if (!existsSync(file)) {
      states[name] = "missing";
      continue;
    }
    // simple-git-hooks writes its header and then the command, so a command
    // that only starts with the configured one is an old command.
    const content = readFileSync(file, "utf8");
    states[name] = !isOwn(content)
      ? "foreign"
      : !content.trimEnd().endsWith(`\n${command}`)
        ? "stale"
        : "current";
  }
  // simple-git-hooks deletes each hook that its config does not name, so a
  // person's own hook there must stop the install too.
  const others = existsSync(hooksDirectory) ? readdirSync(hooksDirectory) : [];
  for (const name of others) {
    if (name in config || !MANAGED_HOOKS.has(name)) {
      continue;
    }
    const file = path.join(hooksDirectory, name);
    if (statSync(file).isFile()) {
      states[name] = isOwn(readFileSync(file, "utf8")) ? "unused" : "foreign";
    }
  }
  return states;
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

function readEvent(): { cwd?: unknown } {
  try {
    return JSON.parse(readFileSync(0, "utf8")) as { cwd?: unknown };
  } catch {
    return {};
  }
}

function readConfig(root: string): Record<string, string> | undefined {
  try {
    const value = (
      JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
        "simple-git-hooks"?: unknown;
      }
    )["simple-git-hooks"];
    if (typeof value !== "object" || value === null) {
      return undefined;
    }
    const entries = Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    return Object.fromEntries(entries);
  } catch {
    return undefined;
  }
}

function say(message: string) {
  console.log(
    JSON.stringify({
      systemMessage: message,
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: message,
      },
    }),
  );
}

function main() {
  const skip = process.env.SKIP_INSTALL_SIMPLE_GIT_HOOKS;
  if (skip === "1" || skip === "true") {
    return;
  }
  const event = readEvent();
  const directory = typeof event.cwd === "string" ? event.cwd : process.cwd();
  const root = readGit({ directory, args: ["rev-parse", "--show-toplevel"] });
  if (!root) {
    return;
  }
  const config = readConfig(root);
  if (!config || Object.keys(config).length === 0) {
    return;
  }
  // Git does not read the folder that simple-git-hooks writes in this case.
  if (readGit({ directory: root, args: ["config", "core.hooksPath"] })) {
    return;
  }
  const commonDirectory = readGit({
    directory: root,
    args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
  });
  if (!commonDirectory) {
    return;
  }
  const states = classifyHooks({
    hooksDirectory: path.join(commonDirectory, "hooks"),
    config,
  });
  const namesOf = (wanted: HookState[]) =>
    Object.entries(states)
      .filter(([, state]) => wanted.includes(state))
      .map(([name]) => `\`${name}\``)
      .join(", ");

  const foreign = namesOf(["foreign"]);
  if (foreign) {
    say(
      `The Git hook ${foreign} did not come from simple-git-hooks, so the session did not replace it. Run \`pnpm exec simple-git-hooks\` when the old hook can go.`,
    );
    return;
  }
  const outdated = namesOf(["missing", "stale"]);
  if (!outdated) {
    return;
  }
  try {
    execFileSync("pnpm", ["exec", "simple-git-hooks"], {
      cwd: root,
      stdio: "ignore",
      timeout: INSTALL_TIMEOUT_MS,
    });
    say(`Installed the Git hooks of package.json again: ${outdated}.`);
  } catch {
    say(
      `Could not install the Git hooks ${outdated}. Run \`pnpm exec simple-git-hooks\`.`,
    );
  }
}

if (
  process.argv[1] &&
  // Real paths on both sides: on macOS, /var is a link to /private/var, and
  // Node gives the module its real path.
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    main();
  } catch {
    // A failed install must not block the session.
  }
}
