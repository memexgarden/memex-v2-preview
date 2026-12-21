import type { Unsubscribe } from '@app/common/features/core/events/event-emitter'
import type { WindowScrollServiceInterface } from './types.js'

export class BrowserWindowScrollService implements WindowScrollServiceInterface {
    get position(): number {
        return window.scrollY
    }

    scrollTo(position: number): void {
        window.scrollTo(0, position)
    }

    listen(listener: (position: number) => void): Unsubscribe {
        const onScroll = () => listener(window.scrollY)
        window.addEventListener('scroll', onScroll, { passive: true })
        return () => window.removeEventListener('scroll', onScroll)
    }
}
