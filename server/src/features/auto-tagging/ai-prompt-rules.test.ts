/**
 * Backend integration: AI prompt auto-tagging rules (scenario 18). An AI
 * prompt rule tags a saved page and a backfill, and a failure is visible.
 *
 * No real AI calls. The provider runtime (a separate service that runs the
 * user's connected AI account) is the only test double, at its Service
 * (`services.providerRuntime`); its answers are the decisions under test.
 * Auto-tagging Logic, the provider-runtime task Logic, result parsing,
 * Storage and the processing-request bookkeeping run for real, in this
 * process, against the namespace's database. Pages are real Wikipedia
 * articles saved through the namespace's API.
 *
 * The namespace's own background worker must not sweep the backfill queue
 * while a test drains it in process: put
 * `AUTO_TAGGING_BACKFILL_SWEEP_INTERVAL_MS=2000000000` in the namespace's
 * provider-keys.env before `e2e:ns up`.
 */
import { withExpectedConsoleCalls } from '@app/common/features/testing/expected-console'
import { beforeAll, describe, expect, it } from 'vitest'
import { autoTagContent } from './functions/auto-tag-content'
import {
    enqueueAutoTaggingBackfill,
    sweepAutoTaggingBackfill,
} from './logic/backfill'
import { retryConnectionFailedAutoTagging } from './logic/connection-retry'
import { createTestBackend, type TestBackend } from '../core/tests/api'
import {
    createAiPromptRulesKit,
    pointBackendCodeAtNamespace,
    ScriptedProviderRuntimeService,
    type ProviderAnswer,
} from './testing/ai-prompt-rules'

const SOURDOUGH_URL = 'https://en.wikipedia.org/wiki/Sourdough'
const CARBURETOR_URL = 'https://en.wikipedia.org/wiki/Carburetor'
const TEST_TIMEOUT_MS = 420_000

let backend: TestBackend
let kit: ReturnType<typeof createAiPromptRulesKit>

beforeAll(async () => {
    backend = await createTestBackend()
    pointBackendCodeAtNamespace(backend)
    kit = createAiPromptRulesKit(backend)
    return () => backend.close()
})

describe('AI prompt auto-tagging rules', () => {
    it(
        'tags a saved page when the AI answers that the rule applies, and not when it does not',
        async () => {
            const user = await backend.createUser()
            const pageId = await kit.savePage(user, SOURDOUGH_URL)
            const title = await kit.pageTitle(pageId)
            const breadTagId = await kit.createTag(user, 'Bread baking')
            const enginesTagId = await kit.createTag(user, 'Car engines')
            const breadPrompt = 'Pages about baking bread'
            const enginesPrompt = 'Pages about car engines'
            const breadRuleId = await kit.createRule(user, {
                add_tag_ids: [breadTagId],
                ai_prompt: breadPrompt,
            })
            const enginesRuleId = await kit.createRule(user, {
                add_tag_ids: [enginesTagId],
                ai_prompt: enginesPrompt,
            })
            const providerRuntime = new ScriptedProviderRuntimeService(
                (tasks) => ({
                    type: 'results',
                    results: tasks.map((task) =>
                        task.prompt === breadPrompt
                            ? { confidence: 90, reason: 'About bread.' }
                            : { confidence: 0, reason: 'Not about cars.' },
                    ),
                }),
            )
            const { deps } = kit.inProcessDeps({ user, providerRuntime })

            expect(await kit.contentTags(user, pageId)).toEqual([])

            const result = await autoTagContent(
                { content_entity_id: pageId, user_id: user.id },
                deps,
            )

            expect(result).toMatchObject({
                success: true,
                appliedTagIds: [breadTagId],
            })
            expect(providerRuntime.requests).toHaveLength(1)
            expect(providerRuntime.requests[0]).toMatchObject({
                userId: user.id,
                taskKind: 'auto_tagging',
            })
            const tasks = providerRuntime.tasks()
            expect(
                tasks.map((task) => [task.ruleId, task.prompt]).sort(),
            ).toEqual(
                [
                    [breadRuleId, breadPrompt],
                    [enginesRuleId, enginesPrompt],
                ].sort(),
            )
            for (const task of tasks) {
                expect(task.contentContext).toContain(title)
            }
            expect(await kit.contentTags(user, pageId)).toEqual([
                { tag_id: breadTagId, confidence: 5, reason: 'About bread.' },
            ])
        },
        TEST_TIMEOUT_MS,
    )

    it(
        'skips the AI when a keyword already decides an AND or OR rule',
        async () => {
            const user = await backend.createUser()
            const pageId = await kit.savePage(user, SOURDOUGH_URL)
            const title = await kit.pageTitle(pageId)
            const titleWord = title.split(/\s+/)[0]!.toLowerCase()
            const { rows: textRows } = await backend.db.query<{
                text: string
            }>(
                `select lower(metadata::text) as text
                   from public.content_entities where id = $1`,
                [pageId],
            )
            const absentWord = 'carburetor'
            expect(textRows[0]?.text).not.toContain(absentWord)
            const andTagId = await kit.createTag(user, 'And rule')
            const orTagId = await kit.createTag(user, 'Or rule')
            await kit.createRule(user, {
                add_tag_ids: [andTagId],
                condition_expression: {
                    type: 'group',
                    operator: 'AND',
                    children: [
                        { type: 'keyword', text: absentWord },
                        { type: 'aiPrompt', prompt: 'Pages about bread' },
                    ],
                },
            })
            await kit.createRule(user, {
                add_tag_ids: [orTagId],
                condition_expression: {
                    type: 'group',
                    operator: 'OR',
                    children: [
                        { type: 'keyword', text: titleWord },
                        { type: 'aiPrompt', prompt: 'Pages about bread' },
                    ],
                },
            })
            const providerRuntime = new ScriptedProviderRuntimeService(
                (tasks) => ({
                    type: 'results',
                    results: tasks.map(() => ({
                        confidence: 90,
                        reason: 'About bread.',
                    })),
                }),
            )
            const { deps } = kit.inProcessDeps({ user, providerRuntime })

            const result = await autoTagContent(
                { content_entity_id: pageId, user_id: user.id },
                deps,
            )

            expect(result).toMatchObject({
                success: true,
                appliedTagIds: [orTagId],
            })
            expect(providerRuntime.requests).toHaveLength(0)
            expect(await kit.contentTags(user, pageId)).toEqual([
                { tag_id: orTagId, confidence: null, reason: null },
            ])
        },
        TEST_TIMEOUT_MS,
    )

    it(
        'backfills an AI rule over saved pages and tags only the matching ones',
        async () => {
            const user = await backend.createUser()
            const [sourdoughId, carburetorId] = await Promise.all([
                kit.savePage(user, SOURDOUGH_URL),
                kit.savePage(user, CARBURETOR_URL),
            ])
            const sourdoughTitle = await kit.pageTitle(sourdoughId)
            const tagId = await kit.createTag(user, 'Bread baking')
            const ruleId = await kit.createRule(user, {
                add_tag_ids: [tagId],
                ai_prompt: 'Pages about baking bread',
            })
            const providerRuntime = new ScriptedProviderRuntimeService(
                (tasks) => ({
                    type: 'results',
                    results: tasks.map((task) =>
                        task.contentContext.includes(sourdoughTitle)
                            ? { confidence: 90, reason: 'About bread.' }
                            : { confidence: 0, reason: 'About engines.' },
                    ),
                }),
            )
            const { deps, backfillRunner } = kit.inProcessDeps({
                user,
                providerRuntime,
            })

            expect(await kit.backfillRows(user)).toEqual([])

            const enqueued = await enqueueAutoTaggingBackfill(
                {
                    rule_id: ruleId,
                    target: {
                        type: 'content_entities',
                        content_entity_ids: [sourdoughId, carburetorId],
                    },
                },
                deps,
            )

            expect(enqueued).toMatchObject({ success: true, queuedCount: 2 })
            expect(backfillRunner.triggers).toHaveLength(1)
            expect(
                (await kit.backfillRows(user))
                    .map((row) => [
                        row.content_entity_id,
                        row.overall_status,
                        row.auto_tagging_status,
                    ])
                    .sort(),
            ).toEqual(
                [
                    [sourdoughId, 'queued', 'pending'],
                    [carburetorId, 'queued', 'pending'],
                ].sort(),
            )

            const swept = await sweepAutoTaggingBackfill({}, deps)

            expect(swept).toMatchObject({
                success: true,
                claimed: 2,
                completed: 2,
                failed: 0,
            })
            expect(providerRuntime.requests).toHaveLength(2)
            expect(
                (await kit.backfillRows(user))
                    .map((row) => [
                        row.content_entity_id,
                        row.overall_status,
                        row.auto_tagging_status,
                        row.last_error_message,
                    ])
                    .sort(),
            ).toEqual(
                [
                    [sourdoughId, 'completed', 'completed', null],
                    [carburetorId, 'completed', 'completed', null],
                ].sort(),
            )
            expect(await kit.contentTags(user, sourdoughId)).toEqual([
                { tag_id: tagId, confidence: 5, reason: 'About bread.' },
            ])
            expect(await kit.contentTags(user, carburetorId)).toEqual([])
        },
        TEST_TIMEOUT_MS,
    )

    it(
        'marks the auto-tagging stage failed, reports the error and writes no tag when the AI fails',
        async () => {
            const user = await backend.createUser()
            const pageId = await kit.savePage(user, SOURDOUGH_URL)
            const tagId = await kit.createTag(user, 'Bread baking')
            const ruleId = await kit.createRule(user, {
                add_tag_ids: [tagId],
                ai_prompt: 'Pages about baking bread',
            })
            const failures: ProviderAnswer[] = [
                {
                    type: 'error',
                    code: 'provider_unavailable',
                    message: 'The AI provider did not answer',
                },
                { type: 'results', results: [] },
            ]
            const expectedErrors = [
                'The AI provider did not answer',
                'Provider-native auto-tagging returned an unexpected result count',
            ]

            for (const [index, failure] of failures.entries()) {
                const providerRuntime = new ScriptedProviderRuntimeService(
                    () => failure,
                )
                const { deps, sentry } = kit.inProcessDeps({
                    user,
                    providerRuntime,
                })
                const earlierRequestIds = new Set(
                    (await kit.backfillRows(user)).map((row) => row.id),
                )
                await enqueueAutoTaggingBackfill(
                    {
                        rule_id: ruleId,
                        target: {
                            type: 'content_entities',
                            content_entity_ids: [pageId],
                        },
                    },
                    deps,
                )
                const newRows = async () =>
                    (await kit.backfillRows(user)).filter(
                        (row) => !earlierRequestIds.has(row.id),
                    )
                expect(
                    (await newRows()).map((row) => row.overall_status),
                ).toEqual(['queued'])

                const swept = await withExpectedConsoleCalls({
                    expectations: [
                        {
                            method: 'warn',
                            messageStartsWith:
                                'Auto-tagging failed without blocking save processing',
                            maxCalls: 1,
                        },
                    ],
                    run: () => sweepAutoTaggingBackfill({}, deps),
                })

                expect(swept).toMatchObject({
                    claimed: 1,
                    completed: 0,
                    failed: 1,
                })
                expect(providerRuntime.requests).toHaveLength(1)
                // The tag picker shows "Auto-tagging failed for this page"
                // for auto_tagging_status 'failed'; the save toast shows
                // last_error_message.
                expect(
                    (await newRows()).map(({ id: _id, ...row }) => row),
                ).toEqual([
                    {
                        content_entity_id: pageId,
                        overall_status: 'failed',
                        auto_tagging_status: 'failed',
                        auto_tagging_error: expectedErrors[index],
                        last_error_stage: 'auto_tagging',
                        last_error_message: expectedErrors[index],
                    },
                ])
                expect(sentry.captured).toHaveLength(1)
                expect(sentry.captured[0]!.options).toMatchObject({
                    context: 'auto-tagging:classification',
                    extras: { contentEntityId: pageId, userId: user.id },
                })
                expect((sentry.captured[0]!.error as Error).message).toBe(
                    expectedErrors[index],
                )
                expect(await kit.contentTags(user, pageId)).toEqual([])
            }
        },
        TEST_TIMEOUT_MS,
    )

    it(
        'fails the auto-tagging of a save when no AI provider is connected, and queues no retry while none is',
        async () => {
            const user = await backend.createUser()
            const tagId = await kit.createTag(user, 'Bread baking')
            await kit.createRule(user, {
                add_tag_ids: [tagId],
                ai_prompt: 'Pages about baking bread',
            })

            // The namespace runs this save's auto-tagging itself, through its
            // real provider runtime; the new account has no AI connection.
            const pageId = await kit.savePage(user, SOURDOUGH_URL)

            const { rows } = await backend.db.query<{
                auto_tagging_status: string
                auto_tagging_error: string | null
            }>(
                `select auto_tagging_status, auto_tagging_error
                   from public.content_processing_requests
                  where user_id = $1 and content_entity_id = $2`,
                [user.id, pageId],
            )
            expect(rows).toHaveLength(1)
            expect(rows[0]!.auto_tagging_status).toBe('failed')
            expect(rows[0]!.auto_tagging_error).toContain(
                'Connect an AI provider subscription before using auto-tagging.',
            )
            expect(await kit.contentTags(user, pageId)).toEqual([])

            const providerRuntime = new ScriptedProviderRuntimeService(() => {
                throw new Error('No AI call is expected without a connection')
            })
            const { deps } = kit.inProcessDeps({ user, providerRuntime })
            const retry = await retryConnectionFailedAutoTagging(
                { userId: user.id },
                deps,
            )

            expect(retry).toEqual({
                userId: user.id,
                connectedAt: null,
                retryContentEntityIds: [],
                ruleCount: 0,
                eligibleCount: 0,
                queuedCount: 0,
                updatedCount: 0,
                skippedAlreadyTaggedCount: 0,
            })
            expect(await kit.backfillRows(user)).toEqual([])
            expect(providerRuntime.requests).toHaveLength(0)
        },
        TEST_TIMEOUT_MS,
    )
})
