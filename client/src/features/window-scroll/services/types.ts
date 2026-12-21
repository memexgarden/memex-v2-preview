import type { Unsubscribe } from '@app/common/features/core/events/event-emitter'

export interface WindowScrollServiceInterface {
    /** The vertical scroll position of the window, in pixels. */
    readonly position: number
    scrollTo(position: number): void
    listen(listener: (position: number) => void): Unsubscribe
}
