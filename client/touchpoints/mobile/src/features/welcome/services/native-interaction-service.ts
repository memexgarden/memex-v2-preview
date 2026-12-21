import { BackHandler, Vibration } from 'react-native'
import type {
    NativeInteractionServiceInterface,
    NativeVibrationPattern,
} from './types'

export interface NativeInteractionServiceDependencies {
    backHandler: typeof BackHandler
    vibration: typeof Vibration
}

export class NativeInteractionService implements NativeInteractionServiceInterface {
    constructor(private readonly deps: NativeInteractionServiceDependencies) {}

    subscribeToHardwareBackPress(listener: () => boolean): () => void {
        const subscription = this.deps.backHandler.addEventListener(
            'hardwareBackPress',
            listener,
        )
        return () => subscription.remove()
    }

    vibrate(pattern: NativeVibrationPattern): void {
        this.deps.vibration.vibrate(pattern)
    }
}
