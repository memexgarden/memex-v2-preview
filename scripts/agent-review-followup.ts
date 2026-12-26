import {
  BOT_LOGINS,
  BOX,
  EDITS_QUERY,
  LINE_PATTERN,
  SENSITIVE_RULES,
} from "./agent-review-constants.ts";
import {
  linesOfQuote,
  quoteIsInFile,
  sameFinding,
} from "./agent-review-findings.ts";
import {
  factsOf,
  permitsApproval,
  rulePermitsApproval,
} from "./agent-review-rules.ts";
import {
  callApi,
  errorMessage,
  flatten,
  isMaintainer,
  kindOf,
} from "./agent-review-shared.ts";
import type {
  ApprovedFinding,
  Changes,
  Finding,
  GithubComment,
  Issue,
  ModelResult,
  Vote,
} from "./agent-review-types.ts";

/**
 * Returns each issue after this review, and the changes since the earlier
 * review. An issue keeps the status that each model gave it, with the reason,
 * so that the comments can show where the models disagree.
 *
 * An open issue is addressed when each model that gave it a status says it is
 * addressed. When its quote is not in its file now, it is also addressed with
 * no status from any model, unless a model failed and so could not check it. A
 * model that says it is open, or reports it again, keeps it open without the
 * quote, because an edit of the quoted line can leave the problem in place. A
 * finding of the script is addressed when the script does not report it again.
 * Otherwise an issue that a maintainer accepted is accepted. An addressed
 * issue that a model reports again is open again. A finding or a note that no
 * issue covers gets the next ID of its kind. `head` is the newest commit at
 * which the issue was open and its file had the quote. Links use it with the
 * line.
 */
export function followUp({
  issues,
  generated,
  synced = new Set<string>(),
  findings,
  notes,
  models,
  accepted,
  approvedFindings = [],
  review,
  head,
}: {
  issues: Issue[];
  generated: Set<string>;
  synced?: Set<string> | undefined;
  findings: Finding[];
  notes: Finding[];
  models: ModelResult[];
  accepted: Map<string, string | undefined>;
  approvedFindings?: ApprovedFinding[] | undefined;
  review: number;
  head: string;
}): { issues: Issue[]; changes: Changes } {
  const answered = models.filter((model) => model.state === "ok");
  const modelFailed = models.some((model) => model.state === "failed");
  // The findings and notes that report each issue again, by its ID.
  const reported = new Map<string, Finding[]>();
  const unmatched: (Finding & { kind: "F" | "N" })[] = [];
  const groups: ["F" | "N", Finding[]][] = [
    ["F", findings],
    ["N", notes],
  ];
  for (const [kind, items] of groups) {
    for (const item of items) {
      // A finding of another rule on the same text is another problem. An
      // accepted issue must not take it, or the acceptance passes a fix.
      const match = issues.find(
        (issue) =>
          kindOf(issue) === kind &&
          issue.rule === item.rule &&
          sameFinding(issue, item),
      );
      if (match) {
        reported.set(match.id, [...(reported.get(match.id) ?? []), item]);
      } else {
        unmatched.push({ ...item, kind });
      }
    }
  }
  const changes: Changes = {
    fixed: [],
    accepted: [],
    added: [],
    reopened: [],
    disagree: [],
  };
  const next = issues.map((issue): Issue => {
    const reports = reported.get(issue.id) ?? [];
    const again = reports.length > 0;
    const checkable = issue.quote && !SENSITIVE_RULES.has(issue.rule);
    const quoteGone = checkable && !quoteIsInFile(issue);
    // A new report quotes text that the file has now. Without one, the issue
    // keeps its line at the last commit that had the quote, because a later
    // commit can have deleted the file.
    const located = quoteGone ? reports[0] : issue;
    const now = () => ({
      ...factsOf(issue),
      models: [
        ...new Set([
          ...issue.models,
          ...reports.flatMap((report) => report.models),
        ]),
      ],
      ...(located && {
        head,
        quote: located.quote,
        line: checkable ? linesOfQuote(located).start : issue.line,
      }),
    });
    if (issue.status === "fixed") {
      if (!again) {
        return issue;
      }
      const reopened: Issue = {
        ...now(),
        status: "open",
        reopened: review,
        reason: "A model reports it again.",
      };
      changes.reopened.push(reopened);
      return reopened;
    }
    const votes = answered.map((model): Vote => {
      const status = model.statuses.find(({ id }) => id === issue.id);
      return { model: model.name, ...status };
    });
    const statuses = votes.filter((vote) => vote.status);
    const fix = (reason: string): Issue => {
      const fixed: Issue = {
        ...factsOf(issue),
        status: "fixed",
        fixedIn: review,
        reason,
        votes,
      };
      changes.fixed.push(fixed);
      return fixed;
    };
    if (generated.has(issue.file) && !SENSITIVE_RULES.has(issue.rule)) {
      return fix("The file is generated, so the review skips it.");
    }
    if (synced.has(issue.file) && !SENSITIVE_RULES.has(issue.rule)) {
      return fix("The file came from a template sync, so the review skips it.");
    }
    if (issue.models.includes("script") && !again) {
      return fix("The script does not report it now.");
    }
    const heldOpen =
      again || statuses.some((vote) => vote.status !== "addressed");
    if (quoteGone && !heldOpen && (statuses.length > 0 || !modelFailed)) {
      return fix("The quoted text is not in the file now.");
    }
    if (!heldOpen && statuses.length > 0) {
      return fix("Each model that checked it says that it is addressed.");
    }
    const matchedApproval = approvedFindings.find(
      (approval) =>
        approval.rule === issue.rule && sameFinding(issue, approval),
    );
    if (permitsApproval(issue) && (accepted.has(issue.id) || matchedApproval)) {
      const item: Issue = {
        ...now(),
        status: "accepted",
        acceptedBy: accepted.has(issue.id)
          ? accepted.get(issue.id)
          : matchedApproval?.login,
        acceptedIn: issue.status === "accepted" ? issue.acceptedIn : review,
      };
      if (issue.status !== "accepted") {
        changes.accepted.push(item);
      }
      return item;
    }
    if (issue.status === "accepted") {
      const item: Issue = {
        ...now(),
        status: "open",
        reopened: review,
        reason: permitsApproval(issue)
          ? "A maintainer cleared its box."
          : "This rule requires a fix and does not permit acceptance.",
      };
      changes.reopened.push(item);
      return item;
    }
    const item: Issue = {
      ...now(),
      status: "open",
      votes,
      ...(again
        ? { reason: "A model reported it again." }
        : statuses.length === 0
          ? {
              reason: quoteGone
                ? "The quoted text is not in the file now, but a model failed and no model gave a status for it."
                : "No model gave a status for it.",
            }
          : quoteGone && {
              reason:
                "The quoted text is not in the file now, but a model says that the issue is open.",
            }),
    };
    if (new Set(statuses.map((status) => status.status)).size > 1) {
      changes.disagree.push(item);
    }
    return item;
  });
  const highest = (kind: "F" | "N") =>
    Math.max(
      0,
      ...issues
        .filter((issue) => kindOf(issue) === kind)
        .map((issue) => Number(issue.id.slice(1))),
    );
  const numbers = { F: highest("F"), N: highest("N") };
  const newlyAccepted: Issue[] = [];
  for (const { kind, ...item } of unmatched) {
    numbers[kind] += 1;
    const id = `${kind}${numbers[kind]}`;
    const matchedApproval =
      kind === "F"
        ? approvedFindings.find(
            (approval) =>
              approval.rule === item.rule && sameFinding(item, approval),
          )
        : undefined;
    if (matchedApproval && rulePermitsApproval(item.rule)) {
      const acceptedItem: Issue = {
        ...item,
        id,
        status: "accepted",
        found: review,
        head,
        acceptedBy: matchedApproval.login,
        acceptedIn: review,
      };
      changes.accepted.push(acceptedItem);
      newlyAccepted.push(acceptedItem);
    } else {
      changes.added.push({
        ...item,
        id,
        status: "open",
        found: review,
        head,
      });
    }
  }
  return { issues: [...next, ...changes.added, ...newlyAccepted], changes };
}

interface BoxChange {
  key: string;
  checked: boolean;
  login: string | undefined;
  at: string;
}

interface Version {
  at: string;
  editor: string | undefined;
  body: string;
}

const boxesOf = (body: string) =>
  new Map(
    [...body.matchAll(BOX)].map(([, mark, id]): [string, boolean] => [
      id ?? "",
      mark === "x",
    ]),
  );

/**
 * Returns each check or clear of a box that a maintainer made, from the
 * versions of a comment, oldest first. The key of a box is the ID of its
 * issue.
 */
function boxChanges(versions: Version[]): BoxChange[] {
  return versions.flatMap(({ editor, at, body }, index) => {
    const earlier = versions[index - 1];
    if (index === 0 || !earlier || !isMaintainer(editor)) {
      return [];
    }
    const before = boxesOf(earlier.body);
    return [...boxesOf(body)]
      .filter(
        ([key, checked]) => before.has(key) && before.get(key) !== checked,
      )
      .map(([key, checked]) => ({ key, checked, login: editor, at }));
  });
}

interface UserContentEdits {
  userContentEdits?: {
    nodes?: {
      editedAt: string;
      editor?: { login: string } | null;
      diff?: string | null;
    }[];
  };
}

interface EditsAnswer {
  data?: {
    comment?: UserContentEdits | null;
    repository?: {
      pullRequest?: {
        reviewThreads?: {
          nodes?: {
            comments: {
              nodes: (UserContentEdits & {
                author?: { login: string } | null;
                body: string;
              })[];
            };
          }[];
        };
      };
    };
  };
}

// GitHub gives the newest version first, and the oldest is the comment as
// it was posted.
const versionsOf = (node: UserContentEdits | null | undefined): Version[] =>
  (node?.userContentEdits?.nodes ?? [])
    .map(({ editedAt, editor, diff }) => ({
      at: editedAt,
      editor: editor?.login,
      body: diff ?? "",
    }))
    .toReversed();

/**
 * Returns the maintainer who accepted each issue, by its ID. A maintainer
 * accepts an issue with its box in the master comment or in its line
 * comment, and clears the box to take the acceptance back. Each review edits
 * the master comment, and stores each acceptance from before its edit, so
 * only the changes after the newest edit of the bot count, and the newest
 * change wins. A box that another person checks accepts nothing.
 */
export function acceptances({
  repository,
  number,
  issues,
  master,
}: {
  repository: string;
  number: number;
  issues: Issue[];
  master: GithubComment | undefined;
}): Map<string, string | undefined> {
  const accepted = new Map(
    issues
      .filter((issue) => issue.status === "accepted" && permitsApproval(issue))
      .map((issue): [string, string | undefined] => [
        issue.id,
        issue.acceptedBy,
      ]),
  );
  if (!master) {
    return accepted;
  }
  const [owner, name] = repository.split("/");
  let data: EditsAnswer["data"];
  try {
    data = callApi<EditsAnswer>({
      method: "POST",
      route: "graphql",
      body: {
        query: EDITS_QUERY,
        variables: { comment: master.node_id, owner, name, number },
      },
    })?.data;
  } catch (error) {
    console.log(
      `::warning title=Agent review::GitHub did not give the versions of the comments, so the review sees no new acceptance: ${flatten(errorMessage(error)).slice(0, 300)}`,
    );
    return accepted;
  }
  const masterVersions = versionsOf(data?.comment);
  const since =
    masterVersions.filter(({ editor }) => BOT_LOGINS.has(editor)).at(-1)?.at ??
    master.created_at;
  const lineChanges = (
    data?.repository?.pullRequest?.reviewThreads?.nodes ?? []
  ).flatMap((thread) => {
    const line = thread.comments.nodes[0];
    const id = line?.body.match(LINE_PATTERN)?.[1];
    if (!line || !id || !BOT_LOGINS.has(line.author?.login)) {
      return [];
    }
    return boxChanges(versionsOf(line)).filter(({ key }) => key === id);
  });
  const ids = new Set(
    issues
      .filter((issue) => issue.status !== "fixed" && permitsApproval(issue))
      .map(({ id }) => id),
  );
  const changes = [...boxChanges(masterVersions), ...lineChanges]
    .filter(({ key, at }) => ids.has(key) && since !== undefined && at > since)
    .toSorted((one, other) => one.at.localeCompare(other.at));
  for (const { key, checked, login, at } of changes) {
    console.log(
      `${login} ${checked ? "checked" : "cleared"} the box of ${key} at ${at}.`,
    );
    if (checked) {
      accepted.set(key, login);
    } else {
      accepted.delete(key);
    }
  }
  return accepted;
}
