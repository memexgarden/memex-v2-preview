import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type { CompleteOnboardingOutput } from '@app/common/features/onboarding/cloud-functions/types'
import type {
    OnboardingContentType,
    OnboardingActionEvent,
    OnboardingPathDoc,
    OnboardingSubstepId,
} from '@app/common/features/onboarding/types'

export type OnboardingBackgroundEvent = {
    type: 'onboardingPathChanged'
    onboardingPath: OnboardingPathDoc | null
    userId?: string
}

export interface OnboardingBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<OnboardingBackgroundEvent> {
    openOptionsPage: (params: { requestAutoUpdate?: boolean }) => Promise<void>
    getCurrentOnboardingPath: () => Promise<OnboardingPathDoc | null>
    saveCurrentOnboardingPath: (
        path: OnboardingPathDoc,
        options?: { expectedUserId: string },
    ) => Promise<OnboardingPathDoc>
    completeSubsteps: (params: {
        substepIds: OnboardingSubstepId[]
    }) => Promise<OnboardingPathDoc | null>
    trackAction: (params: {
        action: OnboardingActionEvent['kind']
        url?: string
    }) => Promise<OnboardingPathDoc | null>
    trackContentSaved: (params: {
        contentType: OnboardingContentType
    }) => Promise<OnboardingPathDoc | null>
    startExtensionTutorial: () => Promise<OnboardingPathDoc | null>
    trackAnnotationSave: (params: {
        newSelectors: Array<{
            id: string
            metadata: Record<string, unknown>
            targetContentId: string
        }>
    }) => Promise<OnboardingPathDoc | null>
    trackTwitterInteraction: (params: {
        url: string
        interaction: 'save' | 'like' | 'bookmark' | 'retweet'
    }) => Promise<OnboardingPathDoc | null>
    trackSummarizeStart: (params: {
        url: string
    }) => Promise<OnboardingPathDoc | null>
    applyCurrentOfferAction: (params: {
        action: 'dismiss' | 'checkout-start' | 'checkout-success'
    }) => Promise<{
        path: OnboardingPathDoc | null
        entitlements: UsageEntitlement | null
    }>
    completeCurrentOnboarding: () => Promise<CompleteOnboardingOutput | null>
    getTabId: () => Promise<number | null>
    closeCurrentTab?: () => Promise<void>
    simulateUpdate: (params: {
        newVersion?: string
        reason?: 'update' | 'updateAnnouncement'
    }) => Promise<void>
    requestAutoUpdatePermission: () => Promise<void>
    onAutoUpdatePermissionGranted: () => Promise<void>
}

export interface OnboardingBackgroundState {}
