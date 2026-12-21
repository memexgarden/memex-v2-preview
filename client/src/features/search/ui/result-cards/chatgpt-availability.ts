import type { ChatGptComposerRemoteInterface } from '@/features/chatgpt-composer/types'

type ChatGptAvailability = {
    request: Promise<boolean>
    value: boolean | undefined
}

// One ChatGPT composer serves the page, so all result cards share its answer.
const availabilityByComposer = new WeakMap<
    ChatGptComposerRemoteInterface,
    ChatGptAvailability
>()

/** The composer's answer, or undefined while no card has received it yet. */
export const getKnownChatGptAvailability = (
    composer: ChatGptComposerRemoteInterface | undefined,
): boolean | undefined =>
    composer == null ? false : availabilityByComposer.get(composer)?.value

/**
 * Asks the composer once for all cards. A failed request is forgotten, so the
 * next card asks again.
 */
export const loadChatGptAvailability = (
    composer: ChatGptComposerRemoteInterface,
): Promise<boolean> => {
    const known = availabilityByComposer.get(composer)
    if (known != null) {
        return known.request
    }
    const availability: ChatGptAvailability = {
        request: composer.isAvailable().then(
            (value) => {
                availability.value = value
                return value
            },
            (error: unknown) => {
                availabilityByComposer.delete(composer)
                throw error
            },
        ),
        value: undefined,
    }
    availabilityByComposer.set(composer, availability)
    return availability.request
}
