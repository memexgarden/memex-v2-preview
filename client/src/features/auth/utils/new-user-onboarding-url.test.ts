import { describe, expect, it } from 'vitest'
import type { OnboardingPathDoc } from '@app/common/features/onboarding/types'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { getNewUserLandingUrl } from './new-user-onboarding-url'

// The onboarding record a new account has after the questionnaire, as
// complete-onboarding and the onboarding flow write it.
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

describe('where a new account lands after signing in (extension email, Google and X)', () => {
    it('sends an account that already finished onboarding to the dashboard', () => {
        const at = '2026-12-08T17:00:00.000Z'
        expect(
            getNewUserLandingUrl({
                onboardingPath: onboardingPath({
                    questionnaire: at,
                    onboarding_complete: at,
                }),
            }),
        ).toBe(getMemexUrl('/dashboard'))
    })

    it('sends an account that left onboarding to the dashboard', () => {
        expect(
            getNewUserLandingUrl({
                onboardingPath: onboardingPath({}, 'aborted'),
            }),
        ).toBe(getMemexUrl('/dashboard'))
    })

    it('sends an account still in onboarding to Get started, keeping its onboarding query', () => {
        expect(
            getNewUserLandingUrl({
                onboardingPath: onboardingPath({
                    questionnaire: '2026-12-08T17:00:00.000Z',
                }),
                search: '?extensionOnboarding=1&other=x',
            }),
        ).toBe(getMemexUrl('/get-started?extensionOnboarding=1'))
    })

    it('sends an account without an onboarding record to Get started', () => {
        expect(getNewUserLandingUrl({ onboardingPath: null })).toBe(
            getMemexUrl('/get-started'),
        )
    })

    it('sends an account that finished onboarding to the requested next page', () => {
        const at = '2026-12-08T17:00:00.000Z'
        expect(
            getNewUserLandingUrl({
                onboardingPath: onboardingPath({
                    questionnaire: at,
                    onboarding_complete: at,
                }),
                search: '?next=%2Fread%2Fabc',
            }),
        ).toBe(getMemexUrl('/read/abc'))
    })

    it('sends an account still in onboarding to Get started, keeping the next page', () => {
        expect(
            getNewUserLandingUrl({
                onboardingPath: onboardingPath({}),
                search: '?extensionOnboarding=1&next=%2Fread%2Fabc',
            }),
        ).toBe(
            getMemexUrl('/get-started?extensionOnboarding=1&next=%2Fread%2Fabc'),
        )
    })

    it('ignores a next page of another origin', () => {
        const at = '2026-12-08T17:00:00.000Z'
        expect(
            getNewUserLandingUrl({
                onboardingPath: onboardingPath({
                    questionnaire: at,
                    onboarding_complete: at,
                }),
                search: '?next=%2F%2Fevil.example%2Fpath',
            }),
        ).toBe(getMemexUrl('/dashboard'))
        expect(
            getNewUserLandingUrl({
                onboardingPath: null,
                search: '?next=https%3A%2F%2Fevil.example%2Fpath',
            }),
        ).toBe(getMemexUrl('/get-started'))
    })
})
