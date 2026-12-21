import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { useLogic } from '@/features/core/logic/use-logic'

import type { Placement } from '@/features/core/ui/components/overlay'
import { HighlightColorPickerLogic } from './highlight-color-picker-logic'

import { KeyDisplay } from '@/features/core/ui/components/key-display'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { useOverlay } from '@/features/core/ui/components/overlay'

export type HighlightColorPickerOption = {
    id: string
    label: string
    value: string
}

export type HighlightColorPickerProps = {
    colors: HighlightColorPickerOption[]
    selectedColorId: number
    isOpen: boolean
    onToggle: () => void
    onClose: () => void
    onSelectColor: (colorId: number) => void
    onOpenSettings?: () => void
    portalRoot?: HTMLElement
    overlayId: string
    placement?: Placement
    ariaLabel?: string
    swatchSizePx?: number
}

export const HighlightColorPicker = ({
    colors,
    selectedColorId,
    isOpen,
    onToggle,
    onClose,
    onSelectColor,
    onOpenSettings,
    portalRoot,
    overlayId,
    placement = 'bottom-start',
    ariaLabel = 'Open highlight colors',
    swatchSizePx = 12,
}: HighlightColorPickerProps) => {
    const {
        logic: { setButtonElement },
        state: { buttonElement },
    } = useLogic({ LogicClass: HighlightColorPickerLogic, deps: {} })
    const selectedColor =
        colors.find((color) => Number(color.id) === selectedColorId) ??
        colors[0]

    const popoverOverlay = useOverlay({
        kind: 'popover',
        documentSurface: 'injected',
        isOpen,
        onClose,
        targetRef: buttonElement,
        placement,
        offset: 5,
        overlayId,
        portalContainer: portalRoot,
    })

    if (!selectedColor) {
        return null
    }

    return (
        <>
            <ButtonComponent
                ref={setButtonElement}
                onClick={onToggle}
                aria-pressed={isOpen}
                aria-label={ariaLabel}
                size={'xs'}
                variant="ghost"
            >
                {
                    <span
                        className={cn('block border ', undefined)}
                        style={{
                            background: selectedColor.value,
                            width: swatchSizePx,
                            height: swatchSizePx,
                        }}
                    />
                }
            </ButtonComponent>
            {isOpen && buttonElement && (
                <Popover {...popoverOverlay.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={buttonElement}
                        {...popoverOverlay.positionProps}
                        portalProps={popoverOverlay.portalProps}
                        {...popoverOverlay.popupProps}
                        {...popoverOverlay.focusProps}
                    >
                        <div
                            className={
                                'flex flex-col p-2 gap-1 min-w-37.5 bg-background'
                            }
                        >
                            {colors.map((color, index) => {
                                const colorId = Number(color.id)
                                const isSelected = colorId === selectedColorId
                                const keyNumber = index + 1
                                return (
                                    <ButtonComponent
                                        variant="secondary"
                                        size={'sm'}
                                        aria-pressed={isSelected}
                                        key={color.id}
                                        onMouseDown={(event) => {
                                            event.stopPropagation()
                                        }}
                                        onMouseUp={(event) => {
                                            event.stopPropagation()
                                        }}
                                        onClick={() => onSelectColor(colorId)}
                                        className={cn(
                                            'w-full justify-start',
                                            undefined,
                                        )}
                                    >
                                        {
                                            <>
                                                <div
                                                    className={cn(
                                                        'size-5 border  shrink-0',
                                                        undefined,
                                                    )}
                                                    style={{
                                                        background: color.value,
                                                    }}
                                                />
                                                <span>{color.label}</span>
                                                {keyNumber <= 9 && (
                                                    <div
                                                        className={
                                                            'ml-auto flex items-center'
                                                        }
                                                    >
                                                        <KeyDisplay
                                                            keys={[
                                                                keyNumber.toString(),
                                                            ]}
                                                        />
                                                    </div>
                                                )}
                                            </>
                                        }
                                    </ButtonComponent>
                                )
                            })}
                            {onOpenSettings && (
                                <ButtonComponent
                                    variant="secondary"
                                    size={'sm'}
                                    onMouseDown={(event) => {
                                        event.stopPropagation()
                                    }}
                                    onClick={onOpenSettings}
                                >
                                    {<>Settings</>}
                                </ButtonComponent>
                            )}
                        </div>
                    </PopoverPopup>
                </Popover>
            )}
        </>
    )
}
