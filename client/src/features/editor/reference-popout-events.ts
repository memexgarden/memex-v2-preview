const REFERENCE_POPOUT_OPEN_EVENT = 'memex-reference-popout-open'

interface ReferencePopoutOpened {
    popoutId: string
}

declare global {
    interface WindowEventMap {
        [REFERENCE_POPOUT_OPEN_EVENT]: CustomEvent<ReferencePopoutOpened>
    }
}

export interface ReferencePopoutEvents {
    listen(
        listener: (event: ReferencePopoutOpened | undefined) => void,
    ): () => void
    emit(event: ReferencePopoutOpened): void
}

export const referencePopoutEvents: ReferencePopoutEvents = {
    listen(listener) {
        const target = window
        const onOpen = (
            event: WindowEventMap[typeof REFERENCE_POPOUT_OPEN_EVENT],
        ) => listener(event.detail)
        target.addEventListener(REFERENCE_POPOUT_OPEN_EVENT, onOpen)
        return () =>
            target.removeEventListener(REFERENCE_POPOUT_OPEN_EVENT, onOpen)
    },
    emit(event) {
        window.dispatchEvent(
            new CustomEvent(REFERENCE_POPOUT_OPEN_EVENT, { detail: event }),
        )
    },
}
