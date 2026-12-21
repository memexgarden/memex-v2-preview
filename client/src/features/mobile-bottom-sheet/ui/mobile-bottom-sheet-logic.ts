import { Logic } from '@app/common/features/core/logic/logic'
import type { PointerTrackingServiceInterface } from '@/features/ui-environment/services/types'

export type MobileSheetPosition = 'bottom' | 'top'

function resolveSheetPosition(
    pointerTracking: PointerTrackingServiceInterface,
    triggerViewportY: number | null | undefined,
): MobileSheetPosition {
    const centerY =
        triggerViewportY === undefined
            ? pointerTracking.getLastPointerDownViewportY()
            : triggerViewportY
    return centerY != null && centerY >= 0 && centerY < 0.2 ? 'top' : 'bottom'
}

export interface MobileBottomSheetInputs {
    onClose?: () => void
    /** Set by an owner that keeps the sheet mounted while it is closed. */
    isOpen?: boolean
    triggerViewportY?: number | null
}

interface MobileBottomSheetDeps {
    pointerTracking: PointerTrackingServiceInterface
    initialInputs: MobileBottomSheetInputs
}

/**
 * Owners mount the sheet only while it is wanted, so the Drawer would mount
 * already open and skip its slide-in, and unmount before its slide-out. The
 * sheet therefore opens right after its first commit and tells its owner to unmount
 * only once the exit animation has finished. An owner that keeps the sheet
 * mounted passes `isOpen` instead; the sheet opens again each time it turns
 * true.
 */
export class MobileBottomSheetLogic extends Logic<
    MobileBottomSheetDeps,
    {
        isOpen: boolean
        hasOpened: boolean
        /** Kept content hides only after the slide-out, so the sheet does not empty while it moves. */
        isContentHidden: boolean
        position: MobileSheetPosition
    }
> {
    constructor(deps: MobileBottomSheetDeps) {
        super({
            deps,
            initialState: {
                isOpen: false,
                hasOpened: false,
                isContentHidden: true,
                position: resolveSheetPosition(
                    deps.pointerTracking,
                    deps.initialInputs.triggerViewportY,
                ),
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.deps.pointerTracking.start()
        // Runs after the closed commit, before the browser paints it.
        if (this.deps.initialInputs.isOpen !== false) {
            this.setState({
                isOpen: true,
                hasOpened: true,
                isContentHidden: false,
            })
        }
    }

    protected onInputsChange(previous: MobileBottomSheetInputs): void {
        if (this.currentInputs.isOpen === true && previous.isOpen !== true) {
            this.setState({
                isOpen: true,
                hasOpened: true,
                isContentHidden: false,
                position: resolveSheetPosition(
                    this.deps.pointerTracking,
                    this.currentInputs.triggerViewportY,
                ),
            })
        } else if (this.currentInputs.isOpen === false && previous.isOpen) {
            this.setState({ isOpen: false })
        }
    }

    /** Starts the slide-out; the owner's onClose runs when it has finished. */
    requestClose = (): void => {
        if (this.state.isOpen) this.setState({ isOpen: false })
    }

    /** Only a close that the sheet started reports back: an owner that closed it already knows. */
    handleOpenChangeComplete = (open: boolean): void => {
        if (open || this.state.isOpen) return
        this.setState({ isContentHidden: true })
        if (this.currentInputs.isOpen !== false) {
            this.currentInputs.onClose?.()
        }
    }
}
