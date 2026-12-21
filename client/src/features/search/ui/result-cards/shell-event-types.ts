export type ElementRefObject<T> = { current: T | null }

export const createElementRef = <T>(): ElementRefObject<T> => ({
    current: null,
})

export interface CardSyntheticEvent<T extends EventTarget = EventTarget> {
    target: EventTarget
    currentTarget: T
    nativeEvent: Event
    preventDefault(): void
    stopPropagation(): void
}

export interface CardMouseEvent<
    T extends EventTarget = EventTarget,
> extends CardSyntheticEvent<T> {
    altKey: boolean
    button: number
    clientX: number
    clientY: number
    ctrlKey: boolean
    metaKey: boolean
    shiftKey: boolean
}

export interface CardPointerEvent<
    T extends EventTarget = EventTarget,
> extends CardMouseEvent<T> {
    pointerType: string
}

export interface CardKeyboardEvent<
    T extends EventTarget = EventTarget,
> extends CardSyntheticEvent<T> {
    altKey: boolean
    ctrlKey: boolean
    key: string
    metaKey: boolean
    repeat: boolean
    shiftKey: boolean
}

export interface CardTouchEvent<
    T extends EventTarget = EventTarget,
> extends CardSyntheticEvent<T> {
    touches: {
        readonly length: number
        readonly [index: number]: { readonly clientY: number } | undefined
    }
}

export interface CardDragEvent<
    T extends EventTarget = EventTarget,
> extends CardMouseEvent<T> {
    dataTransfer: DataTransfer
}
