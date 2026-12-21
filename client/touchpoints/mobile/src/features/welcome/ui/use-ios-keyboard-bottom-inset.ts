import { useEffect, useState } from 'react'
import * as Native from 'react-native'

/**
 * Maximum gap between the bottom of the keyboard frame and the bottom of the
 * window before we treat the keyboard as floating/undocked (e.g. iPad) and
 * avoid shrinking the WebView underneath it.
 */
const MAX_DOCKED_KEYBOARD_BOTTOM_GAP_PT = 16

export interface KeyboardFrameMetrics {
    screenY: number
    height: number
}

/**
 * Computes how many points of the bottom of the app window are overlapped by a
 * docked iOS keyboard. `RCTKeyboardObserver` converts `endCoordinates` into
 * the key `UIWindow`'s coordinate space, so `windowHeight - screenY` matches
 * the exact overlap regardless of top safe-area insets.
 */
export function computeIosKeyboardBottomInset(params: {
    windowHeight: number
    endCoordinates?: KeyboardFrameMetrics | null
}): number {
    const { windowHeight, endCoordinates } = params
    if (
        !endCoordinates ||
        !Number.isFinite(windowHeight) ||
        windowHeight <= 0
    ) {
        return 0
    }
    const { screenY, height } = endCoordinates
    if (
        !Number.isFinite(screenY) ||
        !Number.isFinite(height) ||
        height <= 0 ||
        screenY <= 0 ||
        screenY >= windowHeight
    ) {
        return 0
    }
    if (windowHeight - (screenY + height) > MAX_DOCKED_KEYBOARD_BOTTOM_GAP_PT) {
        return 0
    }
    return Math.min(
        Math.round(height),
        Math.max(0, Math.round(windowHeight - screenY)),
    )
}

function getInitialIosKeyboardBottomInset(
    enabled: boolean,
    windowHeight: number,
): number {
    if (!enabled || !Native.Keyboard.isVisible()) {
        return 0
    }
    return computeIosKeyboardBottomInset({
        windowHeight,
        endCoordinates: Native.Keyboard.metrics(),
    })
}

export function useIosKeyboardBottomInset(params: {
    enabled: boolean
    windowHeight: number
}): number {
    const { enabled, windowHeight } = params
    const [keyboardState, setKeyboardState] = useState<{
        visible: boolean
        endCoordinates: KeyboardFrameMetrics | null
    } | null>(null)

    // Effect: native iOS keyboard frame listeners that size the main WebView above the keyboard.
    useEffect(() => {
        if (!enabled) {
            return
        }
        const updateFromEvent = (event?: Native.KeyboardEvent) => {
            setKeyboardState({
                visible: true,
                endCoordinates: event?.endCoordinates ?? null,
            })
        }
        const clearInset = () => {
            setKeyboardState({ visible: false, endCoordinates: null })
        }
        const subscriptions = [
            Native.Keyboard.addListener('keyboardWillShow', updateFromEvent),
            Native.Keyboard.addListener(
                'keyboardWillChangeFrame',
                updateFromEvent,
            ),
            Native.Keyboard.addListener('keyboardWillHide', clearInset),
        ]
        return () => {
            for (const subscription of subscriptions) {
                subscription.remove()
            }
            // The keyboard can move unseen while the hook is off.
            setKeyboardState(null)
        }
    }, [enabled])

    if (!enabled) {
        return 0
    }
    if (keyboardState === null) {
        return getInitialIosKeyboardBottomInset(true, windowHeight)
    }
    if (!keyboardState.visible) {
        return 0
    }
    return computeIosKeyboardBottomInset({
        windowHeight,
        endCoordinates: keyboardState.endCoordinates,
    })
}
