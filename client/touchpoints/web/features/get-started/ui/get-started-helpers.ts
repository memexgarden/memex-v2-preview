import { Effect } from 'effect'
import type {
    OnboardingQuestionnaire,
    OnboardingStepId,
} from '@app/common/features/onboarding/types'
import { normalizeOnboardingContentTypes } from '@app/common/features/onboarding/flow-definitions'
import { getSafePostAuthNextPath } from '@/features/auth'
import { getPreservedMobileSearch } from './get-started-view'
import type { GetStartedPageLogicState } from './logic'

// The extension tutorial shows how to save these. Nobody is asked for them any
// more, and without one there is no tutorial.
export const DEFAULT_TUTORIAL_CONTENT_TYPES: OnboardingQuestionnaire['savingTargets'] =
    ['web']

export const DEFAULT_QUESTIONNAIRE: OnboardingQuestionnaire = {
    goals: [],
    customGoalText: null,
    customSavingTargetText: null,
    features: [],
    savingTargets: DEFAULT_TUTORIAL_CONTENT_TYPES,
    integrations: [],
    customIntegrationText: null,
}

export function buildDashboardSearchPath(search: string): string {
    return (
        getSafePostAuthNextPath(search) ??
        `/dashboard/search${getPreservedMobileSearch(search)}`
    )
}

export function getGetStartedHashForStep(
    stepId: OnboardingStepId | null,
): string {
    switch (stepId) {
        case 'mobile-app-share':
            return '#mobile-app'
        case 'integrations-handoff':
            return '#integrations'
        default:
            return ''
    }
}

export function isGetStartedOnboardingStep(
    stepId: OnboardingStepId | null,
): boolean {
    return (
        stepId === 'questionnaire' ||
        stepId === 'mobile-app-share' ||
        stepId === 'integrations-handoff'
    )
}

export function getInitialGetStartedPageLogicState(): GetStartedPageLogicState {
    return {
        nextState: 'pristine',
        nextError: null,
        installExtensionState: 'pristine',
        installExtensionError: null,
        continueMobileAppState: 'pristine',
        continueMobileAppError: null,
        continueIntegrationsState: 'pristine',
        continueIntegrationsError: null,
        extensionTutorialStartState: 'pristine',
        extensionTutorialStartError: null,
        kindleLoginState: 'pristine',
        kindleLoginError: null,
        recoverPathState: 'pristine',
        recoverPathError: null,
        persistPathState: 'pristine',
        persistPathError: null,
        questionnaireDraftState: 'pristine',
        questionnaireDraftError: null,
        questionnaire: DEFAULT_QUESTIONNAIRE,
        currentQuestionPage: 0,
        currentMobileFeatureIntroductionPage: 0,
        validationErrors: {},
    }
}

export const tryStep = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (error) => error })

export function getSavedQuestionnaire(
    saved: OnboardingQuestionnaire | null | undefined,
): OnboardingQuestionnaire {
    const questionnaire = saved ?? DEFAULT_QUESTIONNAIRE
    const savingTargets = normalizeOnboardingContentTypes(
        questionnaire.savingTargets,
    )
    return {
        ...questionnaire,
        savingTargets:
            savingTargets.length > 0
                ? savingTargets
                : DEFAULT_TUTORIAL_CONTENT_TYPES,
    }
}

export const SETUP_SAVE_ERROR = 'Could not save your setup. Please try again.'
