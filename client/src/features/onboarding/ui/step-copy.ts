import type { OnboardingStepId } from '@app/common/features/onboarding/types'

export function getOnboardingStepCopy(
    stepId: OnboardingStepId | null,
    isMobile: boolean,
): {
    title: string
    subtitle: string
    nextLabel: string
} {
    switch (stepId) {
        case 'desktop-install-extension':
            return {
                title: 'Install the extension',
                subtitle:
                    'Memex works best with the browser extension. You can continue with only the web app, but capture and recall are much smoother with the extension installed.',
                nextLabel: 'Next',
            }
        case 'mobile-app-share':
            return {
                title: 'Save anything with share-to',
                subtitle:
                    'On mobile, use the share sheet to send web pages, videos, and posts straight into Memex.',
                nextLabel: 'Next',
            }
        case 'questionnaire':
        default:
            return {
                title: isMobile
                    ? 'Set up Memex for mobile'
                    : 'Set up Memex for the way you work',
                subtitle:
                    'Tell us what you want to use first so we can build your onboarding path and keep progress synced across steps.',
                nextLabel: 'Next',
            }
    }
}
