import type { TaskState } from '@app/common/features/core/logic/logic'
import type { OnboardingQuestionnaire } from '@app/common/features/onboarding/types'
import type { Location, NavigateFunction } from 'react-router-dom'
import type { ExtUIContextType } from '@/ui-scripts/types'

export type ValueUpdater<T> = T | ((current: T) => T)

export type OnboardingQuestionnaireValidationErrors = {
    features?: string
}

export interface GetStartedPageLogicDependencies {
    context: ExtUIContextType
    location: Location
    navigate: NavigateFunction
    /** Read during render: `context.globalState` always returns the live state, so it cannot show a change. */
    user: ExtUIContextType['globalState']['user']
    hasAuthSession: ExtUIContextType['globalState']['hasAuthSession']
}

export interface GetStartedPageLogicState {
    nextState: TaskState
    nextError: string | null
    installExtensionState: TaskState
    installExtensionError: string | null
    continueMobileAppState: TaskState
    continueMobileAppError: string | null
    continueIntegrationsState: TaskState
    continueIntegrationsError: string | null
    extensionTutorialStartState: TaskState
    extensionTutorialStartError: string | null
    kindleLoginState: TaskState
    kindleLoginError: string | null
    recoverPathState: TaskState
    recoverPathError: string | null
    persistPathState: TaskState
    persistPathError: string | null
    questionnaireDraftState: TaskState
    questionnaireDraftError: string | null
    questionnaire: OnboardingQuestionnaire
    currentQuestionPage: number
    currentMobileFeatureIntroductionPage: number
    validationErrors: OnboardingQuestionnaireValidationErrors
}

export interface GetStartedPageDeps {
    startKindleImportLogin(context: ExtUIContextType): Promise<void>
    /** Settles when the dashboard's code has loaded or failed; the dashboard route reports a failure. */
    preloadDashboard(): Promise<void>
}
