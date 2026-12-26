// Stops an agent's shell command that skips the local review sign-off of a
// pull request. Claude Code and Codex run it before each Bash command:
//
//   pnpm exec node .agents/hooks/guard-pr-commands.ts claude|codex
//
// The CI agent review skips its models only when `pnpm run pr:ship`,
// `pnpm run pr:push` or, for a pull request from outside,
// `pnpm run review:sign-off` posted the sign-off of the local review for the
// pushed head. A pull request that opens ready, `gh pr ready`, and a push with
// `--no-verify` all go around that. The `pre-push` hook covers a plain push.
//
// The hook reads only the plain words of each simple command. It does not see
// a command that a script or a subshell builds, so it stops only a mistake.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OPEN_DRAFT_REASON =
  "Open the pull request as a draft (`gh pr create --draft`), then run `pnpm run pr:ship`. A pull request that opens ready starts the agent review on GitHub before the local review signs it off.";
const READY_REASON =
  "`pnpm run pr:ship` marks the pull request ready, after it posts the sign-off of the local review and pushes.";
const NO_VERIFY_REASON =
  "The pre-push hook stops a plain push to a ready pull request. Push with `pnpm run pr:push`.";

const WRAPPERS = new Set(["env", "command", "rtk"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const CREATE_ROUTE = /^\/?repos\/[^/?]+\/[^/?]+\/pulls\/?(\?.*)?$/;
const API_FLAGS_WITH_VALUE = new Set([
  "-X",
  "--method",
  "-f",
  "--raw-field",
  "-F",
  "--field",
  "-H",
  "--header",
  "--input",
  "-q",
  "--jq",
  "-t",
  "--template",
  "--hostname",
  "--cache",
]);
const API_FIELD_FLAGS = new Set(["-f", "--raw-field", "-F", "--field"]);

export function splitCommands(line: string): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word = "";
  let inWord = false;
  const heredocs: { delimiter: string; strip: boolean }[] = [];

  const endWord = () => {
    if (inWord) {
      words.push(word);
    }
    word = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) {
      commands.push(words);
    }
    words = [];
  };

  let index = 0;
  while (index < line.length) {
    const char = line[index]!;
    if (char === "\\") {
      if (line[index + 1] === "\n") {
        index += 2;
        continue;
      }
      word += line[index + 1] ?? "";
      inWord = true;
      index += 2;
      continue;
    }
    if (char === "'") {
      const end = line.indexOf("'", index + 1);
      const stop = end === -1 ? line.length : end;
      word += line.slice(index + 1, stop);
      inWord = true;
      index = stop + 1;
      continue;
    }
    if (char === '"') {
      index += 1;
      inWord = true;
      while (index < line.length && line[index] !== '"') {
        if (line[index] === "\\" && index + 1 < line.length) {
          index += 1;
        }
        word += line[index];
        index += 1;
      }
      index += 1;
      continue;
    }
    if (char === "#" && !inWord) {
      while (index < line.length && line[index] !== "\n") {
        index += 1;
      }
      continue;
    }
    if (char === "\n") {
      endCommand();
      index += 1;
      for (const { delimiter, strip } of heredocs.splice(0)) {
        while (index < line.length) {
          const stop = line.indexOf("\n", index);
          const end = stop === -1 ? line.length : stop;
          const text = line.slice(index, end);
          index = end + 1;
          if ((strip ? text.replace(/^\t+/, "") : text) === delimiter) {
            break;
          }
        }
      }
      continue;
    }
    if (char === " " || char === "\t") {
      endWord();
      index += 1;
      continue;
    }
    if (char === "<" && line[index + 1] === "<" && line[index + 2] !== "<") {
      index += 2;
      const strip = line[index] === "-";
      if (strip) {
        index += 1;
      }
      while (line[index] === " " || line[index] === "\t") {
        index += 1;
      }
      let delimiter = "";
      while (index < line.length && !/[\s;&|<>()]/.test(line[index]!)) {
        if (
          line[index] !== "'" &&
          line[index] !== '"' &&
          line[index] !== "\\"
        ) {
          delimiter += line[index];
        }
        index += 1;
      }
      heredocs.push({ delimiter, strip });
      continue;
    }
    if (char === ";" || char === "|") {
      endCommand();
      index += line[index + 1] === char ? 2 : 1;
      continue;
    }
    if (char === "&") {
      const previous = line[index - 1];
      if (previous === ">" || previous === "<" || line[index + 1] === ">") {
        word += char;
        inWord = true;
        index += 1;
        continue;
      }
      endCommand();
      index += line[index + 1] === "&" ? 2 : 1;
      continue;
    }
    word += char;
    inWord = true;
    index += 1;
  }
  endCommand();
  return commands;
}

function withoutWrappers(words: string[]): string[] {
  let rest = words;
  for (;;) {
    while (rest[0] !== undefined && ASSIGNMENT.test(rest[0])) {
      rest = rest.slice(1);
    }
    const first = rest[0];
    if (first === undefined || !WRAPPERS.has(first)) {
      return rest;
    }
    rest = rest.slice(1);
    if (first === "env") {
      while (rest[0]?.startsWith("-") || ASSIGNMENT.test(rest[0] ?? "")) {
        rest = rest.slice(1);
      }
    } else if (first === "rtk" && rest[0] === "proxy") {
      rest = rest.slice(1);
    }
  }
}

function subcommand({
  args,
  flagsWithValue,
  count,
}: {
  args: string[];
  flagsWithValue: string[];
  count: number;
}): { names: string[]; rest: string[] } {
  const names: string[] = [];
  let index = 0;
  while (index < args.length && names.length < count) {
    const arg = args[index]!;
    if (flagsWithValue.includes(arg)) {
      index += 2;
    } else {
      if (!arg.startsWith("-")) {
        names.push(arg);
      }
      index += 1;
    }
  }
  return { names, rest: args.slice(index) };
}

function isDraftFlag(arg: string): boolean {
  return arg === "--draft" || arg === "-d" || arg === "--draft=true";
}

function apiReason(args: string[]): string | undefined {
  let method: string | undefined;
  let hasBody = false;
  let draft = false;
  const positionals: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = equals === -1 ? arg : arg.slice(0, equals);
    if (flag.startsWith("-") && API_FLAGS_WITH_VALUE.has(flag)) {
      const value = equals === -1 ? args[(index += 1)] : arg.slice(equals + 1);
      if (flag === "-X" || flag === "--method") {
        method = value?.toUpperCase();
      } else if (API_FIELD_FLAGS.has(flag)) {
        hasBody = true;
        draft ||= value === "draft=true";
      } else if (flag === "--input") {
        hasBody = true;
      }
    } else if (!arg.startsWith("-")) {
      positionals.push(arg);
    }
  }
  const route = positionals[0] ?? "";
  if (route === "graphql") {
    return args.some((arg) => arg.includes("markPullRequestReadyForReview"))
      ? READY_REASON
      : undefined;
  }
  const writes = method ? method === "POST" : hasBody;
  return writes && CREATE_ROUTE.test(route) && !draft
    ? OPEN_DRAFT_REASON
    : undefined;
}

function commandReason(words: string[]): string | undefined {
  const [name, ...args] = withoutWrappers(words);
  if (name === "gh") {
    const flagsWithValue = ["-R", "--repo", "--hostname"];
    const first = subcommand({ args, flagsWithValue, count: 1 });
    if (first.names[0] === "api") {
      return apiReason(first.rest);
    }
    const { names, rest } = subcommand({ args, flagsWithValue, count: 2 });
    if (names[0] === "pr" && names[1] === "create") {
      return rest.some(isDraftFlag) ? undefined : OPEN_DRAFT_REASON;
    }
    if (names[0] === "pr" && names[1] === "ready") {
      return rest.includes("--undo") ? undefined : READY_REASON;
    }
    return undefined;
  }
  if (name === "git") {
    const { names, rest } = subcommand({
      args,
      flagsWithValue: ["-C", "-c", "--git-dir", "--work-tree"],
      count: 1,
    });
    return names[0] === "push" && rest.includes("--no-verify")
      ? NO_VERIFY_REASON
      : undefined;
  }
  return undefined;
}

export function denyReason(command: string): string | undefined {
  for (const words of splitCommands(command)) {
    const reason = commandReason(words);
    if (reason) {
      return reason;
    }
  }
  return undefined;
}

async function readHookInput(): Promise<string> {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  return input;
}

async function main(): Promise<void> {
  let command: unknown;
  try {
    command = JSON.parse(await readHookInput())?.tool_input?.command;
  } catch {
    // This guard prevents mistakes. It is not a security boundary, so input
    // that it cannot read is allowed.
    return;
  }
  if (typeof command !== "string") {
    return;
  }
  const reason = denyReason(command);
  if (reason) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      }),
    );
  }
}

if (
  process.argv[1] &&
  // Real paths on both sides: on macOS, /var is a link to /private/var, and
  // Node gives the module its real path.
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main().catch((error) => {
    console.error(`[pr-commands-hook] ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
