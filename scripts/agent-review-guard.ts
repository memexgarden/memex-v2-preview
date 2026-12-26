// The hook that Claude Code runs before each tool call of the review. It
// permits only reads of the reviewed checkout: its tracked files, and Git
// commands that cannot read another file or start another program. The pull
// request can try to steer the model, so no rule here depends on the model.
//
//   node scripts/agent-review-guard.ts <checkout>   the tool call is on stdin
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EARLIER_FILE } from "./agent-review-constants.ts";

export interface ToolCall {
  tool_name: string;
  tool_input: Record<string, unknown>;
  /** Claude Code saves a long result of a tool beside this file. */
  transcript_path?: string;
}

const FORMS =
  "Use `git diff`, `git log`, `git show` or `git grep` with common options and quoted patterns. They can go on with `| head -n 50`, `| tail -n 50`, `| sed -n '10,50p'` or `| wc -l`.";

// Characters that no shell expands. A pattern or a brace needs quotes, because
// the name of a file in the checkout could turn into an option.
const PLAIN = /[\w./:@^~=,+%-]/;

/** The words of each command, or nothing for text that a shell expands. */
function commandsOf(
  text: string,
): { words: string[]; piped: boolean }[] | undefined {
  const commands = [{ words: [] as string[], piped: false }];
  let word: string | undefined;
  const endWord = () => {
    if (word !== undefined) {
      commands.at(-1)!.words.push(word);
      word = undefined;
    }
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "'" || char === '"') {
      const end = text.indexOf(char, index + 1);
      const quoted = end === -1 ? undefined : text.slice(index + 1, end);
      if (quoted === undefined || (char === '"' && /[$`\\!]/.test(quoted))) {
        return undefined;
      }
      word = (word ?? "") + quoted;
      index = end;
    } else if (char === " ") {
      endWord();
    } else if (char === "|" || char === ";" || char === "&") {
      const operator = text.startsWith("&&", index) ? "&&" : char;
      if (operator === "&" || text.startsWith("||", index)) {
        return undefined;
      }
      endWord();
      commands.push({ words: [], piped: operator === "|" });
      index += operator.length - 1;
    } else if (
      PLAIN.test(char) &&
      // A shell can expand these at the start of a word.
      !(word === undefined && (char === "~" || char === "="))
    ) {
      word = (word ?? "") + char;
    } else {
      return undefined;
    }
  }
  endWord();
  return commands;
}

const long = (names: string) =>
  new RegExp(`^--(?:${names.trim().split(/\s+/).join("|")})(?:=[^]*)?$`);
// Lists of what is permitted. Git also accepts a shorter form of a long
// option, and other options read or write any file or start a program.
const HISTORY_OPTIONS = [
  /^-(?:\d+|[pusgmciwbazrRWqt]|[UnMCBSGL][^]*)$/,
  long(`stat numstat shortstat name-only name-status summary compact-summary
    patch no-patch patch-with-stat raw unified oneline format pretty graph
    reverse all branches merges no-merges first-parent max-count skip since
    until after before author grep regexp-ignore-case follow full-history
    find-renames find-copies no-renames diff-filter ignore-all-space
    ignore-space-change ignore-blank-lines ignore-space-at-eol word-diff
    color no-color abbrev abbrev-commit no-abbrev-commit decorate no-decorate
    date cached staged minimal patience histogram diff-algorithm
    function-context check text binary full-index cc name-only merge-base
    left-right cherry-pick cherry-mark ancestry-path topo-order date-order
    parents children pickaxe-regex pickaxe-all diff-merges relative
    no-ext-diff no-textconv no-prefix exit-code quiet boundary source no-notes
    inter-hunk-context`),
];
const GREP_OPTIONS = [
  /^-[ahiIvwEFGPnlLcopqWH]+$/,
  /^-(?:\d+|[ABCm]\d*|e[^]*|[hiIvwEFGPnlLco]+e)$/,
  long(`ignore-case line-number name-only files-with-matches
    files-without-match count word-regexp fixed-strings extended-regexp
    basic-regexp perl-regexp invert-match heading break show-function
    function-context context after-context before-context max-count max-depth
    column only-matching quiet full-name text cached and or not all-match
    color no-color`),
];
const GIT_OPTIONS: Record<string, RegExp[]> = {
  diff: HISTORY_OPTIONS,
  log: HISTORY_OPTIONS,
  show: HISTORY_OPTIONS,
  grep: GREP_OPTIONS,
};

const isInside = (directory: string, file: string): boolean =>
  file.startsWith(`${directory.replace(/\/$/, "")}/`);

function gitRefusal(words: string[], checkout: string): string | undefined {
  const [program, ...rest] = words;
  if (rest[0] === "--no-pager") {
    rest.shift();
  }
  const [subcommand = "", ...args] = rest;
  const options = Object.hasOwn(GIT_OPTIONS, subcommand)
    ? GIT_OPTIONS[subcommand]
    : undefined;
  if (program !== "git" || !options) {
    return `The review cannot run this command. ${FORMS}`;
  }
  const separator = args.indexOf("--");
  const checked = separator === -1 ? args : args.slice(0, separator);
  const option = checked.find(
    (arg) =>
      arg.startsWith("-") && !options.some((pattern) => pattern.test(arg)),
  );
  if (option) {
    return `The review cannot use the option ${option}. ${FORMS}`;
  }
  // With a path outside the repository, `git diff` compares any two files,
  // as with `--no-index`. The other commands refuse such a path.
  const outside =
    subcommand === "diff" &&
    args.find(
      (arg) =>
        /(?:^|[/:])\.\.(?:\/|$)/.test(arg) ||
        (path.isAbsolute(arg) &&
          !isInside(checkout, arg) &&
          arg !== checkout.replace(/\/$/, "")),
    );
  return outside ? `${outside} is outside the reviewed checkout.` : undefined;
}

const FILTERS: Record<string, RegExp> = {
  head: /^(?:-n ?\d+|-\d+|)$/,
  tail: /^(?:-n ?\+?\d+|-\d+|)$/,
  sed: /^-n \d+(?:,\d+)?p$/,
  wc: /^(?:-[lwc]+|)$/,
};

function bashRefusal(command: string, checkout: string): string | undefined {
  const commands = commandsOf(command.trim());
  if (!commands) {
    return `The review cannot run text that a shell expands. ${FORMS}`;
  }
  for (const { words, piped } of commands) {
    const [program = "", ...args] = words;
    const filter = Object.hasOwn(FILTERS, program)
      ? FILTERS[program]
      : undefined;
    const refusal = piped
      ? filter?.test(args.join(" "))
        ? undefined
        : `The review cannot run this filter. ${FORMS}`
      : gitRefusal(words, checkout);
    if (refusal) {
      return refusal;
    }
  }
  return undefined;
}

function realPath(file: string): string | undefined {
  try {
    return realpathSync(file);
  } catch {
    return undefined;
  }
}

function readRefusal(
  { tool_input, transcript_path }: ToolCall,
  checkout: string,
): string | undefined {
  const given = tool_input.file_path;
  if (typeof given !== "string") {
    return "The call names no file.";
  }
  // The pull request can add a symbolic link to any file of the computer.
  const file = realPath(path.resolve(checkout, given));
  if (!file) {
    return `${given} does not exist.`;
  }
  const results =
    transcript_path &&
    realPath(
      path.join(transcript_path.replace(/\.jsonl$/, ""), "tool-results"),
    );
  if (
    (results && isInside(results, file)) ||
    file === path.join(checkout, EARLIER_FILE)
  ) {
    return undefined;
  }
  const tracked =
    isInside(checkout, file) &&
    spawnSync(
      "git",
      [
        "--literal-pathspecs",
        "ls-files",
        "--error-unmatch",
        "--",
        path.relative(checkout, file),
      ],
      { cwd: checkout },
    ).status === 0;
  return tracked
    ? undefined
    : `${given} is not a tracked file of the reviewed checkout.`;
}

function globRefusal(
  { tool_input }: ToolCall,
  checkout: string,
): string | undefined {
  const { path: directory = ".", pattern } = tool_input;
  const real =
    typeof directory === "string" &&
    realPath(path.resolve(checkout, directory));
  return real &&
    (real === checkout || isInside(checkout, real)) &&
    typeof pattern === "string" &&
    !path.isAbsolute(pattern) &&
    !/\.\.|^~/.test(pattern)
    ? undefined
    : "The review can list only files of the reviewed checkout.";
}

/** Why the review must not make the call, or nothing when it can. */
export function refusalOf(
  call: ToolCall,
  directory: string,
): string | undefined {
  const checkout = realpathSync(directory);
  switch (call.tool_name) {
    case "Bash":
      return typeof call.tool_input.command === "string"
        ? bashRefusal(call.tool_input.command, checkout)
        : "The call has no command.";
    case "Read":
      return readRefusal(call, checkout);
    case "Glob":
      return globRefusal(call, checkout);
    default:
      return `The review cannot use ${call.tool_name}.`;
  }
}

function answer(): string | undefined {
  try {
    const directory = process.argv[2];
    return directory
      ? refusalOf(JSON.parse(readFileSync(0, "utf8")) as ToolCall, directory)
      : "The guard got no checkout.";
  } catch (error) {
    // Claude Code goes on after a hook that fails, so an error is a refusal.
    return `The guard of the review failed: ${String(error)}`;
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const refusal = answer();
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: refusal ? "deny" : "allow",
        permissionDecisionReason:
          refusal ?? "The call only reads the reviewed checkout.",
      },
    }),
  );
}
