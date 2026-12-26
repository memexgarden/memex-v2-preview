// The summary of `pnpm run review:local --pr <number>`: one text with all of
// the feedback, which a maintainer edits and posts.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { LocalState } from "./agent-review-local-state.ts";
import type { PullInfo } from "./agent-review-pull.ts";
import { permitsApproval } from "./agent-review-rules.ts";
import {
  escapeOutsideCode,
  flatten,
  kindOf,
  quoteBlock,
} from "./agent-review-shared.ts";
import type { Issue } from "./agent-review-types.ts";
import { isOpen, viewOf } from "./agent-review-view.ts";

export function shareBody({
  repository,
  pull,
  state,
}: {
  repository: string;
  pull: PullInfo;
  state: LocalState;
}): string {
  const view = viewOf({
    repository,
    number: pull.number,
    head: state.head,
    issues: state.issues,
    reviews: state.reviews,
  });
  const section = (title: string, issues: Issue[]): string[] =>
    issues.length === 0
      ? []
      : [
          `### ${title}`,
          "",
          ...issues.flatMap((issue) => [
            `**${view.title(issue)}** in ${view.link(issue)}`,
            "",
            ...(view.showsQuote(issue) && issue.quote
              ? [quoteBlock(issue.quote), ""]
              : []),
            escapeOutsideCode(flatten(issue.explanation)),
            "",
          ]),
        ];
  const open = state.issues.filter(isOpen);
  const findings = open.filter((issue) => kindOf(issue) === "F");
  const required = findings.filter((issue) => !permitsApproval(issue));
  const decisions = findings.filter(permitsApproval);
  return [
    `This is the review of ${state.head} for \`${pull.base.ref}\`. ${findings.length === 0 ? "It asks for no change." : "It has all of the feedback, so one update can answer it."}`,
    "",
    ...section("Please change", required),
    ...section("A maintainer decides", decisions),
    ...section(
      "Optional",
      open.filter((issue) => kindOf(issue) === "N"),
    ),
    ...(findings.length === 0
      ? []
      : [
          "### Next step",
          "",
          "Push the changes to this pull request, and comment when it is ready for the next review. If you prefer that a maintainer finishes it, reply with your consent. The new pull request then links to this one, keeps your commits or names you in a `Co-authored-by` line, and closes this one.",
          "",
        ]),
    "A continuation on another branch is still a contribution from outside. A person must review all of its changes before the merge. This review does not replace that.",
    "",
  ].join("\n");
}

/** Writes the text to a new file, so that no run replaces an edited one. */
export function writeShareFile(stateFile: string, body: string): string {
  for (let version = 1; ; version++) {
    const file = stateFile.replace(/\.json$/, `-summary-${version}.md`);
    if (!existsSync(file)) {
      writeFileSync(file, body);
      return file;
    }
    if (readFileSync(file, "utf8") === body) {
      return file;
    }
  }
}
