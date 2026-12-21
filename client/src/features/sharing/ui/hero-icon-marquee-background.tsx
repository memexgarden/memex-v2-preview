import { SourceIcon } from '@/features/icons/source-icon'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { type FC, type HTMLAttributes, type Ref } from 'react'

import { useLogic } from '@/features/core/logic/use-logic'
import {
    SaveStateIconMarqueeLogic,
    type IconRow,
} from './save-state-icon-marquee-logic'

const SAVE_STATE_ICON_ROW_GAP = '14px'

type SaveStateIconRowConfig = {
    blur: number
    opacity: number
    iconSize: string
    gap: string
}

export const createSaveStateIconMarqueeConfig = (
    rowCount: number,
): SaveStateIconRowConfig[] =>
    Array.from({ length: rowCount }, (_, rowIndex) => {
        const size = Math.max(24, 50 - rowIndex * 4)
        const opacity = Math.max(0.14, 0.56 - rowIndex * 0.08)

        return {
            blur: 2.5 + rowIndex * 0.8,
            opacity,
            iconSize: `${size}px`,
            gap: '48px',
        }
    })

const getPixelValue = (value: string) =>
    Number.parseFloat(value.replace('px', ''))
const getSaveStateIconMarqueeReservedHeight = (
    config: SaveStateIconRowConfig[],
) =>
    `${
        config.reduce(
            (totalHeight, rowConfig) =>
                totalHeight + getPixelValue(rowConfig.iconSize),
            0,
        ) +
        Math.max(0, config.length - 1) *
            getPixelValue(SAVE_STATE_ICON_ROW_GAP) +
        64
    }px`

// Per-row dimming of the old marquee (opacity 0.56 to 0.14, blur 2.5 to 8px),
// mapped to the stock opacity and blur scale.
const SAVE_STATE_ICON_ROW_DIM_CLASS_NAMES = [
    'opacity-55 blur-xs',
    'opacity-50 blur-xs',
    'opacity-40 blur-xs',
    'opacity-30 blur-xs',
    'opacity-25 blur-sm',
    'opacity-15 blur-sm',
    'opacity-15 blur-sm',
    'opacity-15 blur-sm',
] as const

const HERO_ROW_DELAYS = [
    'delay-0',
    'delay-100',
    'delay-200',
    'delay-300',
    'delay-400',
    'delay-500',
    'delay-600',
    'delay-700',
] as const

const rowConfig = createSaveStateIconMarqueeConfig(8)

const MarqueeIcons: FC<{
    row: IconRow
    size: string
    delay?: string
    compactBlur?: string
}> = ({ row, size, delay, compactBlur }) => (
    <>
        {row.icons.map((icon, column) => (
            <span
                key={column}
                role="presentation"
                className={cn(
                    'inline-flex aspect-square w-full items-center justify-center @max-3xl/hero:scale-65',
                    compactBlur,
                    compactBlur &&
                        '@max-3xl/hero:motion-safe:transition @max-3xl/hero:motion-safe:duration-1800',
                    row.id % 2 === 0 ? '-translate-x-1/4' : 'translate-x-1/4',
                    (column % 4 === 0 || column % 4 === 3) &&
                        '@max-3xl/hero:hidden',
                    delay &&
                        '@3xs/hero:motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-86 motion-safe:duration-1800 motion-safe:ease-out motion-safe:fill-mode-both',
                    delay,
                )}
            >
                <SourceIcon icon={icon} originalImage size={size} />
            </span>
        ))}
    </>
)

const SaveStateIconMarquee: FC<{
    rows: IconRow[]
    incomingRef?: Ref<HTMLDivElement>
}> = ({ rows, incomingRef }) => (
    <div className="relative w-full overflow-hidden mask-x-from-60% mask-x-to-100% mask-b-from-70%">
        <div className="relative">
            {rows.map((row, index) => {
                const position = incomingRef ? index - 1 : index
                return (
                    <div
                        key={row.id}
                        ref={position === -1 ? incomingRef : undefined}
                        className={cn(
                            'grid w-full grid-cols-12 place-items-center @max-3xl/hero:grid-cols-6',
                            position === -1 && 'absolute bottom-full',
                            incomingRef &&
                                '@max-3xl/hero:blur-none motion-safe:transition motion-safe:duration-1800',
                            SAVE_STATE_ICON_ROW_DIM_CLASS_NAMES[
                                Math.max(0, position)
                            ],
                        )}
                    >
                        <MarqueeIcons
                            row={row}
                            size={
                                incomingRef
                                    ? '40px'
                                    : rowConfig[position].iconSize
                            }
                            compactBlur={
                                incomingRef
                                    ? position < 4
                                        ? '@max-3xl/hero:blur-xs'
                                        : '@max-3xl/hero:blur-sm'
                                    : undefined
                            }
                            delay={HERO_ROW_DELAYS[row.id]}
                        />
                    </div>
                )
            })}
        </div>
    </div>
)

export const SaveStateIconMarqueePlaceholder: FC<
    HTMLAttributes<HTMLDivElement>
> = (props) => (
    <div
        {...props}
        className={
            'relative flex flex-col justify-start w-full h-full overflow-hidden p-0'
        }
    >
        {createSaveStateIconMarqueeConfig(8).map((rowConfig, rowIndex) => (
            <div key={rowIndex} style={{ height: rowConfig.iconSize }} />
        ))}
    </div>
)

export const AnimatedLandingHeroIconMarqueeBackground: FC<{
    opacity: number
    shouldTriggerReveal?: boolean
    rain?: boolean
}> = ({ shouldTriggerReveal = true, rain = false }) => {
    const { logic, state } = useLogic({
        LogicClass: SaveStateIconMarqueeLogic,
        deps: { rain },
        inputs: { shouldTriggerReveal },
    })
    const { setIncomingRow } = logic
    return (
        <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-0 overflow-hidden opacity-(--hero-fade)"
        >
            <div
                className={cn(
                    'h-full w-full',
                    rain ? 'mask-t-from-95%' : 'pt-8',
                )}
            >
                {state.mounted ? (
                    <SaveStateIconMarquee
                        rows={state.rows}
                        incomingRef={rain ? setIncomingRow : undefined}
                    />
                ) : (
                    <SaveStateIconMarqueePlaceholder aria-hidden />
                )}
            </div>
        </div>
    )
}
