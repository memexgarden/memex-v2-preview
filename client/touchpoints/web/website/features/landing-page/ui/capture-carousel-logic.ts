import { Logic } from '@app/common/features/core/logic/logic'
import { observeResize } from '@/features/core/logic/observe-resize'

const speed = 34 // CSS pixels per second
const wrap = (x: number, width: number) => ((x % width) + width) % width
const at = (x: number) => ({ transform: `translateX(${-x}px)` })

// At the seam the repeated cards look identical. Jump between the copies
// at the same instant so the browser can ease the whole move in one pass.
function slideFrames(start: number, distance: number, width: number) {
    const end = start + distance
    if (end >= 0 && end <= width) return [at(start), at(end)]
    const edge = end < 0 ? 0 : width
    const offset = (edge - start) / distance
    return [
        at(start),
        { ...at(edge), offset },
        { ...at(width - edge), offset },
        at(wrap(end, width)),
    ]
}

export class CaptureCarouselLogic extends Logic<
    Record<string, never>,
    { selected: string | null }
> {
    readonly viewport = { current: null as HTMLDivElement | null }
    readonly track = { current: null as HTMLDivElement | null }
    private width = 0
    private position = 0
    private velocity = 0
    private frame = 0
    private lastTime = 0
    private resumeAt = 0
    private hover = false
    private visible = false
    private reduced = false
    private animation?: Animation
    private selectedCard?: HTMLElement
    private drag?: { id: number; x: number; time: number }
    private seek?: {
        start: number
        distance: number
        animation: Animation
    }

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: { selected: null } })
    }

    protected async onInitialize() {
        const viewport = this.viewport.current
        const track = this.track.current
        const group = track?.firstElementChild
        if (!viewport || !track || !group) return
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        const syncMotion = () => {
            this.reduced = motion.matches
            if (this.reduced) {
                this.velocity = 0
                this.finishSeek()
            }
            this.start()
        }
        syncMotion()
        motion.addEventListener('change', syncMotion)
        viewport.addEventListener('wheel', this.wheel, { passive: false })
        const observer = new IntersectionObserver(([entry]) => {
            this.visible = entry.isIntersecting
            this.lastTime = 0
            this.start()
        })
        observer.observe(viewport)
        const container = viewport.parentElement!
        this.registerCleanup(
            observeResize([container, group], () => {
                window.frameElement?.setAttribute(
                    'height',
                    String(container.offsetHeight),
                )
                const width = group.getBoundingClientRect().width
                if (!width) return
                this.finishSeek()
                if (this.selectedCard) {
                    this.position =
                        this.selectedCard.offsetLeft +
                        (this.selectedCard.offsetWidth - viewport.clientWidth) /
                            2
                } else if (this.width) {
                    this.position *= width / this.width
                }
                if (width === this.width) {
                    this.paint()
                    return
                }
                this.width = width
                // A paused timeline keeps fractional pixels through drags and wraparound.
                this.animation?.cancel()
                this.animation = track.animate([at(0), at(width)], {
                    duration: width,
                    fill: 'both',
                })
                this.animation.pause()
                this.paint()
                this.start()
            }),
        )
        this.registerCleanup(() => {
            observer.disconnect()
            viewport.removeEventListener('wheel', this.wheel)
            motion.removeEventListener('change', syncMotion)
            cancelAnimationFrame(this.frame)
            this.seek?.animation.cancel()
            this.animation?.cancel()
        })
    }

    private paint() {
        if (this.animation)
            this.animation.currentTime = wrap(this.position, this.width)
    }

    private start() {
        if (
            !this.visible ||
            !this.width ||
            this.frame ||
            this.seek ||
            this.drag ||
            this.reduced
        )
            return
        this.frame = requestAnimationFrame(this.tick)
    }

    private tick = (now: number) => {
        this.frame = 0
        if (!this.visible || this.drag || this.reduced || this.seek) return
        const dt = this.lastTime
            ? Math.max(0, Math.min((now - this.lastTime) / 1000, 0.05))
            : 0
        this.lastTime = now
        const auto = !this.hover && now >= this.resumeAt
        if (auto && this.selectedCard) this.clearSelection()
        const target = auto ? speed : 0
        this.velocity +=
            (target - this.velocity) * (1 - Math.exp(-dt * (auto ? 5 : 9)))
        if (!auto && Math.abs(this.velocity) < 0.5) {
            this.velocity = 0
            if (this.hover) return
        }
        this.position += this.velocity * dt
        this.paint()
        this.start()
    }

    private finishSeek(interrupted = false) {
        if (!this.seek) return
        const { start, distance, animation } = this.seek
        const progress = interrupted
            ? (animation.effect?.getComputedTiming().progress ?? 0)
            : 1
        this.position = start + distance * progress
        animation.onfinish = null
        animation.cancel()
        this.seek = undefined
        this.paint()
        this.start()
    }

    show = (label: string) => {
        const track = this.track.current
        const group = track?.firstElementChild
        const viewport = this.viewport.current
        if (!track || !group || !viewport || !this.width || this.drag) return
        const matches = Array.from(
            group.querySelectorAll<HTMLElement>('[data-example]'),
        ).filter((card) => card.dataset.example === label)
        if (!matches.length) return
        this.finishSeek(true)
        const previous = this.selectedCard
            ? matches.indexOf(this.selectedCard)
            : -1
        const card = matches[(previous + 1) % matches.length]
        this.selectedCard = card
        const center = this.position + viewport.clientWidth / 2
        const distance =
            wrap(
                card.offsetLeft +
                    card.offsetWidth / 2 -
                    center +
                    this.width / 2,
                this.width,
            ) -
            this.width / 2
        const duration = Math.min(850, 320 + Math.abs(distance) * 0.18)
        this.velocity = 0
        this.resumeAt = performance.now() + duration + 3000
        this.setState({ selected: label })
        if (this.reduced) {
            this.position += distance
            this.paint()
            return
        }
        const start = wrap(this.position, this.width)
        const animation = track.animate(
            slideFrames(start, distance, this.width),
            {
                duration,
                easing: 'ease-in-out',
                fill: 'both',
            },
        )
        this.seek = { start, distance, animation }
        animation.onfinish = () => this.finishSeek()
    }

    enter = (event: React.PointerEvent) => {
        if (event.pointerType === 'touch') return
        this.hover = true
        if (!this.drag) this.velocity = 0
    }
    leave = () => {
        this.hover = false
        this.start()
    }

    private clearSelection() {
        this.selectedCard = undefined
        if (this.state.selected) this.setState({ selected: null })
    }

    private interrupt() {
        this.finishSeek(true)
        this.velocity = 0
        this.clearSelection()
    }

    grab = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!event.isPrimary || event.button !== 0) return
        this.interrupt()
        event.currentTarget.setPointerCapture(event.pointerId)
        this.drag = {
            id: event.pointerId,
            x: event.clientX,
            time: event.timeStamp,
        }
    }

    move = (event: React.PointerEvent) => {
        const drag = this.drag
        if (!drag || drag.id !== event.pointerId) return
        const dx = drag.x - event.clientX
        const dt = Math.max(event.timeStamp - drag.time, 4)
        const velocity = this.velocity * 0.5 + (dx * 500) / dt
        this.velocity = Math.max(-2000, Math.min(velocity, 2000))
        this.position += dx
        drag.x = event.clientX
        drag.time = event.timeStamp
        this.paint()
    }

    release = (event: React.PointerEvent) => {
        if (this.drag?.id !== event.pointerId) return
        if (
            event.type === 'pointercancel' ||
            event.timeStamp - this.drag.time > 70 ||
            this.reduced
        )
            this.velocity = 0
        this.drag = undefined
        this.lastTime = performance.now()
        this.resumeAt = this.lastTime + 1200
        this.start()
    }

    private wheel = (event: WheelEvent) => {
        if (event.ctrlKey || this.drag) return
        const delta =
            event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX
        if (
            !delta ||
            (!event.shiftKey && Math.abs(delta) < Math.abs(event.deltaY))
        )
            return
        event.preventDefault()
        this.interrupt()
        this.position +=
            delta *
            (event.deltaMode === 1
                ? 16
                : event.deltaMode === 2
                  ? this.viewport.current!.clientWidth
                  : 1)
        this.resumeAt = performance.now() + 1200
        this.paint()
        this.start()
    }
}
