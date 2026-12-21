import { Logic } from '@app/common/features/core/logic/logic'

export interface OverlayRegistry {
    registerOverlay: (overlay: { id: string; close: () => void }) => void
    unregisterOverlay: (id: string) => void
    getOverlayZIndex?: (id: string) => number
    shouldHandleEscape?: () => boolean
}

export class OverlayRegistryLogic extends Logic<
    object & { initialInputs: { registry: OverlayRegistry } },
    object
> {
    constructor(
        deps: object & { initialInputs: { registry: OverlayRegistry } },
    ) {
        super({ deps, initialState: {} })
    }
    registerOverlay = (id: string, close: () => void): void =>
        this.currentInputs.registry.registerOverlay({ id, close })
    unregisterOverlay = (id: string): void =>
        this.currentInputs.registry.unregisterOverlay(id)
    getOverlayZIndex = (id: string): number =>
        this.currentInputs.registry.getOverlayZIndex!(id)
    shouldHandleEscape = (): boolean =>
        this.currentInputs.registry.shouldHandleEscape?.() !== false
}
