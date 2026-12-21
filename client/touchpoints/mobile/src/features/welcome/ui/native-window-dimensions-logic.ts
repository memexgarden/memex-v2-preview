import { Logic } from '@app/common/features/core/logic/logic'
import type { ScaledSize } from 'react-native'
import type { NativeHostEnvironmentServiceInterface } from '../services'

type NativeWindowDimensionsDeps = {
    nativeHostEnvironment: NativeHostEnvironmentServiceInterface
}

export class NativeWindowDimensionsLogic extends Logic<
    NativeWindowDimensionsDeps,
    { windowDimensions: ScaledSize }
> {
    constructor(deps: NativeWindowDimensionsDeps) {
        super({
            deps,
            initialState: {
                windowDimensions:
                    deps.nativeHostEnvironment.getWindowDimensions(),
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.nativeHostEnvironment.subscribeToWindowDimensions(
                (windowDimensions) => this.setState({ windowDimensions }),
            ),
        )
    }
}
