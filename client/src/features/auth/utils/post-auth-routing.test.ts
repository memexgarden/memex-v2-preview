import { describe, expect, it } from 'vitest'
import type { OnboardingPathDoc } from '@app/common/features/onboarding/types'
import type { UserDoc } from '@app/common/features/users/types'
import { resolvePostAuthTarget } from './post-auth-routing'

// The onboarding record as complete-onboarding and the onboarding flow write it.
function onboardingPath(
    progress: OnboardingPathDoc['progress'],
    status: OnboardingPathDoc['status'] = 'in_progress',
): OnboardingPathDoc {
    return {
        version: 3,
        status,
        questionnaire: {
            features: [],
            savingTargets: [],
            integrations: [],
            customIntegrationText: null,
            goals: [],
            customGoalText: null,
        },
        progress,
    }
}

function user(path: OnboardingPathDoc | undefined): UserDoc {
    return {
        id: 'user-1',
        created_at: 0,
        updated_at: 0,
        email: 'new@example.com',
        name: null,
        picture: null,
        featurebaseJwtToken: '',
        onboardingPath: path,
    }
}

const READER = '/read/abc?highlight=1'
const ONBOARDING = '/get-started'
const DASHBOARD = '/dashboard'
const DESKTOP = { platform: 'desktop', extensionInstalled: true } as const
const AT = '2026-12-08T17:00:00.000Z'

function targetForNewUser(
    path: OnboardingPathDoc | undefined,
    requestedTarget: string,
): string {
    return resolvePostAuthTarget({
        user: user(path),
        requestedTarget,
        onboardingTarget: ONBOARDING,
        onboardingRuntime: DESKTOP,
        dashboardTarget: DASHBOARD,
        isNewUser: true,
    })
}

describe('where a new web account goes after signing in', () => {
    it('sends an account that finished onboarding to the requested page', () => {
        const finished = onboardingPath({
            questionnaire: AT,
            onboarding_complete: AT,
        })
        expect(targetForNewUser(finished, READER)).toBe(READER)
    })

    it('sends an account that finished onboarding to the dashboard when nothing else was requested', () => {
        const finished = onboardingPath({
            questionnaire: AT,
            onboarding_complete: AT,
        })
        expect(targetForNewUser(finished, DASHBOARD)).toBe(DASHBOARD)
        expect(targetForNewUser(finished, ONBOARDING)).toBe(DASHBOARD)
    })

    it('sends an account still in onboarding to Get started, keeping the requested page as next', () => {
        expect(targetForNewUser(onboardingPath({}), READER)).toBe(
            `${ONBOARDING}?next=${encodeURIComponent(READER)}`,
        )
        expect(targetForNewUser(undefined, READER)).toBe(
            `${ONBOARDING}?next=${encodeURIComponent(READER)}`,
        )
    })

    it('sends an account still in onboarding to plain Get started when only the dashboard was requested', () => {
        expect(targetForNewUser(onboardingPath({}), DASHBOARD)).toBe(
            ONBOARDING,
        )
    })

    it('never carries a page of another origin as next', () => {
        expect(
            targetForNewUser(onboardingPath({}), '//evil.example/path'),
        ).toBe(ONBOARDING)
        expect(
            targetForNewUser(onboardingPath({}), 'https://evil.example/path'),
        ).toBe(ONBOARDING)
    })
})
