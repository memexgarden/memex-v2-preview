import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { useLogic } from '@/features/core/logic/use-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Select,
    SelectItem,
    SelectPopup,
    SelectTrigger,
    SelectValue,
} from '@/features/core/ui/components/responsive-select'
import { SearchSelectOverlayLogic } from './search-select-overlay-logic'

type ReferenceMode = 'chunk' | 'summary'

const REFERENCE_MODE_OPTIONS: Array<{ value: ReferenceMode; label: string }> = [
    { value: 'chunk', label: 'Add relevant chunks' },
    { value: 'summary', label: 'Add full summary' },
]

/**
 * The reference content picker of a result card in the overlay select. The
 * card mounts it only while it shows it, so the other cards bind no overlay.
 */
export function SearchResultReferenceModeSelect({
    selectedReferenceMode,
    isReferenceModeLoading,
    onReferenceModeChange,
}: {
    selectedReferenceMode: ReferenceMode
    isReferenceModeLoading: boolean
    onReferenceModeChange: (value: ReferenceMode) => void
}) {
    const selectOverlay = useLogic({
        LogicClass: SearchSelectOverlayLogic,
        deps: {},
    })
    const overlay = useResponsiveOverlay({
        kind: 'select',
        isOpen: selectOverlay.state.isOpen,
        onClose: selectOverlay.logic.close,
    })
    return (
        <Select
            {...overlay.rootProps}
            {...overlay.modalProps}
            onOpenChange={(open, details) => {
                overlay.rootProps.onOpenChange(open, details)
                if (open) selectOverlay.logic.open()
            }}
            value={selectedReferenceMode}
            onValueChange={(value) => {
                if (value != null) onReferenceModeChange(value as ReferenceMode)
            }}
            disabled={isReferenceModeLoading}
        >
            <SelectTrigger
                aria-label={'Reference content'}
                size="sm"
                className={cn('min-w-44', undefined)}
            >
                <SelectValue />
            </SelectTrigger>
            <SelectPopup
                {...overlay.positionProps}
                portalProps={overlay.portalProps}
                {...overlay.popupProps}
                {...overlay.focusProps}
                alignItemWithTrigger={false}
                aria-label="Reference content"
            >
                {REFERENCE_MODE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                        {option.label}
                    </SelectItem>
                ))}
            </SelectPopup>
        </Select>
    )
}
