import type { CSSProperties } from 'react'
import { CreateFirstViewEmptyState } from './create-first-view-empty-state'
import { EmptyMedia } from '@/features/core/ui/coss/empty'
import { SourceIcon } from '@/features/icons/source-icon'
import { MessagePanel } from '@/features/core/ui/components/message-panel'
import { CameraIcon, GlobeIcon, LibraryIcon, PlusIcon } from '@/features/icons'

const DASHBOARD_EMPTY_ICON_ROWS = [
    [
        'wikipediaLogoWhite',
        'reddit',
        'youtubeLogo',
        'xLogo',
        'linkedin',
        'tiktokLogo',
        CameraIcon,
    ],
    [
        'instagramLogo',
        'adobePDF',
        'substackLogo',
        GlobeIcon,
        'spotifyLogo',
        'facebook',
    ],
    ['openAIicon', 'obsidianLogo', 'claude', 'apple', 'chrome'],
] as const
const DASHBOARD_EMPTY_ICONS = DASHBOARD_EMPTY_ICON_ROWS.flat()
const DASHBOARD_EMPTY_ICON_COLUMN_SIZE = 7
const DASHBOARD_EMPTY_ICON_MIN_REPEAT_GAP = 3
const DASHBOARD_EMPTY_ICON_COLUMN_STRIDE = 4
const getDashboardEmptyIconColumnIcons = (startIndex: number) => {
    const columnIcons: (typeof DASHBOARD_EMPTY_ICONS)[number][] = []
    for (let index = 0; index < DASHBOARD_EMPTY_ICON_COLUMN_SIZE; index++) {
        let candidateIndex =
            startIndex + index * DASHBOARD_EMPTY_ICON_COLUMN_STRIDE
        while (
            columnIcons
                .slice(
                    -Math.min(
                        DASHBOARD_EMPTY_ICON_MIN_REPEAT_GAP,
                        columnIcons.length,
                    ),
                )
                .includes(
                    DASHBOARD_EMPTY_ICONS[
                        candidateIndex % DASHBOARD_EMPTY_ICONS.length
                    ],
                ) ||
            columnIcons.includes(
                DASHBOARD_EMPTY_ICONS[
                    candidateIndex % DASHBOARD_EMPTY_ICONS.length
                ],
            )
        ) {
            candidateIndex += 1
        }
        columnIcons.push(
            DASHBOARD_EMPTY_ICONS[
                candidateIndex % DASHBOARD_EMPTY_ICONS.length
            ],
        )
    }
    return columnIcons
}
const DASHBOARD_EMPTY_ICON_COLUMNS = [
    {
        id: 'left',
        offsetX: -110,
        endShiftX: 70,
        startTiltYDeg: -76,
        durationS: 32,
        icons: getDashboardEmptyIconColumnIcons(1),
    },
    {
        id: 'center',
        offsetX: 0,
        endShiftX: 0,
        startTiltYDeg: 0,
        durationS: 27,
        icons: getDashboardEmptyIconColumnIcons(0),
    },
    {
        id: 'right',
        offsetX: 110,
        endShiftX: -70,
        startTiltYDeg: 76,
        durationS: 32,
        icons: getDashboardEmptyIconColumnIcons(2),
    },
] as const
const assertDashboardEmptyIconRepeatGap = () => {
    const rowOrderedIcons = Array.from(
        {
            length: DASHBOARD_EMPTY_ICON_COLUMN_SIZE,
        },
        (_, iconIndex) =>
            DASHBOARD_EMPTY_ICON_COLUMNS.map(
                (column) => column.icons[iconIndex],
            ),
    ).flat()
    rowOrderedIcons.forEach((iconKey, iconIndex) => {
        if (
            rowOrderedIcons
                .slice(
                    Math.max(
                        0,
                        iconIndex - DASHBOARD_EMPTY_ICON_MIN_REPEAT_GAP,
                    ),
                    iconIndex,
                )
                .includes(iconKey)
        ) {
            throw new Error(
                `Dashboard empty state icon "${iconKey}" repeats within ${DASHBOARD_EMPTY_ICON_MIN_REPEAT_GAP} icons`,
            )
        }
    })
}
assertDashboardEmptyIconRepeatGap()
export const DashboardInitialEmptyStateContent = (props: {
    variant: 'library' | 'views'
    onAddContent: () => void
    onCreateView: () => void
}) => {
    const isViewsVariant = props.variant === 'views'
    if (isViewsVariant) {
        return <CreateFirstViewEmptyState onCreateView={props.onCreateView} />
    }
    return (
        <div
            className={
                'relative box-border h-auto min-h-(--dashboard-initial-empty-state-min-height) flex flex-col items-center justify-center gap-4 py-8 px-6 overflow-visible'
            }
            style={
                {
                    '--dashboard-initial-empty-state-min-height':
                        'min(560px, calc(100vh - 180px))',
                } as CSSProperties
            }
        >
            <div
                aria-hidden="true"
                className={
                    'absolute -top-32 inset-x-0 bottom-0 max-w-full mx-auto pointer-events-none'
                }
            >
                {DASHBOARD_EMPTY_ICON_COLUMNS.map((column) => (
                    <div key={column.id} className={'absolute inset-0'}>
                        {column.icons.map((iconKey, iconIndex) => (
                            <EmptyMedia
                                key={`${column.id}-${iconKey}-${iconIndex}`}
                                className={
                                    'absolute left-1/2 top-0 inline-flex items-center justify-center w-12 h-12 max-sm:size-9'
                                }
                            >
                                <SourceIcon
                                    icon={iconKey}
                                    size="24px"
                                    originalImage={
                                        iconKey !== GlobeIcon &&
                                        iconKey !== 'openAIicon' &&
                                        iconKey !== 'xLogo'
                                    }
                                />
                            </EmptyMedia>
                        ))}
                    </div>
                ))}
            </div>
            <div className={'relative z-1 max-w-130'}>
                <MessagePanel
                    size="compact"
                    icon={<LibraryIcon aria-hidden="true" />}
                    title={
                        <>
                            Save something
                            <br />
                            to get started
                        </>
                    }
                    subtitle={'Bulk import or drag & drop files into here.'}
                    primaryAction={{
                        label: (
                            <>
                                <PlusIcon className="shrink-0" />
                                {'Add content'}
                            </>
                        ),
                        onClick: props.onAddContent,
                    }}
                />
            </div>
        </div>
    )
}
