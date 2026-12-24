# Add a feature

Start with the [repository instructions](../../../AGENTS.md). Load development
and testing, then follow the repository's change workflow for setup and
publication. Apply project instructions only for the differences they add.

When the person asks for fast mode or to harden a feature, also follow
[fast mode](fast-mode.md). Otherwise do every step below.

## Start

1. Describe what the person should be able to do and how to verify it.
   Ask only about choices that would change the result.
2. Check for upstream updates before new work. Start a dedicated linked
   worktree or resume the one for this change. Set up the local environment
   there. Share the working preview link as soon as it responds, before
   implementation. Keep it running for feedback.

## Build and verify

1. Find an existing feature with similar behavior. Follow the
   [feature implementation guide](../../../AGENTS.md#feature-implementation)
   and the [architecture](../../../docs/agents/code-architecture.md).
   Reuse existing components and services. Keep rendering, application logic,
   storage and external integrations in their respective layers.
2. For UI work, capture the original states, follow the project's patterns
   and check performance during development.
3. Follow the [testing guide](../../../docs/agents/testing.md). Cover stable
   user workflows with black-box tests and run affected scenarios locally
   against isolated data. Check failure paths as well as successful use.
4. Load review, including UI review when applicable. Fix confirmed issues,
   repeat affected checks and make atomic commits with the relevant tests.

## Handoff

Share what to try, what passed and any limitations. Iterate in the same
worktree. Wait for a publication request. Then follow the repository's
publishing and deployment instructions through verification. Design
approval alone does not authorize publication.
