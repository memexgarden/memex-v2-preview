import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    Dialog,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogPanel,
    DialogPopup,
    DialogTitle,
    useResponsiveDialog,
} from '@/features/core/ui/components/responsive-dialog'
import { MemexGardenFrame } from './frame'
import type { MemexGardenFramePlugin } from './frame-plugin'

const TITLE = 'memex.garden account'

/** memex.garden in a frame: its sign-in, credit packs and payment. Never rebuilt here. */
export function MemexAccountConnectDialog({
    frame,
}: {
    frame: MemexGardenFramePlugin
}) {
    const state = useLogicState(frame)
    const dialog = useResponsiveDialog({
        isOpen: !!state.frameUrl,
        onClose: frame.close,
    })

    return (
        <Dialog {...dialog.rootProps}>
            <DialogPopup {...dialog.popupProps}>
                <DialogHeader className={state.error ? undefined : 'sr-only'}>
                    <DialogTitle>{TITLE}</DialogTitle>
                    <DialogDescription>
                        Sign in to memex.garden and choose your credits.
                    </DialogDescription>
                </DialogHeader>
                {state.error && (
                    <DialogPanel>
                        <Alert variant="error">
                            <AlertDescription>{state.error}</AlertDescription>
                        </Alert>
                    </DialogPanel>
                )}
                <MemexGardenFrame
                    state={state}
                    title={TITLE}
                    hidden={!!state.error}
                />
                {state.error && (
                    <DialogFooter>
                        <Button
                            type="button"
                            onClick={() => void frame.leave()}
                        >
                            Try again
                        </Button>
                    </DialogFooter>
                )}
            </DialogPopup>
        </Dialog>
    )
}
