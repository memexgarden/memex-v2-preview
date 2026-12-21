import { Logic } from '@app/common/features/core/logic/logic'
import type { IconSource } from '@/features/icons/types'
import { CameraIcon } from '@/features/icons'

const VORTEX_ICONS: ReadonlyArray<IconSource> = [
    'wikipediaLogoWhite',
    'reddit',
    'youtubeLogo',
    'linkedin',
    'tiktokLogo',
    CameraIcon,
    'spotifyLogo',
    'adobePDF',
    'substackLogo',
    'facebook',
]

const ROW_COUNT = 8
const ROW_DURATION_MS = 24000

export type IconRow = {
    id: number
    icons: IconSource[]
}

// The compact layout displays columns 1, 2, 5, 6, 9 and 10. Check its
// neighbours too, since hiding columns brings distant icons together.
const compactColumns = [1, 2, 5, 6, 9, 10]

function createRow(id: number, below?: IconRow, second?: IconRow): IconRow {
    const icons: IconSource[] = []
    for (let column = 0; column < 12; column++) {
        const excluded = new Set([
            icons[column - 1],
            icons[column - 2],
            below?.icons[column - 1],
            below?.icons[column],
            below?.icons[column + 1],
            second?.icons[column],
        ])
        const compact = compactColumns.indexOf(column)
        if (compact >= 2) excluded.add(icons[compactColumns[compact - 2]])
        if (compact > 0) {
            const previous = compactColumns[compact - 1]
            excluded.add(icons[previous])
            excluded.add(below?.icons[previous])
        }
        if (compact >= 0 && compact + 1 < compactColumns.length)
            excluded.add(below?.icons[compactColumns[compact + 1]])
        const choices = VORTEX_ICONS.filter((icon) => !excluded.has(icon))
        icons.push(choices[Math.floor(Math.random() * choices.length)])
    }
    return { id, icons }
}

function initialRows(rain: boolean): IconRow[] {
    const rows: IconRow[] = []
    for (let id = ROW_COUNT - 1; id >= (rain ? -1 : 0); id--) {
        rows.unshift(
            rain
                ? createRow(id, rows[0], rows[1])
                : {
                      id,
                      icons: Array.from(
                          { length: 12 },
                          (_, column) =>
                              VORTEX_ICONS[
                                  (id * 12 + column) % VORTEX_ICONS.length
                              ],
                      ),
                  },
        )
    }
    return rows
}

type Inputs = { shouldTriggerReveal: boolean }

export class SaveStateIconMarqueeLogic extends Logic<
    { initialInputs: Inputs; rain: boolean },
    { rows: IconRow[]; mounted: boolean }
> {
    private reveal?: number
    private animation?: Animation
    private observer?: IntersectionObserver
    private visible = false
    private motion?: MediaQueryList

    constructor(deps: { initialInputs: Inputs; rain: boolean }) {
        super({
            deps,
            initialState: { rows: initialRows(deps.rain), mounted: false },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (this.deps.rain) {
            this.motion = window.matchMedia('(prefers-reduced-motion: reduce)')
            this.motion.addEventListener('change', this.syncPlayback, {
                signal: this.signal,
            })
            document.addEventListener('visibilitychange', this.syncPlayback, {
                signal: this.signal,
            })
            this.observer = new IntersectionObserver(([entry]) => {
                this.visible = entry.isIntersecting
                this.syncPlayback()
            })
        }
        this.refresh()
    }

    private syncPlayback = (): void => {
        if (!this.animation || this.animation.playState === 'finished') return
        if (this.visible && !document.hidden && !this.motion?.matches)
            this.animation.play()
        else this.animation.pause()
    }

    // Only the incoming row has this ref. React commits it and drops the
    // bottom row before the next compositor animation starts.
    setIncomingRow = (row: HTMLDivElement | null): void => {
        this.animation?.cancel()
        this.animation = undefined
        this.observer?.disconnect()
        const track = row?.parentElement
        if (!track) return
        this.observer?.observe(track)
        this.animation = track.animate(
            [
                { transform: 'translateY(0)' },
                { transform: `translateY(${100 / ROW_COUNT}%)` },
            ],
            { duration: ROW_DURATION_MS, fill: 'forwards' },
        )
        this.animation.onfinish = () => {
            if (this.signal.aborted || !this.state.mounted) return
            const rows = this.state.rows
            this.setState({
                rows: [
                    createRow(rows[0].id - 1, rows[0], rows[1]),
                    ...rows.slice(0, -1),
                ],
            })
        }
        this.syncPlayback()
    }

    protected onInputsChange(previous: Inputs): void {
        if (
            previous.shouldTriggerReveal !==
            this.currentInputs.shouldTriggerReveal
        )
            this.refresh()
    }

    protected async onCleanup(): Promise<void> {
        window.clearTimeout(this.reveal)
        this.setIncomingRow(null)
    }

    private refresh(): void {
        window.clearTimeout(this.reveal)
        if (!this.currentInputs.shouldTriggerReveal) {
            this.setState({ mounted: false })
            return
        }
        this.reveal = window.setTimeout(
            () => this.setState({ mounted: true }),
            100,
        )
    }
}
