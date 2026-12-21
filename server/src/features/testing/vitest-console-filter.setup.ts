import { afterEach, beforeEach } from 'vitest'
import {
    assertNoUnexpectedConsoleCalls,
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
