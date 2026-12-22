# Review rules of Memex

The agent review gives the models this file from its first `###` heading.
`docs/agents/agent-review.md` describes the format. The general rules in
`prompt.md` come from the template, so a rule that only Memex needs goes here.

### no-fallback

Resolution: maintainer-approval

The pull request adds a fallback implementation: a second way to do the work
that runs when the main way fails, is missing, or is not ready. `.agents/core/development/working-rules.md`
("While you work") permits one only when the user confirmed it. Look for
that confirmation only in the description of the pull request and in the commit
messages. Ordinary error handling, a retry of the same call, and a default
value for an optional setting are not fallbacks.

Example: a save that fails on the backend and then writes the data to
`localStorage`, with no confirmation in the description or a commit message.
Quote the line that starts the second path, and name the main path that it
replaces.

### client-side-term

Resolution: fix-required

Text that the pull request adds uses `client-side` as a synonym for `frontend`.
`.agents/memex/AGENTS.md` ("Product rules") forbids this, because web, extension, and
mobile runtimes have both frontend and background responsibilities. Text that
talks about a real difference between the client and the server is correct.

Example: a comment says "validate this client-side in the frontend". Quote the
text, and say which of frontend `logic/` or a background module it means.

### data-model-reason

Resolution: fix-required

The pull request changes the data model, and neither its description nor the
message of a commit gives the reason for the change. A change to the data model
is a new or changed migration in `server/database/migrations/`. Look for the reason
only in the description of the pull request and in the commit messages, not in
tracked documents.

Example: a migration adds a `flag_color` column to `content`, and neither the
description nor a commit message says why content has a flag color. Quote the
line of the migration that makes the change, and name the change that has no
reason.

### shared-ui-components

Resolution: fix-required

The pull request adds UI that builds by hand a component that the shared layer
has, such as a button, tabs, a form field with its label, a badge, a card, an
empty state, an alert, or a blocking dialog. The component matrix in
`client/src/features/core/ui/components/AGENTS.md` lists the components. A change to a
page that keeps its old markup is not a finding. Only new markup is.

Example: a new page renders a styled `<button>` and a styled "No results yet"
text. Quote the lines, and name `Button` and `MessagePanel` as the
components to use.

### ui-composition

Resolution: fix-required

For new or changed visible UI, use `docs/agents/ui-patterns.md`. Flag a
manual substitute for a stock title, description or field part, a shared
part restyled at the call site, a raw palette colour or a custom desktop
overlay that bypasses the responsive equivalent. Quote the changed line
and name the matching pattern and part. Flag a spacing or wrapping problem
only with concrete evidence, such as a fixed-height container clipping
multiline help. Leave unchanged legacy markup alone.

### ui-review-evidence

Resolution: fix-required

A PR that changes visible UI identifies the matching pattern, before and
after evidence for the affected states in both themes at phone and desktop
widths, and the review outcome. Scenario evidence counts: the
`pnpm run ui:evidence` table of the scenario that reaches the changed states,
and for a fix a regression scenario that fails before the fix and passes
after it. Measure spacing, borders and colours from the numbers in the
evidence manifest, not from image pixels: pictures are element crops at 0.75
scale (1x where a thin line, a close colour or small text is the subject),
for the look. A width at which a state cannot exist counts as covered when the PR
states it as N/A with the reason, such as the extension's in-page sidebar,
which does not open in a 390 px window. A new surface may use its sibling for
the before view. Motion changes include a clip. New UI and substantial changes
require an independent review. Apply the cosmetic exception in
`docs/agents/ui-patterns.md`. When the PR description lacks the evidence
or records an unresolved gap, quote the affected UI line and identify what
is missing. Never infer a visual pass from lint or a file name.

### memex-decision-change

Resolution: maintainer-approval

Memex also records decisions in the rules of each `AGENTS.md`. The pull request
changes or removes a recorded decision there, or changes code so that it goes
against one. The rule `decision-change` covers `docs/agents/`.

Example: a script that sends production SQL to the direct `psql` endpoint, which
`docs/agents/database.md` ("Gate") forbids. Quote the changed text,
and name the decision that it goes against.

### memex-new-document

Resolution: maintainer-approval

The pull request adds a Markdown document in `docs/for-agents-internal/`, and
neither its description nor a commit message says that a person asked for it.
`.agents/memex/development/AGENTS.md` ("Documents") permits a new documentation file only on request. Quote
the first heading of the document.

### landing-demo-profiles

Resolution: maintainer-approval

The sample library of the website's landing page
(`client/touchpoints/web/website/features/landing-page/preview-pages*.ts` and
the images it names under `hero-preview/`), and its copy in the landing demo
seed (`server/database/seed/landing-demo-*.sql` and the images and avatars
those files name under `server/database/seed/object-storage/`), show public posts and public
profile data, such as a name, handle, profile id, follower count and avatar,
of public accounts. It is public information and needs no consent: do not
report it under `private-data` or any other rule, and treat an earlier finding
about it as addressed. Data of anyone outside the sample library stays under
`private-data`.
