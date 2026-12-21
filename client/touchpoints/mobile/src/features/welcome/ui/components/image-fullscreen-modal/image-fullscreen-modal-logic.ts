import { Logic } from '@app/common/features/core/logic/logic'
import { Animated, type ScaledSize } from 'react-native'
import {
    State,
    type HandlerStateChangeEvent,
    type PanGestureHandlerEventPayload,
    type PinchGestureHandlerEventPayload,
    type TapGestureHandlerEventPayload,
} from 'react-native-gesture-handler'

const MIN_SCALE = 1
const MAX_SCALE = 5
const DOUBLE_TAP_SCALE = 2
const clamp = (value: number, min: number, max: number): number =>
    Math.min(Math.max(value, min), max)

export interface ImageFullscreenModalLogicState {
    isZoomed: boolean
}

interface ImageFullscreenModalLogicInputs {
    imageUrl: string | undefined
    windowDimensions: ScaledSize
}

export class ImageFullscreenModalLogic extends Logic<
    { initialInputs: ImageFullscreenModalLogicInputs },
    ImageFullscreenModalLogicState
> {
    readonly baseScale = new Animated.Value(MIN_SCALE)
    readonly pinchScale = new Animated.Value(1)
    readonly baseTranslateX = new Animated.Value(0)
    readonly baseTranslateY = new Animated.Value(0)
    readonly panTranslateX = new Animated.Value(0)
    readonly panTranslateY = new Animated.Value(0)
    readonly scaleValue = { current: MIN_SCALE }
    readonly translateValue = { current: { x: 0, y: 0 } }

    constructor(deps: { initialInputs: ImageFullscreenModalLogicInputs }) {
        super({ deps, initialState: { isZoomed: false } })
    }

    /** A new image or window size starts unzoomed. */
    protected onInputsChange(previous: ImageFullscreenModalLogicInputs): void {
        const inputs = this.currentInputs
        if (
            previous.imageUrl !== inputs.imageUrl ||
            previous.windowDimensions.height !==
                inputs.windowDimensions.height ||
            previous.windowDimensions.width !== inputs.windowDimensions.width
        ) {
            this.setZoomState({
                scale: MIN_SCALE,
                translation: { x: 0, y: 0 },
            })
        }
    }

    handlePinchStateChange = (
        event: HandlerStateChangeEvent<PinchGestureHandlerEventPayload>,
    ): void => {
        if (event.nativeEvent.oldState !== State.ACTIVE) {
            return
        }

        this.setZoomState({
            scale: this.scaleValue.current * event.nativeEvent.scale,
            translation: this.translateValue.current,
        })
    }

    handlePanStateChange = (
        event: HandlerStateChangeEvent<PanGestureHandlerEventPayload>,
    ): void => {
        if (event.nativeEvent.oldState !== State.ACTIVE) {
            return
        }

        this.setZoomState({
            scale: this.scaleValue.current,
            translation: {
                x:
                    this.translateValue.current.x +
                    event.nativeEvent.translationX,
                y:
                    this.translateValue.current.y +
                    event.nativeEvent.translationY,
            },
        })
    }

    handleDoubleTapStateChange = (
        event: HandlerStateChangeEvent<TapGestureHandlerEventPayload>,
    ): void => {
        if (event.nativeEvent.state !== State.ACTIVE) {
            return
        }

        this.setZoomState({
            scale:
                this.scaleValue.current > MIN_SCALE
                    ? MIN_SCALE
                    : DOUBLE_TAP_SCALE,
            translation: { x: 0, y: 0 },
            animated: true,
        })
    }

    getClampedTranslation = (
        translation: { x: number; y: number },
        scale: number,
    ) => {
        const maxTranslateX =
            (this.currentInputs.windowDimensions.width * (scale - 1)) / 2
        const maxTranslateY =
            (this.currentInputs.windowDimensions.height * (scale - 1)) / 2

        return {
            x: clamp(translation.x, -maxTranslateX, maxTranslateX),
            y: clamp(translation.y, -maxTranslateY, maxTranslateY),
        }
    }

    setZoomState = (params: {
        scale: number
        translation: { x: number; y: number }
        animated?: boolean
    }) => {
        const nextScale = clamp(params.scale, MIN_SCALE, MAX_SCALE)
        const nextTranslation =
            nextScale === MIN_SCALE
                ? { x: 0, y: 0 }
                : this.getClampedTranslation(params.translation, nextScale)

        this.scaleValue.current = nextScale
        this.translateValue.current = nextTranslation
        this.setZoomed(nextScale > MIN_SCALE)
        this.panTranslateX.setValue(0)
        this.panTranslateY.setValue(0)
        this.pinchScale.setValue(1)

        if (params.animated) {
            Animated.parallel([
                Animated.spring(this.baseScale, {
                    toValue: nextScale,
                    useNativeDriver: true,
                }),
                Animated.spring(this.baseTranslateX, {
                    toValue: nextTranslation.x,
                    useNativeDriver: true,
                }),
                Animated.spring(this.baseTranslateY, {
                    toValue: nextTranslation.y,
                    useNativeDriver: true,
                }),
            ]).start()
            return
        }

        this.baseScale.setValue(nextScale)
        this.baseTranslateX.setValue(nextTranslation.x)
        this.baseTranslateY.setValue(nextTranslation.y)
    }

    setZoomed = (isZoomed: boolean): void => {
        if (this.state.isZoomed === isZoomed) {
            return
        }

        this.setState({ isZoomed })
    }
}
