export type Listener = {
    eventTarget: EventTarget
    eventType: string
    listener: EventListener
    options?: AddEventListenerOptions
}

/**
 * Use the first parameter of the target's `on${TypeName}` handler if the
 * handler accepts `unknown[]` arguments. Otherwise use `Event`.
 * With strict function types, `EventType<HTMLElement, 'keydown'>` is `Event`.
 */
export type EventType<
    Target extends EventTarget,
    TypeName extends string,
> = `on${TypeName}` extends keyof Target
    ? Target[`on${TypeName}`] extends ((...args: unknown[]) => void) | null
        ? Parameters<NonNullable<Target[`on${TypeName}`]>>[0]
        : Event
    : Event

/**
 * Utility that provides a way to conveniently remove a set of DOM event
 * listeners when they are no longer needed.
 */
export class ListenerCollection {
    private _listeners: Map<symbol, Listener>

    constructor() {
        this._listeners = new Map()
    }

    /**
     * Add a listener and return an ID that can be used to remove it later
     */
    add<ListenerTarget extends EventTarget, Type extends string>(
        eventTarget: ListenerTarget,
        eventType: Type,
        listener: (event: EventType<ListenerTarget, Type>) => void,
        options?: AddEventListenerOptions,
    ) {
        eventTarget.addEventListener(eventType, listener, options)
        const symbol = Symbol()
        this._listeners.set(symbol, {
            eventTarget,
            eventType,
            listener,
            options,
        })
        return symbol
    }

    remove(listenerId: symbol) {
        const event = this._listeners.get(listenerId)
        if (event) {
            const { eventTarget, eventType, listener, options } = event
            eventTarget.removeEventListener(eventType, listener, options)
            this._listeners.delete(listenerId)
        }
    }

    removeAll() {
        this._listeners.forEach(
            ({ eventTarget, eventType, listener, options }) => {
                eventTarget.removeEventListener(eventType, listener, options)
            },
        )
        this._listeners.clear()
    }
}
