import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    Dialog,
    DialogPanel,
    DialogPopup,
} from '@/features/core/ui/coss/dialog'
import { Button } from '@/features/core/ui/coss/button'
export function DashboardUnsavedSettingsDialog(props: {
    isOpen: boolean
    isSaving: boolean
    onClose: () => void
    onDiscard: () => void
    onSave: () => void
}) {
    const dashboardDialog6 = useOverlay({
        kind: 'dialog',
        isOpen: props.isOpen,
        onClose: () => {
            if (!props.isSaving) {
                props.onClose()
            }
        },
        shouldClose: () => !props.isSaving,
    })
    if (!props.isOpen) {
        return null
    }
    return (
        <Dialog
            {...dashboardDialog6.rootProps}
            {...dashboardDialog6.modalProps}
        >
            <DialogPopup
                portalProps={dashboardDialog6.portalProps}
                {...dashboardDialog6.popupProps}
                {...dashboardDialog6.focusProps}
                showCloseButton={false}
                bottomStickOnMobile={false}
                className="w-fit max-w-full"
            >
                <DialogPanel className="w-90 max-w-full">
                    <div className="flex flex-col gap-4">
                        <span>You have unsaved edits</span>
                        <div className={'flex justify-end gap-2'}>
                            <Button
                                disabled={props.isSaving}
                                onClick={props.onDiscard}
                                variant={'outline'}
                                size="sm"
                            >
                                {'Discard'}
                            </Button>
                            <Button
                                disabled={props.isSaving}
                                onClick={props.onSave}
                                variant={'default'}
                                size="sm"
                            >
                                {props.isSaving ? 'Saving...' : 'Save'}
                            </Button>
                        </div>
                    </div>
                </DialogPanel>
            </DialogPopup>
        </Dialog>
    )
}
