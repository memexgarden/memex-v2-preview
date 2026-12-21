import { useSyncExternalStore } from 'react'

/** A callback-ref target that only wakes components currently using the element. */
export class DomHost<T extends HTMLElement> {
    private element: T | null = null
    private readonly listeners = new Set<() => void>()

    attach = (element: T | null) => {
        if (element === this.element) return
        this.element = element
        this.listeners.forEach((notify) => notify())
    }

    getElement = () => this.element

    subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => {
            this.listeners.delete(notify)
        }
    }
}

const empty = () => null
const ignore = () => () => {}

export function useDomHost<T extends HTMLElement>(
    host: DomHost<T>,
    active: boolean,
) {
    return useSyncExternalStore(
        active ? host.subscribe : ignore,
        active ? host.getElement : empty,
        empty,
    )
}
