import { afterEach, beforeEach } from 'vitest'
import {
    assertNoUnexpectedConsoleCalls,
    installExpectedConsoleCallTracker,
    installGlobalConsoleSuppression,
    resetExpectedConsoleTestState,
} from '@app/common/features/testing/expected-console'
import {
    assertRegisteredBackgroundTaskTrackersIdle,
    resetRegisteredBackgroundTaskTrackers,
} from './background-task-tracker'

installGlobalConsoleSuppression()

beforeEach(() => {
    resetExpectedConsoleTestState()
    installExpectedConsoleCallTracker([
        {
            id: 'app-startup-list-library-resources-auth-noise',
            method: 'error',
            messageExact:
                'POST http://127.0.0.1:54321/rest/v1/rpc/list_library_resources 403 (Forbidden)',
            minCalls: 0,
        },
        {
            id: 'app-startup-tags-plugin-auth-noise',
            method: 'error',
            messageStartsWith: 'Failed to initialize tags plugin',
            minCalls: 0,
        },
        {
            id: 'app-legacy-tag-relationship-duplicate-noise',
            method: 'error',
            messageExact:
                'POST http://127.0.0.1:54321/rest/v1/user_content_entity_tags?on_conflict=user_id%2Ctag_id%2Ccontent_entity_id 409 (Conflict)',
            minCalls: 0,
        },
    ])
    resetRegisteredBackgroundTaskTrackers()
})

afterEach(async () => {
    const failures: unknown[] = []

    try {
        await assertRegisteredBackgroundTaskTrackersIdle({
            timeoutMs: 30_000,
        })
    } catch (error) {
        failures.push(error)
    }

    try {
        assertNoUnexpectedConsoleCalls()
    } catch (error) {
        failures.push(error)
    } finally {
        resetExpectedConsoleTestState()
        resetRegisteredBackgroundTaskTrackers()
    }

    if (failures.length === 1) {
        throw failures[0]
    }

    if (failures.length > 1) {
        throw new AggregateError(
            failures,
            'Unexpected console output and/or background task failures detected during test cleanup',
        )
    }
})
