import {
  readSavedRecord,
  writeSavedRecord,
  type CheckRecord,
  type PassedHeads,
  type PassedInputs,
} from "./pr-ready-checks.ts";
import { fail, git } from "./template-files.ts";

export const root = process.cwd();
export const command = (...args: string[]) => git({ root, args });

export const clean = () => {
  if (command("status", "--porcelain").stdout) {
    fail("Commit the changes first. The working tree is not clean.");
  }
};
export const head = () => command("rev-parse", "HEAD").stdout;
export const containsMain = () =>
  git({
    root,
    args: ["merge-base", "--is-ancestor", "origin/main", "HEAD"],
    allowFailure: true,
  }).status === 0;
export const recordFile = () =>
  command("rev-parse", "--git-path", "pr-ready.json").stdout;
export function recordOfHead(): CheckRecord | undefined {
  const value = readSavedRecord(recordFile());
  return value?.head === head() ? value : undefined;
}
// A step writes its result for the HEAD at which it started, not for the HEAD
// of the moment of the write.
export function recordAt<Name extends keyof CheckRecord["checks"]>({
  sourceHead,
  name,
  result,
  passedInputs,
  passedHeads,
}: {
  sourceHead: string;
  name: Name;
  result: CheckRecord["checks"][Name];
  passedInputs?: PassedInputs;
  passedHeads?: PassedHeads;
}) {
  writeSavedRecord({
    file: recordFile(),
    head: sourceHead,
    name,
    result,
    ...(passedInputs !== undefined ? { passedInputs } : {}),
    ...(passedHeads !== undefined ? { passedHeads } : {}),
  });
}
export function record<Name extends keyof CheckRecord["checks"]>(
  name: Name,
  result: CheckRecord["checks"][Name],
) {
  recordAt({ sourceHead: head(), name, result });
}
// A commit or an edit during a step changes what the step checked, so its
// result is not valid for the new state.
export function requireUnchanged(sourceHead: string) {
  if (head() !== sourceHead || command("status", "--porcelain").stdout) {
    fail(
      `HEAD or the working tree changed after the step started at ${sourceHead}. No pass is recorded for the new state. Commit the changes, then run the step again.`,
    );
  }
}
