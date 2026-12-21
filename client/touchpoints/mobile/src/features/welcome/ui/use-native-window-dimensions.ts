import type { ScaledSize } from 'react-native'
import { useNativeLogic } from '~/features/core/logic/use-native-logic'
import type { NativeHostEnvironmentServiceInterface } from '../services'
import { NativeWindowDimensionsLogic } from './native-window-dimensions-logic'

export function useNativeWindowDimensions(
    nativeHostEnvironment: NativeHostEnvironmentServiceInterface,
): ScaledSize {
    const { state } = useNativeLogic({
        LogicClass: NativeWindowDimensionsLogic,
        deps: { nativeHostEnvironment },
    })
    return state.windowDimensions
}
