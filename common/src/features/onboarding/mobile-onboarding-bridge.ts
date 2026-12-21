export const MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE =
    'MEMEX_MOBILE_ONBOARDING_COMPLETE'

export interface MobileOnboardingCompleteBridgeRequest {
    type: typeof MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE
}

export function parseMobileOnboardingCompleteBridgeRequest(
    rawData: string,
): MobileOnboardingCompleteBridgeRequest | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
        }

        if (parsed.type !== MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE) {
            return null
        }

        return {
            type: parsed.type,
        }
    } catch {
        return null
    }
}
