import type { AIChatSelectedModel } from '@app/common/features/ai-chat/types'

export function getAIChatModelProviderId(
    model: Pick<AIChatSelectedModel, 'id' | 'provider'>,
): string | undefined {
    const separatorIndex = model.id.indexOf('/')
    if (separatorIndex > 0) {
        return normalizeAIChatModelProviderId(model.id.slice(0, separatorIndex))
    }

    const provider = model.provider?.trim()
    return provider ? normalizeAIChatModelProviderId(provider) : undefined
}

export function normalizeAIChatModelProviderId(provider: string): string {
    return (
        provider.startsWith('~') ? provider.slice(1) : provider
    ).toLowerCase()
}

export function formatAIChatModelNameWithoutProviderPrefix(
    name: string,
): string {
    const trimmedName = name.trim()
    const separatorIndex = trimmedName.indexOf(': ')

    return separatorIndex >= 0
        ? trimmedName.slice(separatorIndex + 2)
        : trimmedName
}
