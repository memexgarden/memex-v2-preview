import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { IconKeys } from '@/features/icons/types'
import { ICON_EXT_PATH_REGISTRY } from '@/features/icons/constants'

export type EmptyViewsIconGridItem = {
    id: string
    icon: IconKeys
    iconSize?: string
    originalImage?: boolean
}

const EMPTY_VIEWS_SERVICE_ICON_ITEMS: readonly EmptyViewsIconGridItem[] = [
    { id: 'youtube', icon: 'youtubeLogo', originalImage: true },
    { id: 'x', icon: 'xLogo' },
    { id: 'reddit', icon: 'reddit', originalImage: true },
    { id: 'tiktok', icon: 'tiktokLogo', originalImage: true },
    { id: 'facebook', icon: 'facebook', originalImage: true },
    { id: 'linkedin', icon: 'linkedin', originalImage: true },
    { id: 'instagram', icon: 'instagramLogo', originalImage: true },
    { id: 'pinterest', icon: 'pinterest', originalImage: true },
    { id: 'substack', icon: 'substackLogo', originalImage: true },
    {
        id: 'obsidian',
        icon: 'obsidianMonochrome',
        iconSize: 'calc(var(--empty-views-icon-size) * 1.18)',
    },
    { id: 'medium', icon: 'medium' },
    { id: 'spotify', icon: 'spotifyLogo', originalImage: true },
    { id: 'wikipedia', icon: 'wikipediaLogoWhite', originalImage: true },
    { id: 'imdb', icon: 'imdbLogo', originalImage: true },
    { id: 'gmail', icon: 'gmail', originalImage: true },
    { id: 'google', icon: 'googleLogo', originalImage: true },
    { id: 'telegram', icon: 'telegram', originalImage: true },
    { id: 'kindle', icon: 'kindleMonochrome' },
    { id: 'slack', icon: 'slack', originalImage: true },
    { id: 'chrome', icon: 'chrome', originalImage: true },
]

const EMPTY_VIEWS_ICON_TILE_COUNT = 360
export const EMPTY_VIEWS_ICON_GRID_ITEMS: readonly EmptyViewsIconGridItem[] =
    Array.from({ length: EMPTY_VIEWS_ICON_TILE_COUNT }, (_, index) => {
        const item =
            EMPTY_VIEWS_SERVICE_ICON_ITEMS[
                index % EMPTY_VIEWS_SERVICE_ICON_ITEMS.length
            ]

        return { ...item, id: `${item.id}-${index}` }
    })

const EMPTY_VIEWS_ACTIVE_GROUP_SIZE = 7
const EMPTY_VIEWS_ACTIVE_GROUP_DURATION_MS = 3_000
const EMPTY_VIEWS_GRID_COLUMN_COUNTS = [24, 18, 12] as const
const EMPTY_VIEWS_GROUP_SHUFFLE_SEED = 3

export const getServiceIconFilePath = (icon: IconKeys) => {
    const filePath = ICON_EXT_PATH_REGISTRY[icon]
    if (filePath == null) {
        throw new Error(`Missing service icon file path for "${icon}"`)
    }

    return filePath
}

const EMPTY_VIEWS_ICON_FILE_PATHS = [
    ...new Set(
        EMPTY_VIEWS_SERVICE_ICON_ITEMS.map((item) =>
            getServiceIconFilePath(item.icon),
        ),
    ),
]

const loadIconImage = (filePath: string, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
        const image = new Image()
        const finish = () => {
            image.onload = null
            image.onerror = null
            signal.removeEventListener('abort', cancel)
            resolve()
        }
        const cancel = () => {
            image.removeAttribute('src')
            finish()
        }
        if (signal.aborted) {
            finish()
            return
        }
        signal.addEventListener('abort', cancel, { once: true })
        image.onload = () => {
            if (typeof image.decode !== 'function') {
                finish()
                return
            }

            void image.decode().then(finish, finish)
        }
        image.onerror = finish
        image.src = filePath
    })

const getDeterministicRandom = (seed: number) => {
    let state = seed >>> 0

    return () => {
        state = (state * 1664525 + 1013904223) >>> 0
        return state / 2 ** 32
    }
}

const isInnerGridTileIndex = (tileIndex: number, columnCount: number) => {
    const rowCount = EMPTY_VIEWS_ICON_TILE_COUNT / columnCount
    const columnIndex = tileIndex % columnCount
    const rowIndex = Math.floor(tileIndex / columnCount)

    return (
        rowIndex > 0 &&
        rowIndex < rowCount - 1 &&
        columnIndex > 0 &&
        columnIndex < columnCount - 1
    )
}

const canHighlightTileIndex = (tileIndex: number) =>
    EMPTY_VIEWS_GRID_COLUMN_COUNTS.every((columnCount) =>
        isInnerGridTileIndex(tileIndex, columnCount),
    )

const EMPTY_VIEWS_HIGHLIGHT_TILE_INDEXES = EMPTY_VIEWS_ICON_GRID_ITEMS.map(
    (_, index) => index,
).filter(canHighlightTileIndex)

const EMPTY_VIEWS_ACTIVE_GROUP_COUNT = Math.floor(
    EMPTY_VIEWS_HIGHLIGHT_TILE_INDEXES.length / EMPTY_VIEWS_ACTIVE_GROUP_SIZE,
)

const getShuffledTileIndexes = (seed: number) => {
    const tileIndexes = [...EMPTY_VIEWS_HIGHLIGHT_TILE_INDEXES]
    const random = getDeterministicRandom(seed)

    for (let index = tileIndexes.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(random() * (index + 1))
        const current = tileIndexes[index]
        tileIndexes[index] = tileIndexes[swapIndex]
        tileIndexes[swapIndex] = current
    }

    return tileIndexes
}

const getServiceIconBrandId = (tileIndex: number) =>
    EMPTY_VIEWS_SERVICE_ICON_ITEMS[
        tileIndex % EMPTY_VIEWS_SERVICE_ICON_ITEMS.length
    ].id

const canAddTileToGroup = (group: number[], tileIndex: number) =>
    !group.some(
        (groupTileIndex) =>
            getServiceIconBrandId(groupTileIndex) ===
            getServiceIconBrandId(tileIndex),
    ) &&
    EMPTY_VIEWS_GRID_COLUMN_COUNTS.every(
        (columnCount) =>
            !group.some(
                (groupTileIndex) =>
                    groupTileIndex % columnCount === tileIndex % columnCount,
            ),
    )

const buildServiceIconGroup = (groupIndex: number) => {
    const group: number[] = []
    const tileIndexes = getShuffledTileIndexes(
        EMPTY_VIEWS_GROUP_SHUFFLE_SEED + groupIndex,
    )

    for (const tileIndex of tileIndexes) {
        if (!canAddTileToGroup(group, tileIndex)) {
            continue
        }

        group.push(tileIndex)
        if (group.length >= EMPTY_VIEWS_ACTIVE_GROUP_SIZE) {
            break
        }
    }

    return group
}

const EMPTY_VIEWS_ACTIVE_GROUPS = Array.from(
    { length: EMPTY_VIEWS_ACTIVE_GROUP_COUNT },
    (_, groupIndex) => buildServiceIconGroup(groupIndex),
)

export interface EmptyViewsIconGridLogicState {
    loadIconsState: TaskState
    loadIconsError: string | null
    activeGroupIndex: number
    activeTileIndexSet: ReadonlySet<number>
}

export class EmptyViewsIconGridLogic extends Logic<
    Record<string, never>,
    EmptyViewsIconGridLogicState
> {
    private intervalId: number | null = null

    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: {
                loadIconsState: 'pristine',
                loadIconsError: null,
                activeGroupIndex: 0,
                activeTileIndexSet: new Set(EMPTY_VIEWS_ACTIVE_GROUPS[0] ?? []),
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.intervalId = window.setInterval(
            this.advanceActiveGroup,
            EMPTY_VIEWS_ACTIVE_GROUP_DURATION_MS,
        )

        void this.executeTask('loadIcons', async () => {
            await Promise.all(
                EMPTY_VIEWS_ICON_FILE_PATHS.map((filePath) =>
                    loadIconImage(filePath, this.signal),
                ),
            )
        })
    }

    protected async onCleanup(): Promise<void> {
        if (this.intervalId != null) {
            window.clearInterval(this.intervalId)
            this.intervalId = null
        }
    }

    isTileActive = (
        tileIndex: number,
        activeTileIndexSet = this.state.activeTileIndexSet,
    ): boolean => {
        return activeTileIndexSet.has(tileIndex)
    }

    private advanceActiveGroup = (): void => {
        const activeGroupIndex =
            (this.state.activeGroupIndex + 1) % EMPTY_VIEWS_ACTIVE_GROUP_COUNT
        this.setState({
            activeGroupIndex,
            activeTileIndexSet: this.getActiveTileIndexSet(activeGroupIndex),
        })
    }

    private getActiveTileIndexSet(groupIndex: number): ReadonlySet<number> {
        const activeTileIndexes =
            EMPTY_VIEWS_ACTIVE_GROUPS[groupIndex] ??
            EMPTY_VIEWS_ACTIVE_GROUPS[0] ??
            []
        return new Set(activeTileIndexes)
    }
}
