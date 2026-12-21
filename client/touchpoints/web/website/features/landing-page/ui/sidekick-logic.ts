import { Logic } from '@app/common/features/core/logic/logic'

export class SidekickLogic extends Logic<
    Record<string, never>,
    Record<string, never>
> {
    private frame: HTMLDivElement | null = null
    private line: HTMLDivElement | null = null
    private list: HTMLOListElement | null = null
    private motion?: MediaQueryList
    private observer?: IntersectionObserver
    private animations: Animation[] = []

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: {} })
    }

    readonly frameRef = (frame: HTMLDivElement | null) => {
        this.frame = frame
        this.sync()
    }

    readonly lineRef = (line: HTMLDivElement | null) => {
        this.line = line
        this.sync()
    }

    readonly summaryRef = (list: HTMLOListElement | null) => {
        this.list = list
        this.sync()
    }

    protected async onInitialize(): Promise<void> {
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        this.motion = motion
        motion.addEventListener('change', this.sync)
        this.registerCleanup(() => {
            motion.removeEventListener('change', this.sync)
            this.motion = undefined
            this.stop()
        })
        this.sync()
    }

    private sync = () => {
        this.stop()
        const { frame, line, list, motion } = this
        if (!motion || motion.matches || !frame || !line || !list) return
        const summaryHold = 4000
        const fadeStart = 3660 + (list.children.length - 1) * 540 + summaryHold
        const loop = { duration: fadeStart + 1000, iterations: Infinity }
        const at = (ms: number) => ms / loop.duration
        const scanning = { opacity: 1, transform: 'translateY(0) scale(1.05)' }
        const offscreen = {
            opacity: 0,
            transform: 'translateY(-150%) scale(1)',
        }
        const hidden = { opacity: 0, transform: 'translateY(25%)' }
        const shown = { opacity: 1, transform: 'translateY(0)' }
        this.animations = [
            frame.animate(
                [
                    { ...scanning, offset: 0 },
                    { ...scanning, offset: at(2500), easing: 'ease-in-out' },
                    { ...offscreen, offset: at(3200) },
                    {
                        ...offscreen,
                        offset: at(fadeStart + 400),
                        easing: 'ease-in-out',
                    },
                    { ...scanning, offset: 1 },
                ],
                loop,
            ),
            line.animate(
                [
                    { opacity: 0, transform: 'translateY(-100%)', offset: 0 },
                    {
                        opacity: 1,
                        transform: 'translateY(-95%)',
                        offset: at(360),
                    },
                    {
                        opacity: 1,
                        transform: 'translateY(0)',
                        offset: at(2340),
                    },
                    {
                        opacity: 0,
                        transform: 'translateY(0)',
                        offset: at(2500),
                    },
                    { opacity: 0, transform: 'translateY(0)', offset: 1 },
                ],
                loop,
            ),
            ...Array.from(list.children, (row, index) =>
                row.animate(
                    [
                        { ...hidden, offset: 0 },
                        {
                            ...hidden,
                            offset: at(3200 + index * 540),
                            easing: 'ease-out',
                        },
                        { ...shown, offset: at(3660 + index * 540) },
                        { ...shown, offset: at(fadeStart) },
                        { ...hidden, offset: at(fadeStart + 400) },
                        { ...hidden, offset: 1 },
                    ],
                    loop,
                ),
            ),
        ]
        const animations = this.animations
        for (const animation of animations) animation.pause()
        // The list stays in place while the video slides out of view.
        this.observer = new IntersectionObserver(([entry]) => {
            if (animations !== this.animations) return
            for (const animation of animations) {
                if (entry.isIntersecting) animation.play()
                else animation.pause()
            }
        })
        this.observer.observe(list)
    }

    private stop() {
        this.observer?.disconnect()
        this.observer = undefined
        for (const animation of this.animations) animation.cancel()
        this.animations = []
    }
}
