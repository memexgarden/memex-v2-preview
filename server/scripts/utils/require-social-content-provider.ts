import {
    memexSocialProviderModeSchema,
    type MemexSocialOperation,
} from '@app/common/features/self-hosting/providers'
import { getSocialContentProviderCapabilities } from '../../src/features/social-content/services/index'

const SELECTABLE_PROVIDER_MODES = memexSocialProviderModeSchema.options.filter(
    (mode) => mode !== 'disabled',
)

export function requireExplicitSocialContentProvider(
    operation: MemexSocialOperation,
): void {
    const configuredMode = process.env.MEMEX_SOCIAL_PROVIDER_MODE?.trim()
    const parsedMode = memexSocialProviderModeSchema.safeParse(configuredMode)

    if (!parsedMode.success || parsedMode.data === 'disabled') {
        throw new Error(
            `MEMEX_SOCIAL_PROVIDER_MODE must be explicitly set to ` +
                `${SELECTABLE_PROVIDER_MODES.join(', ')} for ${operation}`,
        )
    }

    const capabilities = getSocialContentProviderCapabilities()
    if (!capabilities.configured) {
        throw new Error(
            `Social provider ${parsedMode.data} is not fully configured for ${operation}`,
        )
    }
    if (!capabilities.operations.includes(operation)) {
        throw new Error(
            `Social provider ${parsedMode.data} does not enable ${operation}`,
        )
    }
}
