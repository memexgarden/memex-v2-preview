import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import type { TestContext } from "node:test";
import { pullTextHash } from "./agent-review-local-pass.ts";

const env: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Person",
  GIT_AUTHOR_EMAIL: "person@example.test",
  GIT_COMMITTER_NAME: "Person",
  GIT_COMMITTER_EMAIL: "person@example.test",
};
export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
export const TITLE = "Add a file";
export const BODY = "The reason.";
export const pullRequest = (draft: boolean, head: string, body = BODY) =>
  JSON.stringify([
    {
      number: 7,
      draft,
      labels: [],
      html_url: "https://github.com/acme/app/pull/7",
      title: TITLE,
      body,
      head: { sha: head },
    },
  ]);
// What the fake local review writes when it ran with the pull request.
export const withPull = {
  LOCAL_PULL: "7",
  LOCAL_TEXT: JSON.stringify(pullTextHash({ title: TITLE, body: BODY })),
};

export function setup(t: TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pr-ship-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = path.join(dir, "origin.git"),
    upstream = path.join(dir, "upstream"),
    root = path.join(dir, "project"),
    bin = path.join(dir, "bin"),
    calls = path.join(dir, "calls");
  git(dir, "init", "--bare", "--initial-branch=main", origin);
  git(dir, "clone", origin, upstream);
  writeFileSync(path.join(upstream, "file.txt"), "start\n");
  git(upstream, "add", ".");
  git(upstream, "commit", "-m", "Start");
  git(upstream, "push", "origin", "main");
  git(dir, "clone", origin, root);
  git(root, "switch", "-c", "feature/trial");
  mkdirSync(path.join(root, "scripts"));
  for (const file of [
    "pr-ready.ts",
    "pr-remote.ts",
    "pr-ready-checks.ts",
    "pr-ready-evidence.ts",
    "pr-ready-state.ts",
    "ci-inputs.ts",
    "agent-review-local-pass.ts",
    "template-files.ts",
    "github-repository.ts",
    "check-black-box-coverage.ts",
  ]) {
    cpSync(new URL(file, import.meta.url), path.join(root, "scripts", file));
  }
  git(root, "add", ".");
  git(root, "commit", "-m", "Add script");
  git(root, "remote", "set-url", "origin", "git@github.com:acme/app.git");
  git(root, "config", `url.${origin}.insteadOf`, "git@github.com:acme/app.git");
  mkdirSync(bin);
  const fake = (name: string, body: string) => {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}`);
    chmodSync(path.join(bin, name), 0o755);
  };
  fake(
    "pnpm",
    `printf "%s\\n" "$*" >> "$CALLS"
# With MEET, the review and the checks wait for each other, so they pass only
# when they run at the same time.
meet() {
  [ -n "$MEET" ] || return 0
  : > "$MEET/$1"
  i=0
  while [ ! -f "$MEET/$2" ]; do
    i=$((i + 1))
    [ "$i" -gt 100 ] && exit 3
    sleep 0.1
  done
}
if [ "$*" = "$COMMIT_DURING" ]; then
  git commit --allow-empty -q -m During || exit 5
fi
[ "$*" = "$EDIT_DURING" ] && : > during.txt
[ "$*" = "run ci:local:project" ] && [ -n "$BENCHMARK_FLAG" ] && echo "[render-benchmark] REVIEW $BENCHMARK_FLAG"
# Another worktree fetches a newer main during a step.
if [ -n "$MOVE_FILE" ] && [ "$*" = "\${MOVE_DURING:-run ci:checks}" ]; then
  printf "main" > "$UPSTREAM/$MOVE_FILE"
  git -C "$UPSTREAM" add . && git -C "$UPSTREAM" commit -q -m "Move main" && git -C "$UPSTREAM" push -q origin main && git fetch -q origin main || exit 5
fi
if [ "$*" = "run review:local" ]; then
  meet review check
  if [ "\${REVIEW_STATUS:-0}" = 0 ] && [ -n "$AGENT_REVIEW_RESULT" ]; then
    printf '{"head":"%s","base":"%s","pull":%s,"text":%s%s}' "$(git rev-parse HEAD)" "$(git merge-base HEAD origin/main)" "\${LOCAL_PULL:-null}" "\${LOCAL_TEXT:-null}" "\${LOCAL_APPROVED:-}" > "$AGENT_REVIEW_RESULT"
  fi
  exit "\${REVIEW_STATUS:-0}"
fi
case "$*" in "run ci:checks"|"run ci:checks:fast")
  meet check review
  # A test of pr-ready.ts in the checks would get the HEAD of this project.
  [ -n "$PR_READY_HEAD" ] && echo "PR_READY_HEAD reached a check." && exit 4
  # A git status that locks the index writes the new file time to it. During
  # that lock, a commit of the person fails.
  if [ -n "$STALE_INDEX" ]; then
    touch -t 200001010000 file.txt
    before=$(cksum .git/index)
    git status --porcelain
    [ "$before" = "$(cksum .git/index)" ] || { echo "A check locked the index."; exit 4; }
  fi
  [ -n "$FAIL_CHECK" ] && echo "A check failed." && exit 1;;
esac
exit 0
`,
  );
  fake(
    "gh",
    `printf "gh %s\\n" "$*" >> "$CALLS"
# A commit of the person during the GitHub call number COMMIT_GH_CALL that
# contains COMMIT_GH.
if [ -n "$COMMIT_GH" ]; then
  case "$*" in *"$COMMIT_GH"*)
    if [ "$(grep -cF -- "$COMMIT_GH" "$CALLS")" = "\${COMMIT_GH_CALL:-1}" ]; then
      git commit --allow-empty -q -m During || exit 5
    fi;;
  esac
fi
next_response() {
  dir="$1"; fallback="$2"
  if [ -n "$dir" ] && [ -d "$dir" ]; then
    n=$(cat "$dir/count" 2>/dev/null || printf 0)
    n=$((n + 1))
    printf "%s" "$n" > "$dir/count"
    if [ -f "$dir/$n" ]; then cat "$dir/$n"; return; fi
    if [ -f "$dir/default" ]; then cat "$dir/default"; return; fi
  fi
  printf "%s" "$fallback"
}
case "$*" in
"repo view "*) printf "%s" "$VISIBILITY"; [ -z "$FAIL_VISIBILITY" ] || exit 1;;
*"/workflows/ci.yml --jq "*) printf "%s" "\${CI_STATE-active}";;
*"/comments "*) [ -n "$FAIL_POST" ] && exit 1;;
*"/pulls?"*) next_response "$PULLS_SEQ" "$PULLS";;
*"/ci.yml/runs?"*) next_response "$RUNS_SEQ" "$RUNS";;
*"/jobs?"*) printf "%s" "$JOBS";;
*"/issues?"*) printf "[]";;
"api --method GET repos/old/app") printf '{"full_name":"acme/app"}';;
esac
exit 0
`,
  );
  const run = (step: string, extra: Record<string, string> = {}) => {
    const sourceHead = git(root, "rev-parse", "HEAD");
    const result = spawnSync(
      process.execPath,
      ["scripts/pr-ready.ts", ...step.split(" ")],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...env,
          PATH: `${bin}${path.delimiter}${env.PATH}`,
          CALLS: calls,
          UPSTREAM: upstream,
          PULLS: pullRequest(true, sourceHead),
          RUNS: JSON.stringify({
            workflow_runs: [
              {
                id: 11,
                run_number: 12,
                html_url: "https://github.com/acme/app/actions/runs/11",
                pull_requests: [{ number: 7 }],
              },
            ],
          }),
          JOBS: JSON.stringify({
            jobs: ["Browser tests and live start"].map((label) => ({
              name: `${label} (${sourceHead})`,
              status: "completed",
              conclusion: "success",
            })),
          }),
          ...extra,
        },
      },
    );
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const addDraftCI = () => {
    const file = path.join(root, ".github/workflows/ci.yml");
    mkdirSync(path.dirname(file), { recursive: true });
    cpSync(new URL("../.github/workflows/ci.yml", import.meta.url), file);
    git(root, "add", ".github");
    git(root, "commit", "-m", "Add draft CI");
  };
  const passAll = () => {
    for (const step of ["review", "check"]) {
      assert.equal(run(step).status, 0);
    }
  };
  return {
    root,
    origin,
    run,
    addDraftCI,
    passAll,
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""),
    record: () =>
      JSON.parse(readFileSync(path.join(root, ".git/pr-ready.json"), "utf8")),
  };
}

/**
 * After a commit during the GitHub calls: a refusal posts and pushes nothing,
 * and a publication signs off and pushes only the checked commit.
 */
export function assertOnlyCheckedHead({
  x,
  result,
  checked,
  refused,
  published = refused ? "" : checked,
}: {
  x: ReturnType<typeof setup>;
  result: { status: number | null; output: string };
  checked: string;
  refused: boolean;
  published?: string;
}) {
  assert.notEqual(git(x.root, "rev-parse", "HEAD"), checked, result.output);
  assert.equal(result.status, refused ? 1 : 0, result.output);
  assert.deepEqual(
    [...x.calls().matchAll(/agent-review-local-pass head=(\w+)/g)].map(
      ([, sha]) => sha,
    ),
    refused ? [] : [checked],
  );
  assert.equal(
    git(
      x.origin,
      "for-each-ref",
      "--format=%(objectname)",
      "refs/heads/feature/trial",
    ),
    published,
  );
  if (refused) {
    assert.match(result.output, new RegExp(`HEAD changed .*${checked}`));
  }
}
