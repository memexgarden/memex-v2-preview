// The sign-off of a local review. `pnpm run review:local` writes its result,
// `pnpm run pr:ship` posts the marker on the pull request, and the plan of the
// "Agent review" workflow reads it. This module imports no other script, so
// that `scripts/pr-ready.ts` can use it alone.
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

export const LOCAL_PASS_MARKER = "<!-- agent-review-local-pass ";
const LOCAL_PASS_FIELDS =
  /^<!-- agent-review-local-pass head=([0-9a-f]{40,64}) base=([0-9a-f]{40,64}) text=([0-9a-f]{64})(?: approved=(\S+))? -->/;

export interface LocalApproval {
  rule: string;
  file: string;
  line: number;
  quote: string;
  explanation: string;
}

/**
 * What `review:local` writes when each model gave a result and no finding is
 * open. `pull` is null when the branch had no open pull request, so the
 * review could not check the rules about the description.
 */
export interface LocalReviewResult {
  head: string;
  base: string;
  pull: number | null;
  text: string | null;
  approved?: LocalApproval[] | undefined;
}

export interface LocalPass {
  head: string;
  base: string;
  text: string;
  approved?: LocalApproval[] | undefined;
}

/**
 * A hash of the title and the description, so that a sign-off is void after
 * an edit of either. A missing text counts as an empty one.
 */
export const pullTextHash = ({
  title,
  body,
}: {
  title?: string | null | undefined;
  body?: string | null | undefined;
}): string =>
  createHash("sha256")
    .update(JSON.stringify([title ?? "", body ?? ""]))
    .digest("hex");

const packApproved = (approved: LocalApproval[]): string =>
  gzipSync(JSON.stringify(approved)).toString("base64");

function unpackApproved(text: string | undefined): LocalApproval[] | undefined {
  if (!text) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(
      gunzipSync(Buffer.from(text, "base64")).toString("utf8"),
    );
    if (!Array.isArray(parsed)) {
      return undefined;
    }
    const items = parsed.filter(
      (entry): entry is LocalApproval =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as LocalApproval).rule === "string" &&
        typeof (entry as LocalApproval).file === "string" &&
        typeof (entry as LocalApproval).line === "number" &&
        typeof (entry as LocalApproval).quote === "string" &&
        typeof (entry as LocalApproval).explanation === "string",
    );
    return items.length > 0 ? items : undefined;
  } catch {
    return undefined;
  }
}

export function localPassBody({
  head,
  base,
  text,
  approved,
}: LocalPass): string {
  const list = approved?.length ? approved : undefined;
  const marker = `${LOCAL_PASS_MARKER}head=${head} base=${base} text=${text}${list ? ` approved=${packApproved(list)}` : ""} -->`;
  const lines = [
    marker,
    `\`pnpm run review:local\` passed at ${head}, with this title and description. For this head, the agent review runs only the checks of its scripts.`,
  ];
  if (list) {
    lines.push(
      "",
      "Maintainer-approved findings in this local review:",
      ...list.map(
        (item) => `- \`${item.rule}\` in \`${item.file}:${item.line}\``,
      ),
    );
  }
  return lines.join("\n");
}

export function parseLocalPass(
  body: string | undefined,
): LocalPass | undefined {
  const match = body?.match(LOCAL_PASS_FIELDS);
  if (!match) {
    return undefined;
  }
  const approved = unpackApproved(match[4]);
  return {
    head: match[1]!,
    base: match[2]!,
    text: match[3]!,
    ...(approved && { approved }),
  };
}
