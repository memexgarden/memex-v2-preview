import { Logic } from '@app/common/features/core/logic/logic'

export const heroPhrases = [
    { text: 'Claude writes', icon: 'claude', invertInDark: false },
    { text: 'ChatGPT codes', icon: 'openAIicon', invertInDark: true },
    { text: 'Grok Bot markets', icon: 'grok', invertInDark: true },
    { text: 'OpenClaw reaches out', icon: 'openclaw', invertInDark: true },
] as const

// Sample the damped spring once so the browser can run the flip without a JS frame loop.
const mass = 1.2
const decay = 19 / (2 * mass)
const frequency = Math.sqrt(150 / mass - decay ** 2)
const entranceMs = 900
const exitMs = 220

function pose(distance: number) {
    return {
        transform: `translateY(${distance / 2}em) rotateX(${distance * 90}deg)`,
        opacity: 1 - Math.abs(distance),
        filter: `blur(${Math.abs(distance) * 4}px)`,
    }
}

const flips = [1, -1].map((direction) => ({
    exit: [pose(0), pose(direction)],
    enter: Array.from({ length: 55 }, (_, frame) => {
        if (frame === 54) return pose(0)
        const t = frame / 60
        const displacement =
            Math.exp(-decay * t) *
            (Math.cos(frequency * t) +
                (decay / frequency) * Math.sin(frequency * t))
        return pose(direction * displacement)
    }),
}))

export class MorphingHeroWordLogic extends Logic<
    Record<string, never>,
    { active: string }
> {
    readonly reelRef = { current: null as HTMLSpanElement | null }

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { active: heroPhrases[0].text } })
    }

    protected async onInitialize(): Promise<void> {
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        let index = 0
        let animations: Animation[] = []
        const rotation = window.setInterval(() => {
            const rows = this.reelRef.current?.children
            if (!rows || motion.matches || document.hidden) return
            const next = (index + 1) % heroPhrases.length
            this.setState({ active: heroPhrases[next].text })
            animations = [
                rows[index].animate(flips[index % 2].exit, {
                    duration: exitMs,
                    easing: 'cubic-bezier(0.4, 0, 1, 1)',
                }),
                rows[next].animate(flips[next % 2].enter, {
                    delay: exitMs,
                    duration: entranceMs,
                    fill: 'backwards',
                }),
            ]
            index = next
        }, 2400)
        this.registerCleanup(() => {
            window.clearInterval(rotation)
            for (const animation of animations.values()) animation.cancel()
        })
    }
}
