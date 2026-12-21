// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
    getNativeHostEnvironment,
    type HostEnvironment,
    type HostEnvironmentWindow,
} from '@/features/ui-environment/host-environment'
import { setupLogicTest } from '@/features/core/tests/full-application'
import { UnifiedAskSearchSurfaceFrameLogic } from './unified-ask-search-surface-frame-logic'

type FakeVisualViewport = {
    height: number
    offsetTop: number
    addEventListener: (type: string, listener: () => void) => void
    removeEventListener: (type: string, listener: () => void) => void
    dispatch: (type: string) => void
}

function createFakeVisualViewport(
    height: number,
    offsetTop = 0,
): FakeVisualViewport {
    const listeners = new Map<string, Set<() => void>>()
    return {
        height,
        offsetTop,
        addEventListener(type, listener) {
            let set = listeners.get(type)
            if (!set) {
                set = new Set()
                listeners.set(type, set)
            }
            set.add(listener)
        },
        removeEventListener(type, listener) {
            listeners.get(type)?.delete(listener)
        },
        dispatch(type) {
            for (const listener of listeners.get(type) ?? []) {
                listener()
            }
        },
    }
}

function createHostEnvironment(
    nativeKeyboardAvoidance?: boolean,
): HostEnvironment {
    return {
        presentation: 'touch',
        deviceType: 'phone',
        capabilities: {
            nativeShell: true,
            nativeOAuth: true,
            nativePurchases: true,
            nativeRestorePurchases: true,
            nativeShare: true,
            nativeBrowser: true,
            ...(nativeKeyboardAvoidance != null
                ? { nativeKeyboardAvoidance }
                : {}),
        },
    }
}

describe('UnifiedAskSearchSurfaceFrameLogic keyboard inset', () => {
    const originalInnerHeight = Object.getOwnPropertyDescriptor(
        window,
        'innerHeight',
    )
    const originalVisualViewport = Object.getOwnPropertyDescriptor(
        window,
        'visualViewport',
    )

    afterEach(() => {
        delete (window as HostEnvironmentWindow).__memexHostEnvironment
        if (originalInnerHeight) {
            Object.defineProperty(window, 'innerHeight', originalInnerHeight)
        }
        if (originalVisualViewport) {
            Object.defineProperty(
                window,
                'visualViewport',
                originalVisualViewport,
            )
        } else {
            delete (window as unknown as Record<string, unknown>).visualViewport
        }
    })

    it('keeps keyboardInset at 0 when the native shell handles keyboard avoidance', async () => {
        const fakeViewport = createFakeVisualViewport(476, 0)
        Object.defineProperty(window, 'innerHeight', {
            configurable: true,
            value: 812,
        })
        Object.defineProperty(window, 'visualViewport', {
            configurable: true,
            value: fakeViewport,
        })
        ;(window as HostEnvironmentWindow).__memexHostEnvironment =
            createHostEnvironment(true)

        const { logic } = await setupLogicTest(
            {},
            () => new UnifiedAskSearchSurfaceFrameLogic({}),
        )
        fakeViewport.height = 400
        fakeViewport.dispatch('resize')

        expect(logic.state.keyboardInset).toBe(0)
    })

    it('tracks visualViewport keyboardInset on web and older native shells without nativeKeyboardAvoidance', async () => {
        const fakeViewport = createFakeVisualViewport(812, 0)
        Object.defineProperty(window, 'innerHeight', {
            configurable: true,
            value: 812,
        })
        Object.defineProperty(window, 'visualViewport', {
            configurable: true,
            value: fakeViewport,
        })
        ;(window as HostEnvironmentWindow).__memexHostEnvironment =
            createHostEnvironment()

        expect(getNativeHostEnvironment(window)).toBeDefined()

        const { logic } = await setupLogicTest(
            {},
            () => new UnifiedAskSearchSurfaceFrameLogic({}),
        )
        expect(logic.state.keyboardInset).toBe(0)

        fakeViewport.height = 476
        fakeViewport.dispatch('resize')
        expect(logic.state.keyboardInset).toBe(336)
    })
})
