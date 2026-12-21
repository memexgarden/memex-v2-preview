import { OverlayButton } from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import {
    useSyncExternalStore,
    type MouseEvent,
    type PointerEvent,
    type ReactNode,
} from 'react'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { CheckIcon, PlusIcon } from '@/features/icons'

/**
 * The results' selection, as the search selection controller gives it. A card
 * reads the selection mode (any result selected, "Show selected" on) from it
 * only in the small parts that show the mode, or when a click needs it, so
 * entering or leaving the mode does not render every card.
 */
export type ResultCardSelectionModeSource = {
    subscribe: (listener: () => void) => () => void
    getStateSnapshot: () => {
        readonly selectedContentIds: readonly string[]
        readonly isSelectionViewActive: boolean
    }
}

const subscribeToNothing = () => () => {}
const getNoSelectedItems = () => false

/** Whether any result is selected, followed in the calling part only. */
function useResultCardHasSelectedItems(
    selectionMode: ResultCardSelectionModeSource | undefined,
): boolean {
    return useSyncExternalStore(
        selectionMode?.subscribe ?? subscribeToNothing,
        selectionMode == null
            ? getNoSelectedItems
            : () =>
                  selectionMode.getStateSnapshot().selectedContentIds.length >
                  0,
    )
}

/** Read at click time, so the card does not follow the "Show selected" mode. */
export function isResultCardSelectionViewActive(
    selectionMode: ResultCardSelectionModeSource | undefined,
): boolean {
    return selectionMode?.getStateSnapshot().isSelectionViewActive === true
}

type ResultCardSelectionShortcutProps = {
    selectionMode: ResultCardSelectionModeSource | undefined
    isMultiSelected: boolean
    /** On a touch dashboard the shortcut shows only while results are selected. */
    showsOnlyWhileSelecting: boolean
    onPointerDown:
        | ((event: PointerEvent<HTMLButtonElement>) => void)
        | undefined
    onClick: (event: MouseEvent<HTMLButtonElement>) => void
    buttonVariant?: 'ghost' | 'outline'
}

/** A plain render helper, not a component, so a card mounts one part less. */
function renderSelectionShortcutButton({
    isMultiSelected,
    onPointerDown,
    onClick,
    buttonVariant = 'ghost',
}: {
    buttonVariant?: 'ghost' | 'outline'
    isMultiSelected: boolean
    onPointerDown: ResultCardSelectionShortcutProps['onPointerDown']
    onClick: ResultCardSelectionShortcutProps['onClick']
}) {
    return (
        <LazyTooltip
            render={
                <OverlayButton
                    variant={buttonVariant}
                    size="icon-sm"
                    className="result-card-select-button"
                    aria-label={isMultiSelected ? 'Selected' : 'Select'}
                    onPointerDown={onPointerDown}
                    onClick={onClick}
                >
                    {isMultiSelected ? (
                        <CheckIcon
                            role="img"
                            aria-label="Selected"
                            aria-hidden
                        />
                    ) : undefined}
                    {!isMultiSelected && <PlusIcon />}
                </OverlayButton>
            }
            content={isMultiSelected ? 'Selected' : 'Select'}
        />
    )
}

/** The select button of a card's footer or action cluster. */
export function ResultCardSelectionShortcut({
    selectionMode,
    showsOnlyWhileSelecting,
    ...buttonProps
}: ResultCardSelectionShortcutProps) {
    const hasSelectedItems = useResultCardHasSelectedItems(selectionMode)
    const keepsVisible = buttonProps.isMultiSelected || hasSelectedItems
    if (showsOnlyWhileSelecting && !keepsVisible) {
        return null
    }
    return renderSelectionShortcutButton(buttonProps)
}

/** The select button in the top corner of a list-view card. */
export function ResultCardListSelectionShortcut({
    selectionMode,
    showsOnlyWhileSelecting,
    ...buttonProps
}: ResultCardSelectionShortcutProps) {
    const hasSelectedItems = useResultCardHasSelectedItems(selectionMode)
    const keepsVisible = buttonProps.isMultiSelected || hasSelectedItems
    if (showsOnlyWhileSelecting && !keepsVisible) {
        return null
    }
    return (
        <div
            data-result-card-interactive="true"
            data-result-card-actions-persistent={String(keepsVisible)}
            className={cn(
                'absolute top-2 right-3 z-20 flex items-center justify-center min-h-8.5 py-0.5 px-1 pointer-events-auto max-sm:top-1 max-sm:right-2',
            )}
        >
            {renderSelectionShortcutButton(buttonProps)}
        </div>
    )
}

/**
 * The action cluster in the top corner of a grid card. It stays reachable
 * while results are selected or one of the card's menus is open.
 */
export function ResultCardDefaultActionCluster({
    selectionMode,
    isMultiSelected,
    isMenuOpen,
    showsOnlyWhileSelecting,
    children,
}: {
    selectionMode: ResultCardSelectionModeSource | undefined
    isMultiSelected: boolean
    isMenuOpen: boolean
    /** On a touch dashboard the cluster shows only while results are selected. */
    showsOnlyWhileSelecting: boolean
    children: ReactNode
}) {
    const hasSelectedItems = useResultCardHasSelectedItems(selectionMode)
    const keepsSelectionVisible = isMultiSelected || hasSelectedItems
    if (showsOnlyWhileSelecting && !keepsSelectionVisible) {
        return null
    }
    const isPersistentlyVisible = keepsSelectionVisible || isMenuOpen
    return (
        <div
            data-result-card-interactive="true"
            data-result-card-actions-persistent={String(isPersistentlyVisible)}
            className={cn(
                'absolute top-1.25 right-1.25 bottom-auto z-20',
                isPersistentlyVisible && 'pointer-events-auto',
                !isPersistentlyVisible && 'pointer-events-none',
                "flex items-center gap-0.5 py-0.5 px-1 min-h-8.5 [.result-card-frame:hover_&,_.result-card-frame[data-result-card-focused='true']_&,_&&:focus-within]:pointer-events-auto",
            )}
        >
            {children}
        </div>
    )
}
