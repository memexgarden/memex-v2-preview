# Agent review of pull requests

[Agent review](../../scripts/agent-review.ts) checks ready pull requests,
including maintainer changes. Drafts wait until ready. Renovate and Dependabot
skip review. Claude Code and Codex check
[general rules](../../.agents/review/prompt.md) that need judgment. Automate
everything else with scripts, lint or tests. Scripts report new documents and
plan lines under `docs/agents/` and changes to `lint.project.json` or project
`reversals.md` and `review-exceptions.md`.

Models receive the generated paths. The verdict filters findings and notes. Mark
generated paths `linguist-generated` in `.gitattributes`. Report generation
problems against source or configuration. When sync advances
`template-version.json`, review excludes previously reviewed `templateOwned`
changes except `ownPaths`. Project files remain in scope. Both exclusions retain
`secret` and `private-data` checks across every commit, even for later
deletions. Quotes can match any commit. To prevent email leaks, affected files
get no quotes or line comments.

## Rules and results

Add project rules to `.agents/review/project-rules.md`. Sync supplies it once if
missing. See [single-purpose](ci.md#pull-request-intent). The model reads from
the first `###` heading. Use a unique ID, policy, reporting criteria and
example.

```md
### release-note

Resolution: fix-required

The pull request changes text that a user sees, and its description has no line
that starts with "Release note:". Quote the changed text.
```

`Resolution: maintainer-approval` allows exceptions. Invalid or missing policies
require fixes. Project rules cannot override general rules. Only `new-document`
and `decision-change` allow approval among general rules. Rule files determine
policy. Required fixes have no checkbox. Revoking permission reopens prior
acceptances.

- Open findings (`F3`) and failed configured models block the check. Notes
  (`N2`, up to three per model) are optional. Unknown rules and quotes absent
  from the named file are discarded.
- IDs persist. A finding keeps the ID of an earlier issue with the same kind,
  file and rule when one quote contains the other, also on another line. It
  stays accepted, or an addressed issue opens again. Another rule on the same
  text, or text outside the earlier quote, gets a new ID and blocks.
- The master comment stores issues, review history, model results, token counts
  and Claude turns and estimated API cost. Codex supplies no cost. Older reviews
  migrate open findings starting at `F1` without prior checkbox choices.
- Only new issues on added lines receive linked line comments. The review uses
  Comment because the check already blocks merging. Verified fixes replace
  checkboxes with reasons. Resolving threads is optional. Later reviews notify
  subscribers with linked summaries of new, resolved, reopened and disputed
  issues. Failure to hide a superseded summary produces a warning.
- Models recheck open issues. Only line replies or comments naming IDs from
  members of `TEMPLATE_MAINTAINERS` count. An issue is resolved when each model
  that gives it a status says "addressed". A missing quote resolves it only when
  no model says that it is open. If a model failed, it also needs a status from
  the other model. One open vote or a renewed report keeps it open, also without
  its quote. Renewed reports reopen resolved issues. Master entries show each
  model's reasoning. Replies and code comments can explain errors but cannot
  approve exceptions.

### Approved exceptions in the code

Without a list, each review reports again a place that a person already
accepted. `docs/agents/project/review-exceptions.md` lists the places that break
a rule on purpose. Create it with the first exception. It has one table with the
columns Code, Where, What and Why it stays, and one row for each exception, with
a code such as `RX-01`.

A comment `Reviewed: RX-01` marks each place, or the code at the end of its
`// Effect:` comment. A row covers only the marked places in the files that its
Where names, so new code at another place follows the rules. The review skips
what a row covers and reports code that goes beyond its row under the rule it
breaks. The `reviewed-exception` rule reports a code without a row. An exception
for the whole project is a [reversal](README.md#reverse-a-decision), which the
coding agents also read. When the reason no longer applies, fix the code and
remove the row and its comments. Only a person changes the list (`personOnly`).
The script reports each added row, and a maintainer accepts it.

## What a model can read

The text of a pull request can try to steer a model, so the programs enforce
these limits in CI and locally.

- `agent-review-guard.ts` answers each tool call of Claude Code. It permits
  tracked files of the reviewed checkout, `git diff`, `git log`, `git show` and
  `git grep` with listed options, and nothing else. Without an answer, Claude
  Code refuses the call.
- Codex runs its commands in a sandbox that reads only the checkout, its Git
  history and installed programs. It denies files such as `.env` and has no
  network.
- Neither model loads the settings, hooks, `AGENTS.md`, skills or MCP servers of
  the pull request. Each gets a short list of variables, and no GitHub token.

CI runs the workflow, the scripts and the rules of the default branch, and reads
the pull request as data. So a change of the review or its rules applies after
its merge. GitHub reads the `pull_request_target` trigger from the default
branch. So the pull request that brings this workflow to a project gets no
"Agent review" check. Review it with `pnpm run review:local`. When the project
requires the check, an administrator must allow that one merge in the ruleset,
because administrators cannot bypass a ruleset by default.

No model of CI reads a pull request from a fork, because the job would give it
a login. Its check fails until a maintainer reviews it
[locally](#pull-requests-from-outside) and signs off.

## Review scope

Models read the title, description and commit messages. Text edits reach CI
review on the next push. The master comment tracks the latest commit each model
read. Review searches subsequent commits for new issues, retaining earlier
context. A new change can make earlier text wrong, so a finding on text that
the new commits do not change still blocks under a new ID when it matches no
earlier issue. After a failure, each model resumes from the last commit it read.

Rebases and force pushes require full review. So does a base merge when the
new base does not follow the earlier one or git cannot list the conflicts,
and a change to `docs/agents/project/review-exceptions.md` or to
`.agents/review/` outside its rules. Any other base merge gets a focused
review: a synthetic merge of the base into the reviewed commit excludes
upstream changes, and the scope reason says that the review is focused. The
models reread the full pull request change of each file that the base also
changes and of each file with a merge conflict, because the resolution is new
code. They check the pull request changes against each `docs/agents/` document
that the base changes. Generated files are excluded from these checks. When
the pull request or the base adds or changes rules, models recheck all changes
against those rules only.

## Approval

Only `TEMPLATE_MAINTAINERS` logins can accept eligible findings and notes.
GitHub author association grants no permission. A maintainer checks or clears
the master or line checkbox to accept or reopen. Only maintainer edits after the
latest review update count. Acceptance persists until cleared. Fixes take
precedence.

The next review applies decisions. Anyone can add `agent-review-accepted` for
immediate reevaluation without models. The job removes the label. The label also
makes the check read a new sign-off. Missing stored
details require another review. Required fixes and failed reviews still block.

With owner authorization, run
`pnpm run review:approve [--local] [--pr <number>] <IDs>` with the maintainer's
`gh` login. For completed CI review at the head it checks boxes and applies the
label. It saves approvals locally if local review of the head is complete and no
CI review of that head exists. Use `--local` to select local review or `--pr` to
select CI. Both together select the review of `review:local --pr`. Unknown, fixed or mandatory findings, unfinished reviews and
unauthorized logins cause refusal without writes.

## Local review

Commit first. `pnpm run review:local` fetches the open request's base. Without a
request it uses `main` and the last subject, skipping description checks. Both
models run in parallel using CI rules and settings with local logins. Codex uses
your existing Codex home with `--ignore-user-config` to avoid copying refresh
credentials. In CI and locally, Codex runs without subagents and without the
apps and plugins of the account, because these load MCP servers that
`--ignore-user-config` does not remove. Installed versions and global
instructions can differ. Codex 0.179.0 runs the configured model, but 0.163.0
refuses it, so update an old version when the review reports that the model is
not supported. Findings,
notes, fixes and approvals print locally without GitHub posts. CI still gates
merging.

The Git directory stores `agent-review-local/<branch>.json` (replace `/` with
`__`), including progress, open issues and acceptances. Later runs follow CI
scope, except that each round after an earlier review is incremental like a
normal update: it reads the commits after the reviewed one, the files of the
merge as above, and changed rules. A round at the reviewed head has no new
commits to read. Only a head without the
reviewed commit, after a rebase or a force push, reads each change again. A new
base that does not follow the earlier one, conflicts that git cannot list, a change to the
review exceptions and a change to `.agents/review/` outside its rules do not
force a full local review. CI keeps its scope. Local review also reads CI
maintainer approvals. Identical head, merge
base and text reuse a pass without open findings. When a review with a result of
each model left findings open that no approval covers, the same head, merge
base, request and text do not run the models again. The run prints the open
findings and notes with their IDs and exits 1. A new commit, another title or
description or `--full` starts a new review. When `pnpm run review:approve`
accepts each open finding, the run passes without the models.
Text-only edits rerun affected rules. Use `pnpm run review:local --full` for all
changes.

When one model fails, the review keeps the output of each model that succeeded
in `agent-review-local/model-outputs/<branch>.json`, with a hash of its input.
The input is the head, the merge base, the earlier review that the models get,
the request number, title and description, `--full`, the model and effort
settings, and the prompt, project rules and schema files. While the state file
is unchanged, the next run with the same `--full` value starts from the state
before the failed run and does not reuse a pass or the open findings of that
state. It runs only the models without an output for the same input, and
prints a line such as `Claude: reused the result for the same review input (from <time>)`. A
different input runs the model again. A run in which each model succeeds
deletes the file. A failed model still gives exit 2 and never a pass.

Exit 0 means success, 1 means open findings and 2 indicates a dirty tree, model
failure, invalid arguments, missing settings or a request that changed during
the review.

## Pull requests from outside

1. Read the title, the description and the diff. Decide first if the project
   wants this change. No tool decides that.
2. Run `pnpm run review:local --pr <number>` in a clean checkout of `main`. It
   puts the head in a temporary repository and reviews it with the scripts,
   rules and settings of your checkout. It runs no file of the pull request,
   and it posts, approves, pushes and merges nothing. It refuses a checkout that
   has commits of the pull request. The state is `agent-review-local/pr~<number>.json`.
3. Edit the summary file that the command names, add your own points and post it
   as one comment. An agent posts it only when a person asks for that. A later
   run writes a new file and keeps your edits.
4. After the update of the contributor, run the command again. It reads the new
   commits and keeps the finding IDs.
5. When no finding is open, run `pnpm run review:sign-off --pr <number>` as a
   maintainer. It posts the [sign-off](#sign-off-of-a-local-review) and adds the
   label, and needs no write access to the fork. It refuses when the head, the
   merge base, the title or the description changed. The sign-off covers the
   agent review only. A person still approves and merges.

A push starts a new check, which fails without a new sign-off. A later edit of
the text or the base branch starts no check, so look at both before the merge.

To finish the work for a contributor, ask for consent in the pull request first.
Keep the original commits, or add a `Co-authored-by` line for the contributor to
yours. Link to the original pull request in the new one. The new branch is in
this repository, so CI treats it as a maintainer change and cannot see where it
came from. Say in the description that it continues work from outside. A person
must review all of its changes before the merge, as for the original.

## Sign-off of a local review

Only `pnpm run pr:ship`, `pnpm run pr:push` and Swamp `pr-ship` may post
`agent-review-local-pass` before a ready push or before marking a draft ready.
`pnpm run review:sign-off` posts it for a pull request from outside. Never post
it manually. The commands use your `gh` login. Review must pass with the request open and text unchanged.
The marker records `head`, `base`, the `text` hash and optional packed
`approved` IDs.

CI skips models only if the newest unedited sign-off comes from a maintainer,
matches head, merge base and title/description hash, and covers every open model
finding. The verdict still runs `new-document`, `decision-change` and
`plan-in-docs`. It records eligible packed approvals under that login and stores
the reviewed head as "Local review". Open findings still fail.

`scripts/check-ready-push.ts` blocks pushes to ready requests unless `pr:push`
or `pr:ship` makes the push or GitHub is unreachable.

## Settings that the review needs

New repositories have no review settings. An admin sets `R=<owner>/<repo>`. For
full review, configure the Claude token, both Codex secrets, the maintainer list
and label, and the required check on `main`. Make sure `AGENT_REVIEW` is not
`off`. During setup, disable review with
`gh variable set AGENT_REVIEW --body off` until subscription secrets exist.
Missing models skip. Without secrets the workflow passes without review and
bills at least one minute per job. Disabling starts no jobs. Pin models,
versions and effort in `.github/workflows/agent-review.yml`.

Configure the
[shared maintainer list](setup.md#files-that-come-from-the-template) and label.
Without listed maintainers nobody can accept findings.

```sh
gh variable set TEMPLATE_MAINTAINERS --repo $R --body "<login>,<login>"
gh label create agent-review-accepted --repo $R --color 0e8a16 \
  --description "Makes the agent review read the checkboxes of its findings again"
```

Require "Agent review" on `main` to block merges on failure. This example
includes the other checks. Edit existing rulesets in GitHub. For a new one,
restrict results to GitHub Actions (15368). Private repositories on GitHub Free
cannot require checks. Do not require an up-to-date branch. Each merge of `main`
needs a new review and new checks. Where GitHub offers it, turn on the
[merge queue](ci.md#merge-queue) after this.

```sh
gh api --method POST repos/$R/rulesets --input - <<'EOF'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] }
  },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "allowed_merge_methods": ["merge"],
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_approving_review_count": 0,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "PR intent", "integration_id": 15368 },
          { "context": "CI passed", "integration_id": 15368 },
          { "context": "Template-owned files", "integration_id": 15368 },
          { "context": "Agent review", "integration_id": 15368 }
        ]
      }
    }
  ]
}
EOF
```

Verify with `gh secret list --repo $R`. Run
`gh variable delete AGENT_REVIEW --repo $R` to enable review. Check the first
ready request's master comment and job logs.

## The Claude Code secret

Run `claude setup-token` with Claude Pro or Max. Enter the `sk-ant-oat01-` token
at the `gh` prompt. Repositories sharing it share subscription limits.

```sh
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <owner>/<repo>
```

## The Codex secrets

Run `codex login` separately for each repository's CI with a ChatGPT account
that has Codex. Never copy personal `~/.codex/auth.json`. Refresh after about
eight days invalidates other copies. CI serializes Codex jobs and saves
refreshed credentials after each run.

```sh
mkdir -m 700 /tmp/codex-ci
printf 'cli_auth_credentials_store = "file"\n' > /tmp/codex-ci/config.toml
CODEX_HOME=/tmp/codex-ci codex login
jq '{auth_mode, has_refresh_token: (.tokens.refresh_token != null)}' \
  /tmp/codex-ci/auth.json
```

Confirm `"auth_mode": "chatgpt"` and `"has_refresh_token": true` before saving.

```sh
gh secret set CODEX_AUTH_JSON --repo <owner>/<repo> < /tmp/codex-ci/auth.json
rm -rf /tmp/codex-ci
```

The workflow token cannot update secrets. Create an
[expiring personal access token](https://github.com/settings/personal-access-tokens/new)
under the repository owner. Limit access to this repository and grant Secrets
read and write. Run
`gh secret set CODEX_AUTH_WRITE_TOKEN --repo <owner>/<repo>`. If required, have
an owner approve under organization "Personal access tokens" and renew before
expiry. If CI cannot save a refreshed login, the job fails. Repeat login and
replace `CODEX_AUTH_JSON`.
