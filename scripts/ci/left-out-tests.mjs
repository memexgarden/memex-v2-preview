// The tests that the CI jobs and the local ship step leave out, each with its
// reason. `run-tests.mjs` prints this list on every run, and fails when an
// entry names a file or a test that does not exist.
//
// `file` alone leaves out the whole file. `tests` leaves out those test titles
// and runs the rest of the file.

const NO_AGENT_HOOK_CONFIG =
    "reads the template's .claude/settings.json and .codex/hooks.json, which Memex leaves out (ownPaths in template-version.json)"

const OPENROUTER =
    'needs OPENROUTER_API_KEY: saving a page by its URL validates the content with a model, and indexing needs embeddings. Pull request jobs get no secrets'

const ACCOUNTING_REMOVED =
    'tests the per-invocation AI accounting that migration 20261213120000 removed'

export const leftOutTests = {
    hooks: [
        {
            file: '.agents/hooks/check-branch-is-current.test.ts',
            reason: NO_AGENT_HOOK_CONFIG,
        },
        {
            file: '.agents/hooks/format-edited-files.test.ts',
            tests: [
                'runs the configured Claude Code hook for an edited file',
                'runs the configured Codex hook for a patched file',
            ],
            reason: NO_AGENT_HOOK_CONFIG,
        },
        {
            file: '.agents/hooks/guard-template-owned-files.test.ts',
            tests: [
                'asks before Claude Code edits a template-owned file of a project',
                'asks before Claude Code edits a file that only a person changes',
                'denies Codex an edit of a file that only a person changes, and gives both reasons',
                'lets the template edit a file that only a person changes in a project',
                'denies the edit in a Claude Code mode that shows no prompt',
                'denies a Codex patch that changes, deletes, or moves a template-owned file',
                'finds a new file in a template-owned directory, and a file under a skill link',
                'allows an edit of a file that the project owns',
                'allows each edit in the template, and while a sync waits at a conflict',
                'allows an edit of a template-owned file that the project took over',
                'does not let a project take over a gate of the template',
                'asks before an agent edits the version file, also while a sync waits at a conflict',
                'asks before an agent edits a person-only file while a sync waits at a conflict',
                'does not guard the version file in the template',
            ],
            reason: NO_AGENT_HOOK_CONFIG,
        },
    ],
    stack: [
        ...[
            'src/features/auto-tagging/ai-prompt-rules.test.ts',
            'src/features/core/tests/cross-user-row-isolation.test.ts',
            'src/features/page-interactions/add-note-wait-for-indexing.test.ts',
            'src/features/page-interactions/content-changes-replay.test.ts',
            'src/features/page-interactions/content-changes-topic-authorization.test.ts',
            'src/features/page-interactions/save-pipeline.test.ts',
            'src/features/search/index-content-authorization.test.ts',
            'src/features/search/library-removal-search-index.test.ts',
            'src/features/search/social-backlinks.test.ts',
            'src/features/users/delete-account-search-index.test.ts',
            'src/features/views/add-content-to-view-refusal.test.ts',
        ].map((file) => ({ file: `server/${file}`, reason: OPENROUTER })),
        {
            file: 'server/src/features/search/sdk-save-and-search.test.ts',
            tests: [
                'saves a page, adds a note and finds it; another account does not find it',
            ],
            reason: OPENROUTER,
        },
        {
            file: 'server/src/features/self-hosting/function-runtime-authorization.test.ts',
            tests: [
                'refuses worker-only pipeline functions to anonymous callers, users and wrong worker tokens',
            ],
            reason: OPENROUTER,
        },
        {
            file: 'server/src/features/twitter/x-broadcast-replay.test.ts',
            reason: "needs GROQ_API_KEY, OPENROUTER_API_KEY, MEMEX_MEDIA_TRANSCRIPTION_ENABLED, ffmpeg and X's live broadcast API: it transcribes a real replay. Pull request jobs get no secrets",
        },
        {
            file: 'server/src/features/entitlements/stripe-billing.test.ts',
            reason: 'needs a Stripe test-mode key and webhook secret. Pull request jobs get no secrets',
        },
        {
            file: 'server/src/features/ai-billing/gateway-billing.test.ts',
            reason: `${ACCOUNTING_REMOVED}, and needs OPENROUTER_API_KEY`,
        },
        {
            file: 'server/src/features/ai-billing/billing-rpc-access.test.ts',
            tests: [
                'two parallel reservations that together exceed the balance cannot both succeed',
            ],
            reason: ACCOUNTING_REMOVED,
        },
        {
            file: 'server/src/features/storage-quota/upload-api.test.ts',
            reason: 'needs the real upload files in .cache/e2e-round/files, which are not in the repository',
        },
        {
            file: 'server/src/features/self-hosting/launcher-idle-sleep.test.ts',
            reason: 'needs a stack of its own that goes to sleep after one idle minute; pnpm run test:e2e:full runs it',
        },
        {
            file: 'server/src/features/auth/auth-service-guards.test.ts',
            tests: [
                'the provider callback and the code exchange refuse requests without a started sign-in',
            ],
            reason: 'counts every session of the shared test backend while other files sign users in, so it fails by chance; passes alone (bead memex-fnk)',
        },
    ],
}
