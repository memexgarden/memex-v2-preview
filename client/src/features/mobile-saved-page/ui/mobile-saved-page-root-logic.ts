import { Logic } from '@app/common/features/core/logic/logic'
import type { MobileSavedPageNativeState } from '../bridge-protocol'
import type { MobileSavedPageNativeBridgeServiceInterface } from '../services/native-bridge'

interface State {
    native: MobileSavedPageNativeState | null
}

export class MobileSavedPageRootLogic extends Logic<
    { bridge: MobileSavedPageNativeBridgeServiceInterface },
    State
> {
    private presentedScreenId: string | null = null

    constructor(deps: { bridge: MobileSavedPageNativeBridgeServiceInterface }) {
        super({ deps, initialState: { native: null } })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.bridge.subscribeToState((native) =>
                this.setState({ native }),
            ),
        )
        this.deps.bridge.notifyReady()
    }

    /** Called once the screen of a share painted, so the app can show it. */
    notifyPresented = (screenId: string) => {
        if (this.presentedScreenId === screenId) return
        this.presentedScreenId = screenId
        this.deps.bridge.notifyPresented(screenId)
    }
}
