import { execFileSync } from "node:child_process";
import {
  BOT_LOGINS,
  DEPENDENCY_BOTS,
  ISSUE_ID,
  LABEL,
  LINE_PATTERN,
  MARKER_FIELDS,
  MASTER_MARKER,
  OLD_FINDINGS_PATTERN,
  OLD_MARKER,
  REVIEW_ACTIONS,
} from "./agent-review-constants.ts";
import {
  LOCAL_PASS_MARKER,
  parseLocalPass,
  pullTextHash,
} from "./agent-review-local-pass.ts";
import { sameFinding } from "./agent-review-findings.ts";
import { permitsApproval, reviewIssues } from "./agent-review-rules.ts";
import {
  count,
  isMaintainer,
  kindOf,
  pack,
  readEvent,
  readPages,
  stateOf,
  unpack,
  writeOutputs,
} from "./agent-review-shared.ts";
import type {
  EarlierReview,
  GithubComment,
  Issue,
  LocalSignOff,
  MaintainerComment,
  ReviewEvent,
} from "./agent-review-types.ts";

/**
 * A pull request that had its reviews before the master comment existed has
 * one comment for each review. The newest of them has the issues that the
 * next review must keep.
 */
export function reviewComment({
  repository,
  number,
}: {
  repository: string;
  number: number;
}): GithubComment | undefined {
  const comments = readPages<GithubComment[]>(
    `repos/${repository}/issues/${number}/comments?per_page=100`,
  )
    .flat()
    .filter((comment) => comment.user?.login === "github-actions[bot]");
  return (
    comments.find((comment) => comment.body.startsWith(MASTER_MARKER)) ??
    comments.filter((comment) => comment.body.startsWith(OLD_MARKER)).at(-1)
  );
}

export function plan(): void {
  const event = readEvent();
  const pull = event.pull_request;
  let mode = "skip";
  if (pull.draft) {
    console.log("The pull request is a draft.");
  } else if (DEPENDENCY_BOTS.has(pull.user.login)) {
    console.log(`${pull.user.login} opened the pull request.`);
  } else if (event.action !== undefined && REVIEW_ACTIONS.has(event.action)) {
    mode = "review";
  } else if (event.label?.name === LABEL) {
    mode = "label";
  } else {
    console.log(`A "${event.action}" event changes nothing for the review.`);
  }
  let earlier = mode === "skip" ? "" : earlierReview(event);
  // `review:sign-off` adds the label, because a comment starts no check. After
  // a verdict on the head, the label reads the boxes of that verdict.
  const boxes =
    mode === "label" && unpack<EarlierReview>(earlier)?.head === pull.head.sha;
  const signOff =
    mode === "skip" || boxes ? undefined : localSignOff(event, earlier);
  if (signOff) {
    mode = "local";
  } else if (mode === "label") {
    earlier = "";
  } else if (mode === "review" && isFork(event)) {
    console.log(
      "The pull request is from a fork, so no model of CI reads it. A maintainer signs off the review.",
    );
    mode = "fork";
  }
  console.log(`Mode: ${mode}`);
  writeOutputs({
    mode,
    earlier,
    local: signOff ? pack(signOff) : "",
  });
}

// A deleted fork gives no repository.
const isFork = ({ pull_request, repository }: ReviewEvent): boolean =>
  pull_request.head.repo?.full_name !== repository.full_name;

const refuse = (reason: string): undefined => {
  console.log(
    `The sign-off of the local review does not count, because ${reason}.`,
  );
  return undefined;
};

/**
 * The sign-off of `pnpm run pr:ship` or `pnpm run pr:push` for this head: a
 * comment of a maintainer that `review:local` passed at the head, on the same
 * merge base, and with the same title and description. Then the models do not
 * run, and the verdict runs only the checks of the scripts (and records any
 * permitted approvals carried in the sign-off). An edited comment does not
 * count, because a person with write access can edit the comment of another
 * person. An open finding of a model in the master comment that the sign-off
 * does not approve still needs the models.
 */
function localSignOff(
  event: ReviewEvent,
  earlier: string,
): LocalSignOff | undefined {
  const repository = event.repository.full_name;
  const pull = event.pull_request;
  const comment = readPages<GithubComment[]>(
    `repos/${repository}/issues/${pull.number}/comments?per_page=100`,
  )
    .flat()
    .filter(
      (item) =>
        isMaintainerComment(item) &&
        item.body.startsWith(LOCAL_PASS_MARKER) &&
        item.created_at === item.updated_at,
    )
    .findLast((item) => parseLocalPass(item.body)?.head === pull.head.sha);
  const pass = parseLocalPass(comment?.body);
  if (!comment || !pass) {
    return undefined;
  }
  if (pass.text !== pullTextHash(pull)) {
    return refuse(
      "the title or the description changed after the local review",
    );
  }
  const base = mergeBase({
    repository,
    base: pull.base.sha,
    head: pull.head.sha,
  });
  if (pass.base !== base) {
    return refuse(
      `the local review had the merge base ${pass.base.slice(0, 7)}, and the pull request has ${base?.slice(0, 7) ?? "no merge base that GitHub gave"}`,
    );
  }
  const open = (unpack<EarlierReview>(earlier)?.issues ?? []).filter(
    (issue) =>
      issue.status === "open" &&
      kindOf(issue) === "F" &&
      !issue.models.includes("script") &&
      !(
        permitsApproval(issue) &&
        pass.approved?.some(
          (approval) =>
            approval.rule === issue.rule && sameFinding(issue, approval),
        )
      ),
  );
  if (open.length > 0) {
    return refuse(
      `the master comment has ${count(open.length, "open finding")} of the models`,
    );
  }
  const login = comment.user?.login ?? "";
  console.log(
    `${login} signed off the local review of ${pull.head.sha}, so the models do not run.`,
  );
  return {
    login,
    url: comment.html_url ?? "",
    ...(pass.approved?.length && { approved: pass.approved }),
  };
}

// One request with no pages. The answer also lists the commits and the
// files, and only the merge base is needed.
export function mergeBase({
  repository,
  base,
  head,
}: {
  repository: string;
  base: string;
  head: string;
}): string | undefined {
  try {
    return JSON.parse(
      execFileSync(
        "gh",
        [
          "api",
          "--method",
          "GET",
          `repos/${repository}/compare/${base}...${head}?per_page=1`,
        ],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      ),
    ).merge_base_commit?.sha;
  } catch {
    return undefined;
  }
}

function earlierReview(event: ReviewEvent): string {
  const repository = event.repository.full_name;
  const { number } = event.pull_request;
  const comment = reviewComment({ repository, number });
  const [, head, , reviewed, base] = comment?.body.match(MARKER_FIELDS) ?? [];
  if (!comment || !head) {
    return "";
  }
  const master = comment.body.startsWith(MASTER_MARKER);
  const issues = reviewIssues(
    master
      ? (stateOf(comment.body)?.issues ?? [])
      : oldIssues({ body: comment.body, head }),
  );
  const open = issues.filter((issue) => issue.status === "open").length;
  const comments = maintainerComments({ repository, number });
  console.log(
    `${master ? "The master comment" : `The comment of the review of ${head}`} has ${count(open, "open issue")}.`,
  );
  return pack({
    head,
    comment: comment.id,
    master,
    issues: issues.map((issue) => {
      const written = comments.get(issue.id);
      return written ? { ...issue, comments: written } : issue;
    }),
    reviewed,
    base,
  });
}

const isMaintainerComment = ({ user }: GithubComment) =>
  isMaintainer(user?.login) && !BOT_LOGINS.has(user?.login);

/**
 * What the maintainers wrote about each issue: a reply to its line comment, or
 * a comment on the pull request that names its ID.
 */
function maintainerComments({
  repository,
  number,
}: {
  repository: string;
  number: number;
}): Map<string, MaintainerComment[]> {
  const written = new Map<string, MaintainerComment[]>();
  const add = (id: string, { user, body }: GithubComment) =>
    written.set(id, [
      ...(written.get(id) ?? []),
      { author: user?.login ?? "", body },
    ]);
  const lineComments = readPages<GithubComment[]>(
    `repos/${repository}/pulls/${number}/comments?per_page=100`,
  ).flat();
  const issueOfLine = new Map(
    lineComments.flatMap((comment): [number, string][] => {
      const id = comment.body?.match(LINE_PATTERN)?.[1];
      return id && BOT_LOGINS.has(comment.user?.login)
        ? [[comment.id, id]]
        : [];
    }),
  );
  for (const comment of lineComments.filter(isMaintainerComment)) {
    const id =
      comment.in_reply_to_id === undefined
        ? undefined
        : issueOfLine.get(comment.in_reply_to_id);
    if (id) {
      add(id, comment);
    }
  }
  const pullComments = readPages<GithubComment[]>(
    `repos/${repository}/issues/${number}/comments?per_page=100`,
  ).flat();
  for (const comment of pullComments.filter(isMaintainerComment)) {
    for (const id of new Set(comment.body?.match(ISSUE_ID) ?? [])) {
      add(id, comment);
    }
  }
  return written;
}

/** The comment of an older review stores its findings, with these fields. */
type OldFinding = Omit<Issue, "id" | "status" | "found" | "head"> & {
  number: number;
  accepted?: string | undefined;
};

/**
 * Before the master comment, each review posted a comment that stored its
 * open findings. The next review gives them IDs, and posts the master
 * comment. A box that a maintainer checked after that comment does not count.
 */
function oldIssues({ body, head }: { body: string; head: string }): Issue[] {
  return (
    unpack<OldFinding[]>(body.match(OLD_FINDINGS_PATTERN)?.[1]) ?? []
  ).map(({ number, accepted, ...finding }): Issue => ({
    ...finding,
    id: `F${number}`,
    found: 1,
    head,
    ...(accepted
      ? { status: "accepted", acceptedBy: accepted, acceptedIn: 1 }
      : { status: "open" }),
  }));
}
