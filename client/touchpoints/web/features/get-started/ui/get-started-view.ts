import {
    getSafePostAuthNextPath,
    hasMemexExtensionInjection,
} from '@/features/auth'
import type {
    OnboardingPathDoc,
    OnboardingRuntimeContext,
    OnboardingStepId,
} from '@app/common/features/onboarding/types'
import {
    EXTENSION_ONBOARDING_QUERY_PARAM,
    isOnboardingMemexDomainUrl,
} from '@app/common/features/onboarding/constants'
import { getMemexUrl } from '@/utils/memex-url-utils'
import {
    getCurrentOnboardingStepId,
    getNextOnboardingStepId,
    getOnboardingStepEntryUrl,
    getPreviousOnboardingStepId,
    normalizeOnboardingPath,
} from '@app/common/features/onboarding/flow'
import { isNativeTouchPresentation } from '@/features/ui-environment/host-environment'
import { isLandingDemoSignupConversionSearch } from '@app/common/features/demo-mode/landing-demo-routing'
import { getOnboardingStepCopy } from '@/features/onboarding/ui/step-copy'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    getWebsiteDownloadInfo,
    type WebsiteDownloadInfo,
} from '@/features/onboarding'
import { KINDLE_IMPORT_ONBOARDING_QUERY_PARAM } from '@/features/kindle-import/types'
import type {
    GetStartedPageLogicDependencies,
    GetStartedPageLogicState,
} from './logic'

const MOBILE_VIEWPORT_QUERY = '(max-width: 900px)'
export const MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT = 1

export type QuestionnairePageId = 'mcp-setup' | 'browser-extension'

export type CurrentUser = NonNullable<ExtUIContextType['globalState']['user']>

export function getPreservedMobileSearch(search: string): string {
    const currentParams = new URLSearchParams(search)
    const preservedParams = new URLSearchParams()

    for (const key of ['mobilePreview', 'mobilePlatform']) {
        const value = currentParams.get(key)
        if (value != null) preservedParams.set(key, value)
    }

    const queryString = preservedParams.toString()
    return queryString.length > 0 ? `?${queryString}` : ''
}

function isMobileOnboarding(): boolean {
    return typeof window !== 'undefined' && isNativeTouchPresentation(window)
}

function isMobileViewportBrowser(): boolean {
    return (
        typeof window !== 'undefined' &&
        window.matchMedia != null &&
        window.matchMedia(MOBILE_VIEWPORT_QUERY).matches
    )
}

function getGetStartedHashStepId(hash: string): OnboardingStepId | null {
    switch (hash) {
        case '#mobile-app':
            return 'mobile-app-share'
        case '#integrations':
            return 'integrations-handoff'
        default:
            return null
    }
}

/**
 * The values the get-started page derives from one snapshot of the Logic's
 * state and inputs. Render builds it from the subscribed state and the
 * current inputs, so React Compiler recomputes it when either changes.
 */
export class GetStartedView {
    constructor(
        private readonly state: Readonly<GetStartedPageLogicState>,
        private readonly currentInputs: GetStartedPageLogicDependencies,
    ) {}

    get currentUser(): CurrentUser | null {
        return this.currentInputs.context.globalState.user ?? null
    }

    get isMobile(): boolean {
        return isMobileOnboarding() || isMobileViewportBrowser()
    }

    get extensionInstalled(): boolean {
        return hasMemexExtensionInjection()
    }

    get websiteDownloadInfo(): WebsiteDownloadInfo {
        return getWebsiteDownloadInfo()
    }

    get isKindleImportOnboarding(): boolean {
        return (
            new URLSearchParams(this.currentInputs.location.search).get(
                KINDLE_IMPORT_ONBOARDING_QUERY_PARAM,
            ) === '1'
        )
    }

    get isLandingDemoSignupConversion(): boolean {
        return isLandingDemoSignupConversionSearch(
            this.currentInputs.location.search,
        )
    }

    get dashboardPath(): string {
        return (
            getSafePostAuthNextPath(this.currentInputs.location.search) ??
            `/dashboard${getPreservedMobileSearch(this.currentInputs.location.search)}`
        )
    }

    get onboardingPath(): OnboardingPathDoc | null {
        const path = this.currentUser?.onboardingPath
        return path != null ? normalizeOnboardingPath(path) : null
    }

    get onboardingRuntime(): OnboardingRuntimeContext {
        return {
            platform: this.isMobile ? 'mobile' : 'desktop',
            extensionInstalled: this.extensionInstalled,
        }
    }

    get currentOnboardingStepId(): OnboardingStepId | null {
        const path = this.onboardingPath
        return path != null
            ? getCurrentOnboardingStepId(path, this.onboardingRuntime)
            : 'questionnaire'
    }

    get requestedHashStepId(): OnboardingStepId | null {
        return getGetStartedHashStepId(this.currentInputs.location.hash)
    }

    get stepId(): OnboardingStepId | null {
        if (
            !this.isMobile &&
            !this.extensionInstalled &&
            this.onboardingPath?.progress.questionnaire != null
        ) {
            return 'questionnaire'
        }
        return this.requestedHashStepId ?? this.currentOnboardingStepId
    }

    get stepCopy() {
        return getOnboardingStepCopy(this.stepId, this.isMobile)
    }

    get nextStepId(): OnboardingStepId | null {
        const path = this.onboardingPath
        const stepId = this.stepId
        return path != null && stepId != null
            ? getNextOnboardingStepId(path, stepId, this.onboardingRuntime)
            : null
    }

    get previousStepId(): OnboardingStepId | null {
        const path = this.onboardingPath
        const stepId = this.stepId
        return path != null && stepId != null
            ? getPreviousOnboardingStepId(path, stepId, this.onboardingRuntime)
            : null
    }

    get shouldRedirectGetStartedToDashboard(): boolean {
        const path = this.onboardingPath
        return (
            (!this.isKindleImportOnboarding &&
                path != null &&
                (path.status !== 'in_progress' ||
                    path.progress.onboarding_complete != null)) ||
            (path != null &&
                this.isMobile &&
                path.progress.questionnaire != null)
        )
    }

    get shouldRouteLandingDemoConversionToPricing(): boolean {
        const path = this.onboardingPath
        return (
            this.isLandingDemoSignupConversion &&
            path?.progress.questionnaire != null &&
            this.extensionInstalled &&
            new URLSearchParams(this.currentInputs.location.search).get(
                EXTENSION_ONBOARDING_QUERY_PARAM,
            ) !== '1'
        )
    }

    get isKindleImportInstallStep(): boolean {
        return (
            this.isKindleImportOnboarding &&
            !this.extensionInstalled &&
            !this.isMobile
        )
    }

    get isMobileAppStep(): boolean {
        return this.stepId === 'mobile-app-share'
    }

    get isIntegrationsStep(): boolean {
        return this.stepId === 'integrations-handoff'
    }

    get shouldShowMobileFeatureIntroduction(): boolean {
        return (
            this.isMobile &&
            this.stepId === 'questionnaire' &&
            this.onboardingPath?.progress.questionnaire == null &&
            this.state.currentMobileFeatureIntroductionPage <
                MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT
        )
    }

    get questionnairePageIds(): QuestionnairePageId[] {
        const pages: QuestionnairePageId[] = ['mcp-setup']

        if (!this.isMobile) {
            pages.push('browser-extension')
        }

        return pages
    }

    get currentQuestionnairePageId(): QuestionnairePageId {
        return (
            this.questionnairePageIds[this.state.currentQuestionPage] ??
            'mcp-setup'
        )
    }

    get questionnairePageCount(): number {
        return this.questionnairePageIds.length
    }

    get questionnaireContinueLabel(): string {
        if (this.state.currentQuestionPage < this.questionnairePageCount - 1) {
            return 'Next'
        }
        return this.currentQuestionnairePageId === 'browser-extension' &&
            !this.extensionInstalled
            ? 'Continue without extension'
            : 'Finish'
    }

    get currentStepContinueLabel(): string {
        return this.nextStepId == null ? 'Finish' : 'Next'
    }

    getExtensionTutorialUrl(path: OnboardingPathDoc): string | null {
        if (
            !this.extensionInstalled ||
            this.isMobile ||
            path.status !== 'in_progress' ||
            path.progress.questionnaire == null ||
            path.progress['extension-tutorial-started'] == null ||
            path.progress.onboarding_complete != null ||
            new URLSearchParams(this.currentInputs.location.search).get(
                EXTENSION_ONBOARDING_QUERY_PARAM,
            ) !== '1'
        ) {
            return null
        }
        const tutorialUrl = getOnboardingStepEntryUrl(
            path,
            getCurrentOnboardingStepId(path, this.onboardingRuntime),
            this.onboardingRuntime,
        )
        if (tutorialUrl == null || !isOnboardingMemexDomainUrl(tutorialUrl)) {
            return tutorialUrl
        }
        const parsedUrl = new URL(tutorialUrl)
        return getMemexUrl(
            `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`,
        )
    }
}
