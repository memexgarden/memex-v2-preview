import { Logic } from '@app/common/features/core/logic/logic'

const muted = { opacity: 0.3, filter: 'grayscale(1)' }
const focused = { opacity: 1, filter: 'grayscale(0)' }

// Each line's progress runs from entering the bottom to leaving the top.
function animateLines(group: HTMLDivElement): Animation[] {
    const { ViewTimeline } = window as Window & {
        ViewTimeline?: new (options: { subject: Element }) => AnimationTimeline
    }
    if (!ViewTimeline) return []
    return Array.from(group.children, (line, index) => {
        const start = index === 0 ? focused : muted
        return line.animate(
            [
                { ...start, offset: 0 },
                { ...start, offset: 0.32 },
                { ...focused, offset: 0.44 },
                { ...focused, offset: 0.62 },
                { ...muted, offset: 0.74 },
                { ...muted, offset: 1 },
            ],
            { timeline: new ViewTimeline({ subject: line }), fill: 'both' },
        )
    })
}

export class StatementLogic extends Logic<
    Record<string, never>,
    Record<string, never>
> {
    readonly groupRef = { current: null as HTMLDivElement | null }
    readonly logosRef = { current: null as HTMLSpanElement | null }

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: {} })
    }

    protected async onInitialize(): Promise<void> {
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        const group = this.groupRef.current
        const logos = this.logosRef.current
        if (!group || !logos) return
        let animations: Animation[] = []
        const stop = () => {
            for (const animation of animations) animation.cancel()
            animations = []
        }
        const update = () => {
            stop()
            if (motion.matches) return
            animations = animateLines(group)
            const step = 2000
            const duration = step * logos.children.length
            const hidden = {
                opacity: 0,
                filter: 'blur(5px)',
                transform: 'scale(1.35)',
            }
            const visible = {
                opacity: 1,
                filter: 'blur(0px)',
                transform: 'scale(1)',
            }
            Array.from(logos.children).forEach((logo, index) => {
                animations.push(
                    logo.animate(
                        [
                            { ...hidden, offset: 0, easing: 'ease-out' },
                            { ...visible, offset: 300 / duration },
                            {
                                ...visible,
                                offset: step / duration,
                                easing: 'ease-in',
                            },
                            { ...hidden, offset: (step + 300) / duration },
                            { ...hidden, offset: 1 },
                        ],
                        {
                            duration,
                            delay: index * step - duration - 300,
                            iterations: Infinity,
                        },
                    ),
                )
            })
        }
        update()
        motion.addEventListener('change', update)
        this.registerCleanup(() => {
            motion.removeEventListener('change', update)
            stop()
        })
    }
}
