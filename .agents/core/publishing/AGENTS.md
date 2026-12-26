# Publishing

Follow [the change guide](../../core/development/change.md#publish-this-change).
Run the review locally. The bundled shipping commands run the checks in
[draft CI or locally](../../../docs/agents/ci.md#draft-ci-or-local-checks).
Other projects run them locally. Open a draft only when authorized.
Never bypass a repository guard or a required approval.

For a hosted project, check its configured workflows and required checks.
If the bundled GitHub checks are enabled for `origin/main`, follow
[draft publication and readiness](../../../docs/agents/ci.md#draft-publication-and-readiness)
automatically. Other integrations use the project's publishing guide.
Files in a checkout alone do not establish that a workflow is active.

Without CI, verify locally and use the repository's normal review and
merge process. Do not request CI setup, post a CI sign-off or wait for
jobs that are not configured. If a required check is missing, disabled
or inaccessible, stop and report it.

For commits follow [atomic commits](make-commits.md). For ongoing pull
requests follow [PR monitoring](babysit-pr.md).
