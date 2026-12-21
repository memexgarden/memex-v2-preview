import { Logic } from '@app/common/features/core/logic/logic'
import type { SaveNotificationState } from '@/features/global-ui-state/types'

export const SAVE_NOTIFICATION_TAG_PICKER_Z_INDEX = 2147483647

export interface SaveNotificationLogicDependencies {
    notification?: SaveNotificationState
    pickerOpen: boolean
    overlayHost: HTMLElement | null
    onInteractionChange?: (kind: 'hover' | 'focus', active: boolean) => void
}

export class SaveNotificationLogic extends Logic<
    {} & { initialInputs: SaveNotificationLogicDependencies },
    { showDismissAffordance: boolean }
> {
    private hovered = false
    private focused = false
    private elevatedOverlayHost: HTMLElement | null = null
    private previousOverlayHostZIndex = ''
    private connected = false

    constructor(
        deps: {} & { initialInputs: SaveNotificationLogicDependencies },
    ) {
        super({
            deps,
            initialState: { showDismissAffordance: false },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.connectOverlayHost()
    }

    protected onInputsChange(
        previous: SaveNotificationLogicDependencies,
    ): void {
        const inputs = this.currentInputs
        if (
            previous.notification === inputs.notification &&
            previous.pickerOpen === inputs.pickerOpen &&
            previous.overlayHost === inputs.overlayHost
        ) {
            return
        }
        this.connectOverlayHost()
        if (previous.notification !== inputs.notification) {
            if (!inputs.notification || inputs.notification.closing) {
                this.hovered = false
                this.focused = false
                this.updateDismissAffordance()
            }
            this.reportInteractions()
        }
    }

    private connectOverlayHost(): void {
        this.connected = true
        this.updateOverlayHost()
    }

    protected async onCleanup(): Promise<void> {
        this.disconnect()
    }

    disconnect = (): void => {
        if (!this.connected) {
            return
        }
        this.connected = false
        this.restoreOverlayHost()
        this.hovered = false
        this.focused = false
        this.reportInteractions()
    }

    handleMouseEnter = (): void => {
        this.hovered = true
        this.updateDismissAffordance()
        this.currentInputs.onInteractionChange?.('hover', true)
    }

    handleMouseLeave = (): void => {
        this.hovered = false
        this.updateDismissAffordance()
        this.currentInputs.onInteractionChange?.('hover', false)
    }

    handleFocus = (): void => {
        this.focused = true
        this.updateDismissAffordance()
        this.currentInputs.onInteractionChange?.('focus', true)
    }

    handleBlur = (event: {
        relatedTarget: EventTarget | null
        currentTarget: HTMLElement
    }): void => {
        if (
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
        ) {
            return
        }
        this.focused = false
        this.updateDismissAffordance()
        this.currentInputs.onInteractionChange?.('focus', false)
    }

    private updateDismissAffordance(): void {
        this.setState({
            showDismissAffordance: this.hovered || this.focused,
        })
    }

    private reportInteractions(): void {
        this.currentInputs.onInteractionChange?.('hover', this.hovered)
        this.currentInputs.onInteractionChange?.('focus', this.focused)
    }

    private updateOverlayHost(): void {
        const host = this.currentInputs.overlayHost
        if (!this.currentInputs.pickerOpen || !host) {
            this.restoreOverlayHost()
            return
        }
        if (this.elevatedOverlayHost === host) {
            return
        }
        this.restoreOverlayHost()
        this.elevatedOverlayHost = host
        this.previousOverlayHostZIndex = host.style.zIndex
        host.style.zIndex = String(SAVE_NOTIFICATION_TAG_PICKER_Z_INDEX)
    }

    private restoreOverlayHost(): void {
        if (!this.elevatedOverlayHost) {
            return
        }
        this.elevatedOverlayHost.style.zIndex = this.previousOverlayHostZIndex
        this.elevatedOverlayHost = null
        this.previousOverlayHostZIndex = ''
    }
}
