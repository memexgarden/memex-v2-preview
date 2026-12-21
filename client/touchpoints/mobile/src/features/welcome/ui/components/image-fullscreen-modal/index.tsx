import {
    nativeRadius,
    nativeSpace,
    nativeText,
    useNativeTokens,
} from '~/features/core/ui/tokens'
import { useRef } from 'react'
import * as Native from 'react-native'
import type * as React from 'react'

import {
    Animated,
    Image,
    Modal,
    Pressable,
    type ScaledSize,
} from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
    GestureHandlerRootView,
    PanGestureHandler,
    PinchGestureHandler,
    TapGestureHandler,
} from 'react-native-gesture-handler'
import { useNativeLogic } from '~/features/core/logic/use-native-logic'
import { ImageFullscreenModalLogic } from './image-fullscreen-modal-logic'

type ImageFullscreenState = {
    url: string
    altText?: string
}

type ImageFullscreenModalProps = {
    imageFullscreenState: ImageFullscreenState | null
    windowDimensions: ScaledSize
    onClose: () => void
}

export function ImageFullscreenModal({
    imageFullscreenState,
    windowDimensions,
    onClose,
}: ImageFullscreenModalProps) {
    const { logic, state } = useNativeLogic({
        LogicClass: ImageFullscreenModalLogic,
        deps: {},
        inputs: { imageUrl: imageFullscreenState?.url, windowDimensions },
    })

    const pinchRef = useRef(null)
    const panRef = useRef(null)
    const doubleTapRef = useRef(null)
    const {
        baseScale,
        pinchScale,
        baseTranslateX,
        baseTranslateY,
        panTranslateX,
        panTranslateY,
    } = logic

    const onPinchGestureEvent = Animated.event(
        [{ nativeEvent: { scale: pinchScale } }],
        { useNativeDriver: true },
    )
    const onPanGestureEvent = Animated.event(
        [
            {
                nativeEvent: {
                    translationX: panTranslateX,
                    translationY: panTranslateY,
                },
            },
        ],
        { useNativeDriver: true },
    )
    const imageTransform = [
        { translateX: Animated.add(baseTranslateX, panTranslateX) },
        { translateY: Animated.add(baseTranslateY, panTranslateY) },
        { scale: Animated.multiply(baseScale, pinchScale) },
    ]

    return (
        <Modal
            animationType="fade"
            transparent={false}
            visible={imageFullscreenState != null}
            onRequestClose={onClose}
            statusBarTranslucent={true}
        >
            {imageFullscreenState ? (
                <GestureHandlerRootView style={{ flex: 1 }}>
                    <FullscreenRoot>
                        {/* oxlint-disable-next-line react/style-prop-object -- expo-status-bar StatusBar accepts a string style prop ('light'), not a style object */}
                        <StatusBar hidden={true} style="light" />
                        <FullscreenSafeArea>
                            <CloseButton
                                accessibilityRole="button"
                                accessibilityLabel="Close fullscreen image"
                                onPress={onClose}
                            >
                                <CloseButtonText>Close</CloseButtonText>
                            </CloseButton>
                            <ImageStage>
                                <TapGestureHandler
                                    ref={doubleTapRef}
                                    numberOfTaps={2}
                                    onHandlerStateChange={
                                        logic.handleDoubleTapStateChange
                                    }
                                >
                                    <GestureSurface>
                                        <PanGestureHandler
                                            ref={panRef}
                                            enabled={state.isZoomed}
                                            simultaneousHandlers={[
                                                pinchRef,
                                                doubleTapRef,
                                            ]}
                                            onGestureEvent={onPanGestureEvent}
                                            onHandlerStateChange={
                                                logic.handlePanStateChange
                                            }
                                        >
                                            <GestureSurface>
                                                <PinchGestureHandler
                                                    ref={pinchRef}
                                                    simultaneousHandlers={[
                                                        panRef,
                                                        doubleTapRef,
                                                    ]}
                                                    onGestureEvent={
                                                        onPinchGestureEvent
                                                    }
                                                    onHandlerStateChange={
                                                        logic.handlePinchStateChange
                                                    }
                                                >
                                                    <GestureSurface>
                                                        <FullscreenImage
                                                            source={{
                                                                uri: imageFullscreenState.url,
                                                            }}
                                                            resizeMode="contain"
                                                            accessibilityIgnoresInvertColors={
                                                                true
                                                            }
                                                            accessibilityLabel={
                                                                imageFullscreenState.altText
                                                            }
                                                            style={{
                                                                transform:
                                                                    imageTransform,
                                                            }}
                                                        />
                                                    </GestureSurface>
                                                </PinchGestureHandler>
                                            </GestureSurface>
                                        </PanGestureHandler>
                                    </GestureSurface>
                                </TapGestureHandler>
                            </ImageStage>
                        </FullscreenSafeArea>
                    </FullscreenRoot>
                </GestureHandlerRootView>
            ) : null}
        </Modal>
    )
}

const FullscreenRoot = (
    props: React.ComponentProps<typeof Native.View> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[{ backgroundColor: tokens.background }, { flex: 1 }, style]}
        />
    )
}

const FullscreenSafeArea = (
    props: React.ComponentProps<typeof SafeAreaView> & {},
) => {
    const { style, ...rest } = props
    return <SafeAreaView {...rest} style={[{ flex: 1 }, style]} />
}

const ImageStage = (props: React.ComponentProps<typeof Native.View> & {}) => {
    const { style, ...rest } = props
    return (
        <Native.View
            {...rest}
            style={[styles.imageStage, { flex: 1 }, style]}
        />
    )
}

const GestureSurface = (
    props: React.ComponentProps<typeof Animated.View> & {},
) => {
    const { style, ...rest } = props
    return (
        <Animated.View
            {...rest}
            style={[
                styles.gestureSurface,
                { width: '100%', height: '100%' },
                style,
            ]}
        />
    )
}

const AnimatedImage = Animated.createAnimatedComponent(Image)
const FullscreenImage = (
    props: React.ComponentProps<typeof AnimatedImage> & {},
) => {
    const { style, ...rest } = props
    return (
        <AnimatedImage
            {...rest}
            style={[{ width: '100%', height: '100%' }, style]}
        />
    )
}

const CloseButton = (props: React.ComponentProps<typeof Pressable> & {}) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Pressable
            {...rest}
            style={(state) => [
                styles.closeButton,
                { backgroundColor: tokens.primary },
                { zIndex: 2, minWidth: 64, minHeight: 40 },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

const CloseButtonText = (
    props: React.ComponentProps<typeof Native.Text> & {},
) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[
                styles.closeButtonText,
                { color: tokens.primaryForeground },
                {},
                style,
            ]}
        />
    )
}

const styles = Native.StyleSheet.create({
    imageStage: { alignItems: 'center', justifyContent: 'center' },
    gestureSurface: { alignItems: 'center', justifyContent: 'center' },
    closeButton: {
        position: 'absolute',
        top: nativeSpace(4),
        right: nativeSpace(4),
        alignItems: 'center',
        justifyContent: 'center',
        padding: nativeSpace(3),
        borderRadius: nativeRadius.lg,
    },
    closeButtonText: { ...nativeText.sm, fontWeight: '600' },
})
