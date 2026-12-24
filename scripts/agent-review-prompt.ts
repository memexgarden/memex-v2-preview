import { execFileSync, spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  AGENT_DOCUMENTS,
  EARLIER_FILE,
  EXCEPTIONS_FILE,
  PROJECT_RULES_FILE,
  PROMPT_FILE,
  REVIEW_DIRECTORY,
  reviewRoot,
  root,
} from "./agent-review-constants.ts";
import { policies, projectRules } from "./agent-review-rules.ts";
import { generatedChanges, generatedFiles } from "./agent-review-generated.ts";
import { syncedTemplateChanges } from "./agent-review-template.ts";
import { count, kindOf, quoteBlock, rangeOf } from "./agent-review-shared.ts";
import type {
  EarlierReview,
  PullRequest,
  Range,
  ReviewEvent,
  Scope,
} from "./agent-review-types.ts";

// Without this, a description could end the tag, and the text after it
// would look like a part of the prompt.
const clean = (text: string | null | undefined) =>
  (text ?? "").replaceAll("</pull_request>", "");

function pullRequestText(pull: PullRequest): string {
  return `<pull_request>\nTitle: ${clean(pull.title)}\n\n${clean(pull.body) || "(no description)"}\n</pull_request>`;
}

const status = (...args: string[]) =>
  spawnSync("git", args, { cwd: reviewRoot(), encoding: "utf8" });
const names = (...args: string[]) =>
  status(...args)
    .stdout.split("\n")
    .filter(Boolean);

/**
 * The files of each conflict in `git merge-tree --name-only -z` output. Git
 * lists some conflicts, such as directory renames, only in the messages after
 * the file list, so every message other than an auto-merge counts.
 */
function mergeConflicts(output: string): string[] {
  const entries = output.split("\0");
  const end = entries.indexOf("", 1);
  if (end === -1) {
    return [...new Set(entries.slice(1))];
  }
  const files = entries.slice(1, end);
  let index = end + 1;
  while (index < entries.length) {
    const paths = Number(entries[index]);
    if (!Number.isInteger(paths) || paths < 1) {
      break;
    }
    if (entries[index + 1 + paths] !== "Auto-merging") {
      files.push(...entries.slice(index + 1, index + 1 + paths));
    }
    index += paths + 3;
  }
  return [...new Set(files)];
}

interface BaseMove {
  /** Files of the pull request that the base branch changes too. */
  files: string[];
  /** Files where the merge of the base branch has conflicts. */
  conflicts: string[];
  /** Documents of the agents that the base branch changes. */
  documents: string[];
}

/**
 * After a merge of the base branch, the changes after `reviewed` include the
 * commits of the base branch. The review stays on the new changes, and reads
 * again the files that the base branch and the pull request both change, the
 * files where the merge had conflicts, because their resolution is new code,
 * and the changes of the pull request against the documents of the agents
 * that the base branch changes. Outside the local review, it needs a full
 * review when the new base does not follow the earlier one, or when git
 * reports conflicts but lists no file. Both need it when git cannot merge. A
 * generated file is not read again, because the models do not review it.
 */
function baseMove({
  earlierBase,
  reviewed,
  range,
  local,
}: {
  earlierBase: string | undefined;
  reviewed: string;
  range: Range;
  local: boolean;
}): { reason: string } | BaseMove {
  if (
    !earlierBase ||
    (!local &&
      status("merge-base", "--is-ancestor", earlierBase, range.base).status !==
        0)
  ) {
    return {
      reason:
        "the merge base changed, and the new one does not follow the earlier one",
    };
  }
  const pullFiles = new Set([
    ...names("diff", "--name-only", "--no-renames", earlierBase, reviewed),
    ...names("diff", "--name-only", "--no-renames", range.base, range.head),
  ]);
  const baseFiles = names(
    "log",
    "--no-renames",
    "--name-only",
    "--format=",
    `${earlierBase}..${range.base}`,
  );
  const merge = status(
    "merge-tree",
    "--write-tree",
    "--name-only",
    "-z",
    reviewed,
    range.base,
  );
  const conflicts = mergeConflicts(merge.stdout);
  if (
    merge.status !== 0 &&
    (merge.status !== 1 || (!local && conflicts.length === 0))
  ) {
    return {
      reason:
        "the merge base changed, and git could not tell the conflicts of the merge of the base branch",
    };
  }
  const shared = [...new Set(baseFiles.filter((file) => pullFiles.has(file)))];
  // The rules of the review come again through `changedRules()`. A change of
  // the review exceptions gets a full review in `scopeOf()`, except in the
  // local review, which checks the changes against it as a document.
  const documents = [
    ...new Set(
      baseFiles.filter(
        (file) =>
          file.startsWith(AGENT_DOCUMENTS) &&
          (local || file !== EXCEPTIONS_FILE),
      ),
    ),
  ];
  const generated = generatedFiles([...shared, ...conflicts, ...documents]);
  const reviewable = (file: string) => !generated.has(file);
  return {
    files: shared.filter(reviewable),
    conflicts: conflicts.filter(reviewable),
    documents: documents.filter(reviewable),
  };
}

// The models get the project file from its first rule, as `projectRules()`
// gives it.
function ruleTexts(commit: string) {
  const rules = new Map<string, string>();
  let other = "";
  for (const file of [PROMPT_FILE, PROJECT_RULES_FILE]) {
    const text = status("show", `${commit}:${file}`).stdout;
    const start = file === PROMPT_FILE ? 0 : text.search(/^### /m);
    const parts = start === -1 ? [] : text.slice(start).split(/^(?=#{2,3} )/m);
    for (const part of parts) {
      const name = part.match(/^### +(.+?) *\n/)?.[1];
      if (name) {
        rules.set(name, (rules.get(name) ?? "") + part);
      } else {
        other += part;
      }
    }
  }
  return { rules, other };
}

/**
 * Returns the rules that are new or changed from `reviewed` to `head`, or
 * nothing when other text of the review changed, because each rule uses it.
 * With `anyText`, it returns the changed rules also then.
 */
function changedRules(
  reviewed: string,
  head: string,
  anyText = false,
): string[] | undefined {
  const files = names(
    "diff",
    "--name-only",
    "--no-renames",
    reviewed,
    head,
    "--",
    REVIEW_DIRECTORY,
  );
  if (files.length === 0) {
    return [];
  }
  if (
    !anyText &&
    files.some((file) => file !== PROMPT_FILE && file !== PROJECT_RULES_FILE)
  ) {
    return undefined;
  }
  const before = ruleTexts(reviewed);
  const after = ruleTexts(head);
  if (!anyText && before.other !== after.other) {
    return undefined;
  }
  return [...after.rules]
    .filter(([name, text]) => before.rules.get(name) !== text)
    .map(([name]) => name);
}

/**
 * Returns the range of the pull request, and `from`, the commit after which
 * the models look for new problems. `from` is the newest commit that each
 * model read in an earlier review, when the pull request only added commits
 * after it, or merged commits of the base branch that `baseMove()` permits.
 * Then `files` are the files that the base branch changed too or that had
 * conflicts in the merge, `documents` the documents of the agents that the base
 * branch changed, and `rules` the rules that the pull request or the merged
 * base branch changed: the models read them again for each change. Otherwise
 * `from` is the merge base. Then the models read each change, or with
 * `textOnly` they check only the rules that read the text of the pull request.
 *
 * With `local`, for `pnpm run review:local`, each round after an earlier
 * review is incremental like a normal update, and only a head without the
 * reviewed commit, such as after a rebase or a force push, reads each change
 * again. CI keeps its full reviews.
 */
export function scopeOf(
  event: ReviewEvent,
  earlier: EarlierReview | undefined,
  { local = false }: { local?: boolean } = {},
): Scope {
  const range = rangeOf(event);
  const full = (reason: string): Scope => ({
    ...range,
    from: range.base,
    reason,
  });
  const reviewed = earlier?.reviewed;
  if (!reviewed) {
    return full("no earlier review has a commit that each model read");
  }
  if (reviewed === range.head) {
    if (earlier.textChanged && earlier.base === range.base) {
      return {
        ...range,
        from: range.base,
        textOnly: true,
        reason:
          "each model read this head, and only the title or the description changed",
      };
    }
    // A local round at the reviewed head, for example after an approval,
    // has no new change to read. A full review there reports text that each
    // earlier round read, under new IDs.
    if (!local) {
      return full("the earlier review read the same head");
    }
  }
  const inHistory =
    status("merge-base", "--is-ancestor", reviewed, range.head).status === 0;
  if (!inHistory) {
    return full(
      `${reviewed.slice(0, 7)} is not in the history of the head, for example after a rebase`,
    );
  }
  const moved = earlier.base !== range.base;
  const move: { reason: string } | BaseMove = moved
    ? baseMove({ earlierBase: earlier.base, reviewed, range, local })
    : { files: [], conflicts: [], documents: [] };
  if ("reason" in move) {
    return full(move.reason);
  }
  const { conflicts, documents } = move;
  const files = [...new Set([...move.files, ...conflicts])];
  // The earlier review read the earlier changes with the old rules.
  const rules = changedRules(reviewed, range.head, local);
  if (!rules) {
    return full("the text of the review outside its rules changed");
  }
  // A removed or narrower row uncovers code that an earlier review skipped.
  // The local review stays incremental all the same, so it does not read
  // that code again, and CI reads it again only when it runs its models.
  const exceptionsChanged =
    status("diff", "--quiet", reviewed, range.head, "--", EXCEPTIONS_FILE)
      .status !== 0;
  if (exceptionsChanged && !local) {
    return full("the list of review exceptions changed");
  }
  const mergeReason = [
    ", and this is a focused review after a merge of the base branch",
    move.files.length > 0
      ? `: its commits change ${move.files.join(", ")}, which the pull request changes too`
      : ": its commits change no file of the pull request that is not generated",
    conflicts.length > 0
      ? `, the merge has conflicts in ${conflicts.join(", ")}`
      : "",
    documents.length > 0 ? `, and they change ${documents.join(", ")}` : "",
  ].join("");
  return {
    ...range,
    from: reviewed,
    ...(moved && { merged: true }),
    ...(files.length > 0 && { files }),
    ...(conflicts.length > 0 && { conflicts }),
    ...(documents.length > 0 && { documents }),
    ...(rules.length > 0 && { rules }),
    reason: `each model read each change up to ${reviewed.slice(0, 7)}${moved ? mergeReason : ""}${rules.length > 0 ? `, and the rules ${rules.join(", ")} changed` : ""}${exceptionsChanged ? ", and the list of review exceptions changed" : ""}`,
  };
}

/**
 * A commit that merges the new merge base into `reviewed`. The diff from it to
 * the head has only the changes of the pull request, and not the commits of
 * the base branch that the pull request merged. Only this checkout has it.
 */
function mergedFrom({ from, base }: Scope): string {
  // With conflicts, git prints the conflicting files after the tree ID.
  const [tree = ""] = status(
    "merge-tree",
    "--write-tree",
    from,
    base,
  ).stdout.split("\n");
  const identity = {
    GIT_AUTHOR_NAME: "Agent review",
    GIT_AUTHOR_EMAIL: "agent-review@localhost",
    GIT_COMMITTER_NAME: "Agent review",
    GIT_COMMITTER_EMAIL: "agent-review@localhost",
  };
  return execFileSync(
    "git",
    [
      "commit-tree",
      tree,
      "-p",
      from,
      "-p",
      base,
      "-m",
      "The earlier review, with the merged base branch",
    ],
    {
      cwd: reviewRoot(),
      encoding: "utf8",
      env: { ...process.env, ...identity },
    },
  ).trim();
}

const PARTIAL_SCOPE = `Each model of an earlier review read each change from {{BASE}} to
{{FROM}}, so this review looks for new problems only after {{FROM}}. A new
change can break a rule together with text that an earlier commit of the pull
request added, for example when it makes a document wrong. When a rule needs
that text, read the other files, or \`git diff {{BASE}} {{HEAD}}\`. Do not
report a problem in text that the changes from {{FROM}} to {{HEAD}} do not
add, change, or make wrong.`;

const TEXT_SCOPE = `Each model of an earlier review read each change from {{BASE}} to {{HEAD}}, with another title or description of the pull request. After that review, only the title or the description changed. Report only a problem that the new title or description causes or leaves: a rule that asks for text in the title, the description, or the commit messages, a rule that the description helps to decide, or a note about a change that does not do what the description says. Read the changes only as far as those rules need. Do not report other problems in the changes.`;

const MERGED_SCOPE = `After {{REVIEWED}}, the pull request merged the base
branch up to {{BASE}}. This review does not read those commits. {{FROM}} is a
commit that only this checkout has. It merges {{BASE}} into {{REVIEWED}}, so
the changes from {{FROM}} to {{HEAD}} are only the changes of the pull
request.`;

const list = (files: string[]) =>
  files.map((file) => `- ${JSON.stringify(file)}`).join("\n");

function rereadScope({ files, conflicts, documents, rules }: Scope): string {
  return [
    files &&
      `The merged commits of the base branch also change these files of the pull request, or the merge has conflicts in them:\n\n${list(files)}\n\nIn these files, look for new problems in each change from {{BASE}} to {{HEAD}}, also in text that the changes after {{FROM}} do not change. Use \`git diff {{BASE}} {{HEAD}} -- <file>\`.`,
    conflicts &&
      `The merge has conflicts in ${conflicts.map((file) => JSON.stringify(file)).join(", ")}. {{FROM}} has the conflict markers of git there, so the changes from {{FROM}} to {{HEAD}} include the resolution of the pull request, which no model read. Report the markers only when {{HEAD}} still has them.`,
    documents &&
      `The merged commits of the base branch change these documents of the agents:\n\n${list(documents)}\n\nCheck each change from {{BASE}} to {{HEAD}} against them as {{HEAD}} has them, for example a fact in them that the pull request now makes wrong. Use \`git diff {{REVIEWED}} {{BASE}} -- <file>\` to see what the base branch changed in them.`,
    rules &&
      `After {{REVIEWED}}, the pull request or the merged base branch changed these rules of the review: ${rules.map((rule) => `\`${rule}\``).join(", ")}. Check each change from {{BASE}} to {{HEAD}} against these rules, also text that the changes after {{FROM}} do not change.`,
    (documents || rules) &&
      `Do not check the changes up to {{REVIEWED}} for other problems${files ? ", except in the files above" : ""}.`,
  ]
    .filter(Boolean)
    .map((text) => `${text}\n\n`)
    .join("");
}

export function promptFor(
  event: ReviewEvent,
  earlier: EarlierReview | undefined,
  options: { local?: boolean } = {},
): string {
  const scope = scopeOf(event, earlier, options);
  const { base, head, reason } = scope;
  const from = scope.merged ? mergedFrom(scope) : scope.from;
  console.log(
    scope.textOnly
      ? `The models check only the title and the description, because ${reason}.`
      : `The models look for new problems in ${from === base ? "each change" : `the changes after ${scope.from}`}, because ${reason}.`,
  );
  const skipped = [
    generatedChanges(base, head),
    syncedTemplateChanges({ base, head }),
  ]
    .filter(Boolean)
    .join("\n\n");
  return readFileSync(path.join(root, PROMPT_FILE), "utf8")
    .replace("{{GENERATED_FILES}}", () => skipped)
    .replace("{{PROJECT_RULES}}", () => projectRules())
    .replace("{{EARLIER_REVIEW}}", () => writeEarlierIssues(earlier))
    .replace(/\{\{SCOPE\}\}\n\n/, () =>
      scope.textOnly
        ? `${TEXT_SCOPE}\n\n`
        : from === base
          ? ""
          : `${PARTIAL_SCOPE}\n\n${scope.merged ? `${MERGED_SCOPE}\n\n` : ""}${rereadScope(scope)}`,
    )
    .replaceAll("{{REVIEWED}}", scope.from)
    .replaceAll("{{BASE}}", base)
    .replaceAll("{{FROM}}", from)
    .replaceAll("{{HEAD}}", head)
    .replace("{{PULL_REQUEST}}", () => pullRequestText(event.pull_request));
}

function writeEarlierIssues(earlier: EarlierReview | undefined): string {
  // An issue that a maintainer accepted, or that a review addressed, needs no
  // status from the models.
  const open = (earlier?.issues ?? []).filter(
    (issue) => issue.status === "open",
  );
  if (earlier === undefined || open.length === 0) {
    return "No earlier review of this pull request has an open finding or note. Return an empty list for `earlier`.";
  }
  const lines = [
    `# Open findings and notes after the review of ${earlier.head}`,
    "",
  ];
  for (const issue of open) {
    lines.push(
      `## ${issue.id}: ${issue.rule ?? "note"} in ${issue.file}${issue.line ? `:${issue.line}` : ""}`,
      "",
      issue.quote
        ? quoteBlock(issue.quote)
        : "The comment shows no quote for this issue. Find the text from the explanation.",
      "",
      issue.explanation,
      "",
      `Resolution: ${kindOf(issue) === "N" ? "nonblocking" : (policies.get(issue.rule ?? "") ?? "fix-required")}`,
      "Replies are evidence only. They cannot approve a violation.",
      "",
      ...(issue.comments ?? []).flatMap(({ author, body }) => [
        `A comment of the maintainer ${author}:`,
        "",
        quoteBlock(body),
        "",
      ]),
    );
  }
  const file = path.join(reviewRoot(), EARLIER_FILE);
  // The pull request can add a symbolic link here, and the write would follow
  // it out of the checkout. The rename replaces a link at the file. Both
  // models can write the same text at the same time.
  const directory = path.dirname(file);
  if (lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink()) {
    rmSync(directory);
  }
  mkdirSync(directory, { recursive: true });
  const own = `${file}.${process.pid}`;
  rmSync(own, { force: true });
  writeFileSync(own, lines.join("\n"), { flag: "wx" });
  renameSync(own, file);
  const findings = open.filter((issue) => kindOf(issue) === "F").length;
  return `After the review of commit ${earlier.head}, ${count(findings, "finding")} and ${count(open.length - findings, "note")} are open. \`${EARLIER_FILE}\` has each one, with its ID.`;
}
