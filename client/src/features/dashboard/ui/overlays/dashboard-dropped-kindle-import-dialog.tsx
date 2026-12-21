import { useUIContext } from '@/ui-scripts/context-provider'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import { DashboardKindleClippingsImportOverlay } from '../kindle-clippings-import-overlay'
import type { DashboardDroppedKindleImport } from '../../utils/dashboard-kindle-import-types'

export function DashboardDroppedKindleImportDialog(props: {
    droppedKindleImport: DashboardDroppedKindleImport | null
    onClose: () => void
}) {
    const uiContext = useUIContext()
    const dashboardDialog7 = useOverlay({
        kind: 'dialog',
        isOpen: props.droppedKindleImport != null,
        onClose: props.onClose,
    })
    if (!props.droppedKindleImport) {
        return null
    }
    return (
        <Dialog
            {...dashboardDialog7.rootProps}
            {...dashboardDialog7.modalProps}
        >
            <DialogPopup
                portalProps={dashboardDialog7.portalProps}
                {...dashboardDialog7.popupProps}
                {...dashboardDialog7.focusProps}
                showCloseButton={false}
                bottomStickOnMobile={true}
                className="w-fit max-w-none"
            >
                <DashboardKindleClippingsImportOverlay
                    {...props.droppedKindleImport}
                    uiContext={uiContext}
                    onClose={props.onClose}
                />
            </DialogPopup>
        </Dialog>
    )
}
