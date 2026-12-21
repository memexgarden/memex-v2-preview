import { Logic } from '@app/common/features/core/logic/logic'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'

export const providerRings = [
    { name: 'outer', width: 1585, duration: 120000 },
    { name: 'middle', width: 898, duration: 110000 },
    { name: 'inner', width: 693, duration: 82000 },
] as const

type Dependencies = {
    errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'>
}

export class HeroOrbitLogic extends Logic<Dependencies, { ready: boolean }> {
    readonly orbitRef: { current: HTMLDivElement | null } = { current: null }

    constructor(deps: Dependencies) {
        super({ deps, initialState: { ready: false } })
    }

    protected async onInitialize(): Promise<void> {
        const orbit = this.orbitRef.current
        if (!orbit) return
        const { errorHandling } = this.deps
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        try {
            const images = Array.from(orbit.querySelectorAll('img'))
            await Promise.all(images.map((image) => image.decode()))
            if (this.signal.aborted) return

            const animations = images.map((ring, index) =>
                ring.animate(
                    [
                        { transform: 'rotate(0turn)' },
                        { transform: 'rotate(1turn)' },
                    ],
                    {
                        duration: providerRings[index].duration,
                        easing: 'linear',
                        iterations: Infinity,
                    },
                ),
            )
            let visible = true
            const update = () => {
                for (const animation of animations) {
                    if (visible && !motion.matches) animation.play()
                    else animation.pause()
                }
            }
            const observer = new IntersectionObserver(([entry]) => {
                visible = entry.isIntersecting
                update()
            })
            update()
            observer.observe(orbit)
            motion.addEventListener('change', update)
            this.registerCleanup(() => {
                motion.removeEventListener('change', update)
                observer.disconnect()
                for (const animation of animations) animation.cancel()
            })
            await Promise.all(animations.map((animation) => animation.ready))
            if (this.signal.aborted) return
            this.setState({ ready: true })
        } catch (error) {
            if (this.signal.aborted) return
            errorHandling.captureError(error, {
                context: 'Prepare landing page hero icons',
                errorClass: 'red',
            })
            throw error
        }
    }
}
